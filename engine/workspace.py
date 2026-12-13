"""One project snapshot shared by both rooms and the creator's MCP client."""

import json
import re
import shutil
import subprocess
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from .cuts import recut
from .projects import (MAX_UPLOAD, ProjectError, _append, _inspect, _layer_assets, _missing, _read,
                       _require, _save, _source, check_mp4)
from .render import FORMATS, local_input, picture, probe

MENTION = re.compile(r"(?<![\w@])@\w+")
NUMBERED = re.compile(r"@(?:video|audio|image)[0-9]+", re.I)


def _names(ws):
    return {name.lower(): a["id"] for a in ws["assets"]
            for name in (a["alias"], a.get("handle"), *a.get("previous_handles", [])) if name}


def name_image(store, project_id, revision, asset_id, handle):
    name = "@" + unicodedata.normalize("NFC", handle.strip().removeprefix("@"))
    if not re.fullmatch(r"@[^\W\d_]\w{0,31}", name) or NUMBERED.fullmatch(name):
        raise ProjectError(422, "INVALID_INPUT", "Începe cu o literă și folosește până la 32 de litere, cifre sau _.")
    with _change(store, project_id, revision) as (_, ws):
        asset = _find(ws, asset_id)
        _require(asset["kind"] == "image")
        if _names(ws).get(name.lower(), asset_id) != asset_id:
            raise ProjectError(409, "NAME_TAKEN", "Numele aparține altei imagini din proiect.")
        previous = asset.get("handle")
        if previous and previous.lower() != name.lower():
            saved = asset.setdefault("previous_handles", [])
            saved[:] = [n for n in saved if n.lower() != name.lower()] + [previous]
        asset["handle"] = name
    return ws


def _workspace(state):
    if "workspace" not in state:
        # Legacy imports have no workspace. Derive it without writing on a read.
        upload = state["upload"]
        primary = upload["asset_id"]
        assets = []
        if primary:
            assets.append({"id": primary, "name": "Original.mp4", "alias": "@Video1",
                           "kind": "video", "role": "source", "duration_s": upload["duration_s"]})
        state["workspace"] = {"project_id": upload["project_id"], "revision": 0,
                              "primary_asset_id": primary, "assets": assets, "messages": [], "steps": []}
    ws = state["workspace"]
    # A legacy plan must have the same IDs on every read, before its first mutation.
    if "stages" not in ws:
        ws["stages"] = [_new_stage(name, f"legacy_{i}") for i, name in enumerate(ws["steps"])]
    return ws


def create_workspace(store):
    store.root.mkdir(parents=True, exist_ok=True)
    pid = f"prj_{uuid4().hex}"
    state = {"upload": {"project_id": pid, "asset_id": None, "duration_s": 0, "transcript": []},
             "edits": [], "decisions": []}
    ws = _workspace(state)
    with TemporaryDirectory(dir=store.root) as tmp:
        directory = Path(tmp) / pid
        directory.mkdir(mode=0o700)
        _save(directory, state)
        directory.rename(store.root / pid)
    return ws


def get_brief(store, project_id):
    return _workspace(_read(store._directory(project_id)))


@contextmanager
def _change(store, project_id, revision):
    with store.locked(project_id) as state:
        ws = _workspace(state)
        _require(type(revision) is int and revision >= 0)
        if ws["revision"] != revision:
            raise ProjectError(409, "WORKSPACE_CONFLICT", "Proiectul s-a schimbat. Verifică ultima stare.")
        yield state, ws
        ws["revision"] += 1


def _find(ws, asset_id):
    for asset in ws["assets"]:
        if asset["id"] == asset_id:
            return asset
    raise _missing()


def asset_path(store, project_id, asset_id):
    asset = _find(get_brief(store, project_id), asset_id)
    directory = store._directory(project_id)
    suffix = Path(asset["name"]).suffix.lower()
    if suffix not in FORMATS or not re.fullmatch(r"asset_[0-9a-f]{32}", asset_id):
        raise _missing()
    if asset["role"] == "source":
        path = _source(directory)
    else:
        path = directory / "assets" / (asset_id + suffix)
        if path.parent.is_symlink() or path.is_symlink() or not path.is_file():
            raise _missing()
    return asset, path


