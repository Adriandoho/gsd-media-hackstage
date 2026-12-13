"""First draft from a local preset. Editorial cuts require a later decision."""

import json
from pathlib import Path

from .projects import ProjectError
from .render import FPS, frame

LIBRARY = Path(__file__).resolve().parents[1] / "library"


def styles():
    # The v1 client initially selects the first style.
    return [json.loads((LIBRARY / name).read_text(encoding="utf-8"))
            for name in ("original.json", "ugc-produs-rapid.json")]


def revise_edit(store, project_id, base_version, *, changes=None, request=None):
    """Keep HTTP and MCP revisions on the same mutation and conflict path."""
    if changes is not None and request is None:
        return store.revise(project_id, base_version, changes)
    if changes is not None or not request or not request.strip():
        raise ProjectError(422, "INVALID_INPUT", "Trimite fie o cerere, fie modificări explicite.")
    head = store.project(project_id)["head_version"]
    if head is None:
        raise ProjectError(404, "NOT_FOUND", "Proiectul nu are încă un montaj.")
    if base_version != head:
        raise ProjectError(409, "VERSION_CONFLICT",
                           f"Există deja o versiune mai nouă. Verifică v{head} "
                           "înainte de a reaplica schimbarea.", current_version=head)
    raise ProjectError(503, "PROVIDER_UNAVAILABLE",
                       "Chatul nu este conectat încă. Poți modifica manual subtitrările și zoomurile.")


def _captions(words, duration):
    """Keep the original transcript intact, including words shorter than one frame."""
    captions = []
    for word in words:
        start, end = word["start"], word["end"]
        if frame(start) == frame(end):
            tick = min(frame(start), frame(duration) - 1)
            start, end = tick / FPS, min((tick + 1) / FPS, duration)
        previous_end = captions[-1]["end"] if captions else 0
        if frame(start) < frame(previous_end):
            # Words sharing a tick must share the same label, in spoken order.
            captions[-1]["text"] += " " + word["text"]
            captions[-1]["end"] = max(previous_end, end)
        else:
            captions.append({"start": max(start, previous_end), "end": end,
                             "text": word["text"], "emphasis": not captions})
    return captions


def first_edit(store, project_id, asset_id, style_id):
    upload = store.upload(project_id)
    style = next((s for s in styles() if s["id"] == style_id), None)
    if style is None or asset_id != upload["asset_id"]:
        raise ProjectError(422, "INVALID_INPUT", "Verifică materialul și stilul proiectului.")
    duration = upload["duration_s"]
    captions = _captions(upload["transcript"], duration) if style["captions"]["words_per_line"] else []
    zooms = []
    if style["zoom_on_emphasis"] > 1 and duration >= 1.5:
        zooms.append({"at": 1.2, "duration": 0.3, "scale": style["zoom_on_emphasis"]})
    return store.create_edit(project_id, {
        "style": style_id, "aspect": style["aspect"], "look": style["look"],
        "segments": [{"src": asset_id, "in": 0, "out": duration}],
        "captions": captions, "zooms": zooms, "end_card": None, "broll": [], "music": None,
        "post": {"caption": "", "hashtags": []}, "ai_label": True,
    })
