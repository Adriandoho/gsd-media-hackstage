"""Local contract v1 projects. Only the engine handles filesystem paths."""

import fcntl
import json
import os
import re
import shutil
import subprocess
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from .cuts import recut
from .render import number, picture, probe, source_info, validate

PROJECTS = Path(__file__).resolve().parents[1] / "media" / "projects"
MAX_UPLOAD = 256 * 1024 * 1024
_FIRST = object()


class ProjectError(Exception):
    """An expected operation failure with a contract-safe response."""

    def __init__(self, status, code, message, **details):
        super().__init__(message)
        self.status = status
        self.body = {"error": {"code": code, "message": message, "retryable": False, **details}}


def _require(condition):
    if not condition:
        raise ProjectError(422, "INVALID_INPUT", "Verifică datele trimise.")


def _missing():
    return ProjectError(404, "NOT_FOUND", "Proiectul, versiunea sau materialul lipsește.")


def check_mp4(file, size):
    if size is None or size > MAX_UPLOAD:
        raise ProjectError(422, "INVALID_INPUT", "Alege un MP4 de cel mult 256 MiB.")
    header = file.read(12)
    file.seek(0)
    if header[4:8] != b"ftyp" or header[8:12] == b"qt  ":
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege un clip MP4 valid.")


def _fields(value, names, optional=()):
    required = set(names.split())
    _require(isinstance(value, dict) and required <= value.keys() <= required.union(optional))


def _validate_transcript(words, duration):
    _require(isinstance(words, list))
    previous_end = 0
    for word in words:
        _fields(word, "start end text")
        _require(isinstance(word["text"], str) and word["text"].strip())
        try:
            _require(previous_end <= number(word["start"]) < number(word["end"]) <= duration)
            previous_end = word["end"]
        except (ValueError, OverflowError):
            raise ProjectError(422, "INVALID_INPUT", "Timpi de transcriere invalizi.") from None


def _layer_assets(state):
    """Only secondary media registered with this project can be used as layers."""
    return {item["id"]: item for item in state.get("workspace", {}).get("assets", [])
            if item["role"] in ("variant", "reference")}


def _validate_edit(edit, upload, assets):
    _fields(edit, "id project_id version style aspect segments captions zooms broll "
                  "music look end_card post ai_label", ("grade", "effects"))
    _require(isinstance(edit["style"], str) and edit["style"].strip())
    _fields(edit["post"], "caption hashtags")
    tags = edit["post"]["hashtags"]
    _require(isinstance(edit["post"]["caption"], str) and isinstance(tags, list)
             and all(isinstance(tag, str) for tag in tags))
    for key, fields in (("segments", "src in out"), ("captions", "start end text emphasis"),
                        ("zooms", "at scale duration")):
        _require(isinstance(edit[key], list))
        for item in edit[key]:
            _fields(item, fields, {"captions": ("position",), "segments": ("speed",)}.get(key, ()))
    if edit["end_card"] is not None:
        _fields(edit["end_card"], "text duration")
    try:
        validate(edit, upload["asset_id"], upload["duration_s"], assets=assets)
    except (ValueError, OverflowError):
        raise ProjectError(422, "INVALID_INPUT", "Montaj invalid pentru acest material.") from None


def _summary(state):
    head = len(state["edits"])
    approved = next((d["version"] for d in reversed(state["decisions"]) if d["approved"]), None)
    return {"project_id": state["upload"]["project_id"], "head_version": head or None,
            "approved_version": approved, "versions": list(range(1, head + 1))}


def _version(state, version):
    _require(type(version) is int and version > 0)
    if version > len(state["edits"]):
        raise _missing()
    return state["edits"][version - 1]


def _append(state, draft):
    upload = state["upload"]
    edit = draft | {"project_id": upload["project_id"], "id": f"edit_{uuid4().hex}",
                    "version": len(state["edits"]) + 1}
    _validate_edit(edit, upload, _layer_assets(state))
    state["edits"].append(edit)
    return edit