def layer_files(store, edit):
    """Bind immutable IDs to private local files before a version or job is published."""
    items = edit["broll"] + ([edit["music"]] if edit["music"] else [])
    files = {}
    for item in items:
        if item["src"] in files:
            continue
        asset, path = asset_path(store, edit["project_id"], item["src"])
        _require(asset["role"] != "source")
        files[item["src"]] = path
    return files


def _measure(path, kind):
    if kind == "video":
        duration = _inspect(path)[0]
        if duration > 120:
            raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege un clip de până la 120 de secunde.")
        return duration
    try:
        # Decode a frame too. An extension or a reported codec alone is insufficient.
        result = subprocess.run(["ffprobe", "-v", "error", *local_input(path), "-show_entries",
                                 "stream=codec_type,width,height:format=duration", "-of", "json"],
                                capture_output=True, check=True, timeout=15)
        info = json.loads(result.stdout)
        stream = info["streams"][0]
        if kind == "image":
            if not 0 < stream["width"] * stream["height"] <= 50_000_000:
                raise ValueError
            duration = None
        else:
            duration = float(info["format"]["duration"])
            if stream["codec_type"] != "audio" or not 0 < duration < float("inf"):
                raise ValueError
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", *local_input(path),
                        "-frames", "1", "-f", "null", "-"], capture_output=True, check=True, timeout=15)
        return duration
    except (ValueError, KeyError, IndexError, subprocess.CalledProcessError):
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Verifică formatul materialului.") from None


def _new_stage(title, identifier=None):
    return {"id": identifier or f"stage_{uuid4().hex}", "title": title, "asset_ids": [],
            "approved_asset_id": None, "feedback": None}


def _supersede(ws, stages, *, include_submitted=False):
    ids = {s["id"] for s in stages}
    states = {"permission", "pricing", "quoted", "approved"}
    if include_submitted:
        states.update(("claimed", "running"))
    for job in ws.get("generations", []):
        if job["stage_id"] in ids and job["status"] in states:
            job["status"] = "superseded"


def _skip(ws, stage):
    """Skip a suggestion without cancelling work that already has a receipt."""
    stage["skipped"] = True
    _supersede(ws, [stage])


def _plan(ws, steps):
    """Keep choices and receipts on their original stages even if suggestions move."""
    _require(not ws["primary_asset_id"] and 1 <= len(steps) <= 64)
    titles = [step.strip() for step in steps]
    _require(all(0 < len(title) <= 500 for title in titles))
    remaining = list(ws["stages"])
    stages = []
    for title in titles:
        match = next((s for s in remaining if s["title"] == title), None)
        if match:
            remaining.remove(match)
        stages.append(match or _new_stage(title))
    if any(s["approved_asset_id"] for s in remaining):
        raise ProjectError(409, "STAGE_APPROVED", "Păstrează în plan etapele cu materiale deja alese.")
    if remaining:
        removed = {s["id"] for s in remaining}
        if any(j["stage_id"] in removed and j["status"] in ("claimed", "running") for j in ws.get("generations", [])):
            raise ProjectError(409, "STAGE_RUNNING", "Păstrează în plan etapa cu o generare în curs.")
        _supersede(ws, remaining)
        ws.setdefault("previous_stages", []).extend(remaining)
    ws["steps"] = titles
    ws["stages"] = stages


def _stage(ws, stage_id, *, allow_closed=False):
    if ws["primary_asset_id"] and not allow_closed:
        raise ProjectError(409, "SOURCE_SELECTED", "Etapele sunt închise după alegerea sursei.")
    for i, stage in enumerate(ws["stages"]):
        if stage["id"] == stage_id:
            return i, stage
    raise _missing()


def _propose(store, ws, stage, asset_ids):
    _require(asset_ids and len(set(asset_ids)) == len(asset_ids))
    for asset_id in asset_ids:
        _require(asset_id not in stage["asset_ids"])
        asset_path(store, ws["project_id"], asset_id)
    stage["asset_ids"].extend(asset_ids)


def propose_stage(store, project_id, revision, stage_id, asset_ids):
    """MCP may suggest options. Only the local creator UI records decisions."""
    with _change(store, project_id, revision) as (_, ws):
        _, stage = _stage(ws, stage_id)
        _propose(store, ws, stage, asset_ids)
    return ws


