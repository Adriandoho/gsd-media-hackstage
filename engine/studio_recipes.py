"""Studio-specific defaults shared by proposals, pricing and the desktop connector."""

import re
import unicodedata

from .projects import ProjectError, _require

SKILLS = {
    "portrait": "character-portrait", "outfit": "outfit", "character": "character-sheet",
    "location": "location", "anchor": "anchor-frame", "video": "seedance-prompt-writer",
    "frame": "image-generation", "storyboard": "image-generation", "object": "image-generation",
}
ASPECTS = {"portrait": "3:4", "outfit": "3:4", "character": "16:9"}


def resolution(kind):
    return "4k" if kind == "character" else "2k"


def requested_count(text):
    match = re.search(r"\b([1-4])\s+(?:imagini|variante|portrete|fotografii|poze|images|variants|portraits)\b",
                      text, re.I)
    return int(match[1]) if match else None


# Hints for selecting instructions and interpreting plain stage titles.
# A match never authorizes or submits a job.
_INTENTS = (
    ("character", r"character[ -]?sheet|fisa (?:de |a )?personaj|turnaround"),
    ("anchor", r"anchor[ -]?frame|cadru(?:l)? (?:ancora|initial|de deschidere)|first frame"),
    ("portrait", r"portret|headshot|portrait|chipul|fata (?:personaj|de studio)"),
    ("outfit", r"outfit|tinuta|flat[ -]?lay|garderoba|wardrobe"),
    ("location", r"locatie|locatia|decor|location|fundal"),
    ("video", r"video|seedance|clip|animatie"),
    ("frame", r"imagin|image|poza|foto|poster|ilustratie"),
)


def _words(text):
    words = unicodedata.normalize("NFD", re.sub(r"@\w+", "", text.lower()))
    return "".join(c for c in words if not unicodedata.combining(c))


_NO_OPENING = re.compile(
    r"\b(?:fara|nu mai|omit\w*|sar\w* peste|skip|without)\b[^.,;\n]{0,40}"
    r"\b(?:cadr\w*|imagin\w*|start|anchor|frame|still)\b")


def direct_video(text):
    words = _words(text)
    return bool(re.search(r"\b(?:direct|straight)\s+(?:(?:cu|la|to)\s+)?(?:video|clip(?:ul)?|seedance)\b", words)
                or (_NO_OPENING.search(words) and re.search(r"\b(?:video|clip(?:ul)?|seedance)\b", words)))


def intent(text):
    if direct_video(text):
        return "video"
    words = _words(text)
    return next((kind for kind, pattern in _INTENTS if re.search(r"\b(?:" + pattern + ")", words)), None)


def directions(ws, message):
    if message["room"] != "studio":
        return []
    stage = next((s for s in ws["stages"] if s["id"] == message.get("stage_id")), None)
    if not stage:
        stage = next((s for s in ws["stages"] if not s["approved_asset_id"] and not s.get("skipped")), {})
    current = stage.get("kind") or intent(stage.get("title", ""))
    requested = intent(message["text"])
    kinds = [current if current and requested == "frame" else requested or current]
    # A short acceptance before a plan exists often starts with a casting portrait.
    if not stage and not requested:
        kinds += ["portrait", "frame"]
    elif not stage and requested == "video" and not direct_video(message["text"]):
        kinds.append("portrait")
    return list(dict.fromkeys(SKILLS[k] for k in kinds if k in SKILLS))


# A portrait is a neutral identity source. The model supplies physical traits in
# separate clauses. Discard scene/art direction that leaks in from a film brief.
_SCENE = re.compile(
    r"\b(?:19\d\d|\d+\s*mm|film\w*|cinema\w*|vintage|retro|analog\w*|grain\w*|bloom|halation|"
    r"bokeh|vignett\w*|sepia|grading|faded|fading|nostalg\w*|filter\w*|effects?|flar\w*|"
    r"sunset|sunrise|golden hour|afternoon|sunlight|shadows?|light(?:ing)?|backlit|"
    r"background|wall|shutters|cafe|beach|summer|setting|scenery|outfit|dress|sundress|"
    r"collage|grid|panel\w*|triptych|montage|diptych|sunglasses|profile|"
    r"granula\w*|efect\w*|apus|fundal|lumin\w*|decor|colaj|ochelari|rochie)\b", re.I)