def _read(directory):
    try:
        return json.loads((directory / "project.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise _missing() from None


def _source(directory):
    source = directory / "source.mp4"
    if not source.exists():
        # A chosen Studio variant stays at its original immutable asset path.
        asset_id = _read(directory)["upload"]["asset_id"]
        if not asset_id or not re.fullmatch(r"asset_[0-9a-f]{32}", asset_id):
            raise _missing()
        source = directory / "assets" / (asset_id + ".mp4")
        if source.parent.is_symlink():
            raise _missing()
    if not source.is_file() or source.is_symlink():
        raise _missing()
    return source


def _save(directory, state):
    # Readers see the complete previous snapshot until the replacement succeeds.
    with TemporaryDirectory(dir=directory) as tmp:
        temporary = Path(tmp) / "project.json"
        with temporary.open("w", encoding="utf-8") as file:
            json.dump(state, file, ensure_ascii=False, allow_nan=False)
            file.flush()
            os.fsync(file.fileno())
        temporary.replace(directory / "project.json")


def _inspect(source):
    try:
        streams, duration = source_info(source)
    except (KeyError, ValueError, subprocess.CalledProcessError):
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege un clip MP4 valid.") from None
    return duration, any(s["codec_type"] == "audio" for s in streams)


class ProjectStore:
    """One local source and one JSON snapshot per project on the Mac."""

    def __init__(self, root=PROJECTS):
        self.root = Path(root).resolve()

    def _directory(self, project_id):
        if not isinstance(project_id, str) or not re.fullmatch(r"prj_[0-9a-f]{32}", project_id):
            raise _missing()
        directory = self.root / project_id
        if not directory.is_dir() or directory.is_symlink():
            raise _missing()
        return directory

    def create(self, source, transcript=None):
        """Copy a trusted local MP4 before measuring it. Publish only a complete project."""
        source = Path(source)
        if not source.is_file():
            raise _missing()
        if source.suffix.lower() != ".mp4":
            raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege un clip MP4 valid.")
        with source.open("rb") as file:
            return self.import_file(file, transcript=transcript)

    def import_file(self, file, *, transcript=None, analyze=None):
        """Publish the source, optional private analysis and upload record together."""
        self.root.mkdir(parents=True, exist_ok=True)
        project_id = f"prj_{uuid4().hex}"
        with TemporaryDirectory(dir=self.root) as tmp:
            directory = Path(tmp) / project_id
            directory.mkdir(mode=0o700)
            original = directory / "source.mp4"
            with original.open("wb") as target:
                shutil.copyfileobj(file, target)
            duration, has_audio = _inspect(original)
            words = [] if transcript is None else transcript
            if analyze is not None:
                words = analyze(original, duration, has_audio)
            _validate_transcript(words, duration)
            _require(has_audio or not words)
            upload = {"project_id": project_id, "asset_id": f"asset_{uuid4().hex}",
                      "duration_s": duration, "transcript": words}
            _save(directory, {"upload": upload, "edits": [], "decisions": []})
            directory.rename(self.root / project_id)
        return upload

    def asset(self, asset_id):
        """Resolve an opaque source ID, including projects saved before HTTP support."""
        if not re.fullmatch(r"asset_[0-9a-f]{32}", asset_id):
            raise _missing()
        for directory in self.root.glob("prj_*"):
            snapshot = directory / "project.json"
            if directory.is_symlink() or snapshot.is_symlink() or not snapshot.is_file():
                continue
            try:
                # The normal lookup checks the directory ID and rejects symlinks.
                candidate = self.upload(directory.name)["asset_id"]
            except (ProjectError, OSError, ValueError, TypeError, KeyError):
                # An unrelated invalid snapshot must not hide a healthy project's source.
                continue
            if candidate == asset_id:
                return _source(directory)
        raise _missing()

    @contextmanager
    def locked(self, project_id, *, save=True):
        directory = self._directory(project_id)
        # A separate inode keeps the lock valid across atomic snapshot replacements.
        with (directory / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            state = _read(directory)
            yield state
            if save:
                _save(directory, state)

    @contextmanager
    def _update(self, project_id, base_version):
        with self.locked(project_id) as state:
            head = len(state["edits"])
            if base_version is _FIRST:
                base_version = 0
            else:
                _require(type(base_version) is int and base_version > 0)
                if not head:
                    raise _missing()
            if base_version != head:
                raise ProjectError(409, "VERSION_CONFLICT",
                                   f"Există deja o versiune mai nouă. Verifică v{head} "
                                   "înainte de a reaplica schimbarea.", current_version=head)
            yield state

    def upload(self, project_id):
        return _read(self._directory(project_id))["upload"]

    def transcript_status(self, project_id):
        """Report how the source transcript was obtained, including legacy imports."""
        directory = self._directory(project_id)
        index = directory / "analysis" / "index.json"
        if self.upload(project_id)["transcript"]:
            return "ready"
        try:
            if not index.parent.is_symlink() and not index.is_symlink() and index.is_file():
                evidence = json.loads(index.read_text(encoding="utf-8"))
                if isinstance(evidence, dict):
                    if evidence.get("has_audio") is False:
                        return "no_audio"
                    status = evidence.get("transcript_status")
                    if status in ("not_requested", "no_words"):
                        return status
        except (OSError, ValueError):
            # Missing optional evidence must not hide a valid project.
            pass
        return "unknown"

    def project(self, project_id):
        return _summary(_read(self._directory(project_id)))

    def decisions(self, project_id):
        return _read(self._directory(project_id))["decisions"]

    def edit(self, project_id, version):
        return _version(_read(self._directory(project_id)), version)

    def create_edit(self, project_id, draft):
        """Save the first timeline prepared by the engine, with server-owned IDs."""
        _require(isinstance(draft, dict) and not {"id", "project_id", "version"}.intersection(draft))
        with self._update(project_id, _FIRST) as state:
            source = _source(self._directory(project_id))
            try:
                display = picture(probe(source))
            except (ValueError, subprocess.CalledProcessError):
                raise ProjectError(415, "UNSUPPORTED_MEDIA", "Dimensiuni sau rotație incompatibile.") from None
            if draft.get("aspect") == "Original" and draft.get("look") == "original":
                draft = draft | {"aspect": display.aspect}
            elif draft.get("aspect") != display.aspect:
                raise ProjectError(415, "UNSUPPORTED_MEDIA",
                                   "Stilul nu corespunde proporțiilor sursei. Alege Original.")
            return _append(state, draft)

    def revise(self, project_id, base_version, changes):
        _require(isinstance(changes, dict) and changes and changes.keys() <= {"zooms", "captions"})
        with self._update(project_id, base_version) as state:
            return _append(state, state["edits"][-1] | changes)

    def preview_cut(self, project_id, base_version, keep):
        """A new local draft. The v1 manual changes route stays limited to text and zooms."""
        with self._update(project_id, base_version) as state:
            try:
                draft = recut(state["edits"][-1], state["upload"], keep, assets=_layer_assets(state))
            except (ValueError, KeyError, TypeError, OverflowError):
                raise ProjectError(422, "INVALID_INPUT",
                                   "Alege o selecție nouă de intervale valide, fără suprapuneri.") from None
            return _append(state, draft)

    def restore(self, project_id, base_version, source_version):
        with self._update(project_id, base_version) as state:
            return _append(state, _version(state, source_version))

    def approve(self, project_id, base_version, approved, comment=""):
        _require(type(approved) is bool and isinstance(comment, str))
        with self._update(project_id, base_version) as state:
            state["decisions"].append({"version": base_version, "approved": approved,
                                       "comment": comment})
            return _summary(state)

    def render_inputs(self, project_id, version, quality):
        """Resolve local worker inputs. Only the approved version is eligible for final."""
        _require(quality in ("preview", "final"))
        directory = self._directory(project_id)
        state = _read(directory)
        edit = _version(state, version)
        if quality == "final" and _summary(state)["approved_version"] != version:
            raise ProjectError(409, "NOT_APPROVED", "Aprobă această versiune înainte de export.")
        return edit, _source(directory), state["upload"]["asset_id"]