def _image_choice(store, ws, index, asset_id):
    """Keep the v1 pointer so old choices and existing project tools keep working."""
    stage = ws["stages"][index]
    previous = stage["approved_asset_id"]
    _require(stage.get("kind") not in ("video", "voice", "previs"))
    _require(not previous or _find(ws, previous)["kind"] == "image")
    if asset_id is not None:
        _require(asset_id in stage["asset_ids"])
        asset, _ = asset_path(store, ws["project_id"], asset_id)
        _require(asset["kind"] == "image")
    _require(previous != asset_id)
    _change_choice(ws, index, asset_id)


def _change_choice(ws, index, asset_id):
    stage = ws["stages"][index]
    previous = stage["approved_asset_id"]
    stage.update(approved_asset_id=asset_id, feedback=None)
    stage.pop("needs_review", None)
    stage.pop("skipped", None)

    # A portrait and a flat lay are independent. Follow actual references as
    # well as the production order for older plans without generation records.
    jobs = ws.get("generations", [])
    origins = {j["asset_id"]: j for j in jobs if j.get("asset_id")}
    changed = {previous} if previous else set()
    affected = {stage["id"]}
    # With a flexible plan a reference can come from either side of the list.
    while changed:
        before = len(affected)
        for i, other in enumerate(ws["stages"]):
            chosen = other["approved_asset_id"]
            if not chosen or other is stage or chosen == ws["primary_asset_id"]:
                continue
            if ws["primary_asset_id"] and _find(ws, chosen)["kind"] != "image":
                continue
            origin = origins.get(chosen)
            if origin:
                if not any(r["asset_id"] in changed for r in origin["references"]):
                    continue
            elif i < index or other.get("kind") in ("portrait", "outfit", "location", "object", "voice"):
                continue
            changed.add(chosen)
            affected.add(other["id"])
            other.update(approved_asset_id=None, needs_review=True)
        if len(affected) == before:
            break

    # Never carry payment consent over to a different set of inputs. Receipts
    # already issued stay live and can still deliver unselected alternatives.
    for job in jobs:
        if job["status"] not in ("permission", "pricing", "quoted", "approved"):
            continue
        if job["stage_id"] in affected or any(r["asset_id"] in changed for r in job["references"]):
            job["status"] = "superseded"


def stage_action(store, project_id, revision, stage_id, action, asset_id=None, feedback=None):
    with _change(store, project_id, revision) as (state, ws):
        image_choice = action in ("select_image", "clear_image")
        index, stage = _stage(ws, stage_id, allow_closed=image_choice)
        if action in ("skip", "resume"):
            _require(asset_id is None and feedback is None and not stage["approved_asset_id"])
            _require(bool(stage.get("skipped")) == (action == "resume"))
            if action == "skip":
                _skip(ws, stage)
            else:
                stage.pop("skipped")
        elif image_choice:
            _require(feedback is None and (action == "clear_image") == (asset_id is None))
            _image_choice(store, ws, index, asset_id)
        elif action == "propose":
            _require(asset_id and feedback is None)
            _propose(store, ws, stage, [asset_id])
        elif action == "approve":
            _require(asset_id in stage["asset_ids"] and feedback is None)
            if stage["approved_asset_id"]:
                raise ProjectError(409, "STAGE_APPROVED", "Ai ales deja un material pentru această etapă.")
            asset_path(store, project_id, asset_id)
            _supersede(ws, [stage])
            stage["approved_asset_id"] = asset_id
            stage.pop("skipped", None)
            stage["feedback"] = None
            stage.pop("needs_review", None)
        elif action == "revise":
            _require(not asset_id and isinstance(feedback, str) and 0 < len(feedback.strip()) <= 4000)
            if stage["approved_asset_id"]:
                _change_choice(ws, index, None)
            _supersede(ws, [stage], include_submitted=True)
            stage.pop("skipped", None)
            stage["feedback"] = feedback.strip()
            _message(state, ws, "studio", feedback)
            ws["messages"][-1]["stage_id"] = stage_id
        else:
            _require(False)
        if action != "propose":
            ws.setdefault("stage_decisions", []).append({
                "stage_id": stage_id, "action": action, "revision": revision + 1,
                "asset_id": asset_id, "feedback": stage["feedback"],
            })
    return ws