def image_prompt(kind, prompt, references):
    if kind == "portrait":
        traits = [p.strip() for p in re.split(r"[,.;\n]+", prompt) if p.strip() and not _SCENE.search(p)]
        return ("Single studio product photograph of one original fictional adult. "
                + (", ".join(traits) + ". " if traits else "")
                + "One centered frontal head and shoulders, full head visible, eye level, direct gaze, "
                "relaxed neutral expression, both eyes in sharp focus, hair clear of the face. "
                "Even neutral studio illumination, seamless pale grey backdrop, accurate natural skin tones, "
                "visible pores, fine hair, sharp facial contours, clean untreated photographic detail. "
                "One continuous full-bleed photograph.")
    if kind == "outfit":
        return ("One overhead flat lay product photograph on a plain neutral surface. "
                "Arrange only the garments, shoes and accessories in wearing order, entirely visible, "
                "separated, true textures and proportions, soft even light. " + prompt)
    if kind == "character":
        wardrobe = ("Image 2 controls the entire outfit, shoes and accessories in every view. "
                    if len(references) == 2 else "Keep the same clothing in all views. ")
        return ("One landscape character sheet, exactly three panels. "
                "Image 1 defines the exact face, hairline, skin and distinguishing features. " + wardrobe
                + "Left: front view from below the chin through the shoes. Center: full-length back view. "
                "Right: large frontal close-up, the only visible face. One person throughout, matching "
                f"proportions and neutral light, clean edge-to-edge panels. {prompt}\n"
                "Ignore backgrounds in the reference images. Use the same uniform light grey studio background "
                "in all three panels. Keep it seamless and evenly lit, with no texture, gradients, scenery, "
                "props or visual effects.")
    return prompt


def video_references(choices, message, refs):
    """Resolve an implicit request to use the project's references, never an arbitrary gallery item."""
    words = _words(message["text"])
    if _NO_OPENING.search(words):
        refs = [r for r in refs if r["role"] != "opening"]
    named = message["asset_ids"]
    if refs or (not named and not re.search(r"\breferin|\breference", words)) or re.search(r"\b(?:fara|without) (?:alte )?refer", words):
        return refs
    inputs = [("identity", choices.get("character") or choices.get("portrait")), ("location", choices.get("location"))]
    refs = [{"asset_id": aid, "role": role} for role, aid in inputs if aid and (not named or aid in named)]
    if not refs or set(named) - {r["asset_id"] for r in refs}:
        raise ProjectError(422, "REFERENCE_MISMATCH", "Indică în Brief cu @ ce referințe vrei pentru video și rolul lor.")
    return refs


def character_references(ws, choices, message, refs):
    """Use ordered roles, never guessing an unrelated face or outfit from the gallery."""
    named = [aid for aid in message["asset_ids"] if any(
        a["id"] == aid and a["kind"] == "image" for a in ws["assets"])]
    identity, outfit = choices.get("portrait"), choices.get("outfit")
    if not refs:
        face = identity or next((aid for aid in named if aid != outfit), None)
        if face:
            refs = [{"role": "identity", "asset_id": face}]
            clothing = outfit or next((aid for aid in named if aid != face), None)
            if clothing:
                refs.append({"role": "outfit", "asset_id": clothing})
    if len(refs) == 1 and outfit:
        refs = [*refs, {"role": "outfit", "asset_id": outfit}]
    if [r["role"] for r in refs] not in (["identity"], ["identity", "outfit"]):
        raise ProjectError(422, "IDENTITY_REQUIRED", "Pentru fișa personajului, indică portretul cu @. Ținuta este opțională.")
    ids = [r["asset_id"] for r in refs]
    _require(len(ids) == len(set(ids)) and set(named) <= set(ids))
    _require(not identity or ids[0] == identity)
    _require(not outfit or ids[1:] == [outfit])
    origins = {j["asset_id"]: j["kind"] for j in ws.get("generations", []) if j.get("asset_id")}
    _require(origins.get(ids[0]) != "outfit")
    if len(ids) == 2:
        _require(origins.get(ids[1]) != "portrait")
    if not identity and named and named[0] != outfit and origins.get(named[0]) != "outfit":
        _require(ids[0] == named[0])
    return refs