def _choose(state, ws, asset):
    if ws["primary_asset_id"] or state["edits"]:
        raise ProjectError(409, "SOURCE_SELECTED", "Proiectul are deja o sursă. Deschide un proiect nou.")
    _require(asset["kind"] == "video" and asset["role"] in ("source", "variant"))
    if ws["stages"]:
        # A standalone MP4 can go straight to the editor. Respect a clip choice
        # already made in Studio and any active review of this specific clip.
        variants = {a["id"] for a in ws["assets"] if a["role"] == "variant"}
        reviews = [s for s in ws["stages"] if not s.get("skipped") and
                   (s["approved_asset_id"] in variants or asset["id"] in s["asset_ids"])]
        chosen = any(s["approved_asset_id"] == asset["id"] and asset["id"] in s["asset_ids"] for s in reviews)
        if asset["role"] != "variant" or (reviews and not chosen):
            raise ProjectError(409, "STAGES_PENDING", "Aprobă clipul ales pentru montaj.")
        _supersede(ws, ws["stages"])
    asset["role"] = "source"
    ws["primary_asset_id"] = asset["id"]
    state["upload"].update(asset_id=asset["id"], duration_s=asset["duration_s"])


def select(store, project_id, revision, asset_id):
    with _change(store, project_id, revision) as (state, ws):
        asset_path(store, project_id, asset_id)
        _choose(state, ws, _find(ws, asset_id))
    return ws


def add_asset(store, project_id, revision, role, file, size, name, *, verify=None, ai_label=False, bind=None):
    _require(role in ("source", "variant", "reference"))
    name = Path((name or "").replace("\\", "/")).name
    _require(0 < len(name) <= 255 and name.isprintable() and size is not None and 0 < size <= MAX_UPLOAD)
    suffix = Path(name).suffix.lower()
    if suffix not in FORMATS or (role != "reference" and suffix != ".mp4"):
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege MP4, JPEG, PNG, WebP, MP3 sau WAV.")
    kind = FORMATS[suffix][0]
    if kind == "video":
        check_mp4(file, size)
    directory = store._directory(project_id)
    asset_id = f"asset_{uuid4().hex}"
    with TemporaryDirectory(dir=directory) as tmp:
        path = Path(tmp) / (asset_id + suffix)
        with path.open("wb") as target:
            shutil.copyfileobj(file, target)
        if verify:
            verify()
        duration = _measure(path, kind)
        dest = directory / "assets" / path.name
        with _change(store, project_id, revision) as (state, ws):
            index = 1 + sum(a["kind"] == kind for a in ws["assets"])
            asset = {"id": asset_id, "alias": f"@{kind.title()}{index}", "name": name,
                     "kind": kind, "role": role, "duration_s": duration}
            if ai_label:
                asset["ai_label"] = True
            if role == "source":
                _choose(state, ws, asset)
            if bind:
                bind(ws, asset)
            ws["assets"].append(asset)
            if dest.parent.is_symlink():
                raise _missing()
            dest.parent.mkdir(exist_ok=True, mode=0o700)
            path.rename(dest)
    return ws


def _message(state, ws, room, text, reply_to=None):
    text = text.strip()
    _require(0 < len(text) <= 12000 and room in ("studio", "editing"))
    aliases = _names(ws)
    tokens = MENTION.findall(unicodedata.normalize("NFC", text))
    try:
        ids = list(dict.fromkeys(aliases[token.lower()] for token in tokens
                                 if not reply_to or token.lower() in aliases or NUMBERED.fullmatch(token)))
    except KeyError:
        raise ProjectError(422, "INVALID_INPUT", "Verifică numele materialelor menționate cu @.") from None
    ws["messages"].append({"id": f"msg_{uuid4().hex}", "room": room, "text": text,
                           "role": "assistant" if reply_to else "user", "reply_to": reply_to,
                           "source_id": ws["primary_asset_id"], "version": len(state["edits"]) or None,
                           "asset_ids": ids})


def send_brief(store, project_id, revision, room, text, base_version=None, style_only_ids=None, stage_id=None):
    with _change(store, project_id, revision) as (state, ws):
        head = len(state["edits"]) or None
        if room == "editing" and head != base_version:
            raise ProjectError(409, "VERSION_CONFLICT", "Verifică ultima versiune înainte de a trimite cererea.",
                               current_version=head)
        _message(state, ws, room, text)
        if stage_id is not None:
            _require(room == "studio")
            _stage(ws, stage_id)
            ws["messages"][-1]["stage_id"] = stage_id
        if style_only_ids:
            message = ws["messages"][-1]
            _require(set(style_only_ids) <= set(message["asset_ids"]))
            message["style_only_ids"] = list(dict.fromkeys(style_only_ids))
    return ws


def _apply_edit(store, state, message, edit):
    upload = state["upload"]
    _require(message["room"] == "editing" and message["source_id"] and edit
             and edit.keys() <= {"keep", "captions", "zooms", "broll", "music", "grade", "effects"})
    if (message["source_id"] != upload["asset_id"]
            or message["version"] != (len(state["edits"]) or None)):
        raise ProjectError(409, "VERSION_CONFLICT", "Sursa sau versiunea cererii s-a schimbat.")
    if state["edits"]:
        base = state["edits"][-1]
    else:
        path = _source(store._directory(upload["project_id"]))
        aspect = picture(probe(path)).aspect
        base = {"style": "original", "aspect": aspect, "look": "original",
                "segments": [{"src": upload["asset_id"], "in": 0, "out": upload["duration_s"]}],
                "captions": [], "zooms": [], "end_card": None, "broll": [], "music": None,
                "post": {"caption": "", "hashtags": []}, "ai_label": True}
    draft = base
    if "keep" in edit:
        try:
            # A replacement is already authored on the resulting edit clock.
            source = base | {key: empty for key, empty in (("music", None), ("effects", []), ("broll", []))
                             if key in edit}
            draft = recut(source, upload, edit["keep"], assets=_layer_assets(state))
        except (ValueError, KeyError, TypeError, OverflowError):
            raise ProjectError(422, "INVALID_INPUT", "Verifică tăieturile, viteza și intervalele inserțiilor sau efectelor.") from None
    # A model cannot add an unmentioned asset or repurpose a style-only reference.
    # An unchanged layer may survive a later, unrelated request.
    allowed = set(message["asset_ids"]) - set(message.get("style_only_ids", []))
    previous = list(base["broll"] if "broll" in edit else draft["broll"])
    proposed = edit.get("broll", [])
    _require(isinstance(proposed, list))
    for item in proposed:
        if item in previous:
            previous.remove(item)
        else:
            _require(isinstance(item, dict) and item.get("src") in allowed)
    music = edit.get("music")
    if music is not None and music != base["music"]:
        _require(isinstance(music, dict) and music.get("src") in allowed)
    draft = draft | {k: v for k, v in edit.items() if k != "keep"}
    _require(draft != base)
    saved = _append(state, draft)
    layer_files(store, saved)


def reply_brief(store, project_id, revision, reply_to, text, steps=None, edit=None, *, desktop_codex=False):
    with _change(store, project_id, revision) as (state, ws):
        _reply(store, state, ws, reply_to, text, steps, edit, desktop_codex=desktop_codex)
    return ws


def _reply(store, state, ws, reply_to, text, steps=None, edit=None, *, desktop_codex=False):
    """Apply to the caller's snapshot. Desktop can validate a proposal before committing it."""
    message = next((m for m in ws["messages"] if m["id"] == reply_to and m["role"] == "user"), None)
    _require(message is not None and not any(m["reply_to"] == reply_to for m in ws["messages"]))
    # Edits can advance without changing the workspace revision.
    if desktop_codex and (message["source_id"] != ws["primary_asset_id"]
                          or message["version"] != (len(state["edits"]) or None)):
        raise ProjectError(409, "VERSION_CONFLICT", "Sursa sau versiunea cererii s-a schimbat.")
    if steps is not None:
        _require(message["room"] == "studio" and all(s.strip() for s in steps))
        _plan(ws, steps)
    if edit is not None:
        _apply_edit(store, state, message, edit)
    _message(state, ws, message["room"], text, reply_to)
    if desktop_codex:
        ws["messages"][-1]["provider"] = "codex"
