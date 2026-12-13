"""One creator decision per production attempt. Desktop and external attempts have separate owners."""

import asyncio
from uuid import uuid4

from . import studio_recipes, workspace
from .inbox import attach_result, generation_input
from .production import blender_previs
from .projects import ProjectError, _missing, _require

MODELS = {
    "portrait": "text2image_soul_v2", "character": "nano_banana_3", "location": "nano_banana_3",
    "outfit": "nano_banana_3", "anchor": "nano_banana_3",
    "object": "nano_banana_3", "storyboard": "nano_banana_3", "frame": "nano_banana_3",
    "previs": "blender", "video": "seedance_2_5", "voice": "elevenlabs_v4",
}
ROLES = {"motion": "video", "sound": "audio", "opening": "image", "ending": "image",
         "identity": "image", "outfit": "image", "location": "image", "object": "image", "style": "image"}


def _job(ws, generation_id, *allowed):
    job = next((j for j in ws.get("generations", []) if j["id"] == generation_id), None)
    if not job:
        raise _missing()
    if job["status"] not in allowed:
        raise ProjectError(409, "GENERATION_CONFLICT", "Verifică starea cererii. Nu reporni generarea.")
    # An existing receipt can finish after a skip or handoff. No new spend.
    receiving = job["status"] in ("running", "claimed")
    _, stage = workspace._stage(ws, job["stage_id"], allow_closed=receiving)
    if not receiving and stage.get("skipped"):
        raise ProjectError(409, "STAGE_SKIPPED", "Ai sărit peste această etapă. Reia etapa pentru o cerere nouă.")
    return job, stage


def propose(store, project_id, revision, stage_id, message_id, kind, prompt, estimated_credits,
            references, aspect=None, duration_s=None, scene=None, voice_id=None, generate_audio=False):
    """Freeze the provider, prompt, inputs, their exact order and a one-attempt budget."""
    with workspace._change(store, project_id, revision) as (_, ws):
        propose_in_workspace(store, ws, stage_id, message_id, kind, prompt, estimated_credits,
                             references, aspect, duration_s, scene, voice_id, generate_audio)
    return ws


def propose_in_workspace(store, ws, stage_id, message_id, kind, prompt, estimated_credits,
                         references, aspect=None, duration_s=None, scene=None, voice_id=None, generate_audio=False,
                         *, desktop=False):
    project_id = ws["project_id"]
    local = kind == "previs"
    native = desktop and not local
    _require(kind in MODELS and bool(prompt.strip()) and "\x00" not in prompt)
    _require(native or (estimated_credits == 0 if local else estimated_credits > 0))
    spec = {"kind": kind, "model": MODELS[kind], "estimated_credits": estimated_credits}
    _require((scene is not None) == local)
    if not (native and kind == "voice"):
        _require((voice_id is not None) == (kind == "voice"))
    if kind == "video" and duration_s is None:
        raise ProjectError(422, "VIDEO_DURATION", "Pentru video, precizează o durată între 4 și 10 secunde.")
    _require((duration_s is not None) == (kind == "video") and (kind == "video" or not generate_audio))
    if local:
        _require(not references and not aspect)
        spec.update(scene=scene, aspect=scene["aspect"], duration_s=scene["duration_s"])
    elif kind == "voice":
        _require(not references and not aspect and len(prompt) <= 500)
        spec.update(voice_id=voice_id)
    else:
        _require(aspect in ("9:16", "16:9", "1:1", "3:4"))
        spec.update(aspect=aspect)
        if kind == "video":
            spec.update(draft=True, resolution="480p", duration_s=duration_s, generate_audio=generate_audio)
        else:
            _require(kind != "portrait" or not references)
            spec.update(resolution=studio_recipes.resolution(kind), aspect=studio_recipes.ASPECTS.get(kind, aspect))

    _, stage = workspace._stage(ws, stage_id)
    if stage.get("kind", kind) != kind:
        raise ProjectError(422, "STAGE_KIND", "Tipul cerut nu corespunde etapei. Alege etapa dorită sau detașeaz-o în Brief.")
    message = next((m for m in ws["messages"] if m["id"] == message_id and m["role"] == "user"
                    and m["room"] == "studio" and (desktop or m.get("stage_id", stage_id) == stage_id)), None)
    if message is None:
        raise ProjectError(422, "STAGE_TARGET", "Mesajul este legat de altă etapă. Detașează etapa în Brief.")
    if stage.get("skipped") and not desktop:
        raise ProjectError(409, "STAGE_SKIPPED", "Reia etapa în Studio înainte să propui o generare.")
    # Only actual choices constrain references. Empty suggestions impose no prerequisites.
    selected = [s for s in ws["stages"] if s["approved_asset_id"] and s is not stage]
    choices = {s.get("kind"): s["approved_asset_id"] for s in selected}
    rejected = {a for s in selected for a in s["asset_ids"]} - {s["approved_asset_id"] for s in selected}
    rejected.difference_update(message["asset_ids"])
    if kind == "character":
        references = studio_recipes.character_references(ws, choices, message, references)
    if kind == "outfit":
        _require(all(r["role"] in ("outfit", "object", "style") for r in references))
    if kind == "anchor":
        for role, step in (("identity", "character"), ("location", "location")):
            ids = [r["asset_id"] for r in references if r["role"] == role]
            _require(len(ids) <= 1 and (not ids or step not in choices or ids == [choices[step]] or ids[0] in message["asset_ids"]))
    if kind == "video":
        if desktop and studio_recipes.direct_video(message["text"]):
            references = studio_recipes.video_references(choices, message, references)
        spec["mode"] = "omni_reference" if references else "text"
    spec["references"] = references
    spec["prompt"] = studio_recipes.image_prompt(kind, prompt.strip(), references)
    _require(len(spec["prompt"]) <= 12000)
    roles = [ref["role"] for ref in references]
    _require(len({(r["asset_id"], r["role"]) for r in references}) == len(references))
    _require(roles.count("opening") <= 1 and roles.count("ending") <= 1)
    for ref in references:
        asset, _ = workspace.asset_path(store, project_id, ref["asset_id"])
        if asset["id"] in rejected or ROLES.get(ref["role"]) != asset["kind"]:
            raise ProjectError(422, "REFERENCE_MISMATCH", "Verifică variantele alese și rolul fiecărei referințe. Poți indica varianta dorită cu @.")
        _require(kind == "video" or asset["kind"] == "image")
    job = spec | {"id": "gen_" + uuid4().hex, "stage_id": stage_id, "message_id": message_id,
                  "status": "permission" if references else "quoted"}
    if native:
        # The creator chooses the voice and authorizes the exact quote in Studio.
        job.pop("voice_id", None)
        job.pop("estimated_credits")
        job.update(connector="higgsfield", status="permission")
        if kind in studio_recipes.SKILLS and (count := studio_recipes.requested_count(message["text"])):
            job["suggested_count"] = count
    if desktop:
        stage.pop("skipped", None)
    ws.setdefault("generations", []).append(job)


def decide(store, project_id, revision, generation_id, action):
    """This entry point is only mounted on the local creator UI, never on MCP."""
    allowed = {"allow_inputs": ("permission",), "approve": ("quoted",),
               "decline": ("permission", "pricing", "quoted", "approved")}
    with workspace._change(store, project_id, revision) as (_, ws):
        job, _ = _job(ws, generation_id, *allowed[action])
        _require(not job.get("connector") or action == "decline")
        if action == "allow_inputs":
            job.update(status="quoted", transfer_revision=revision + 1)
        elif action == "approve":
            job.update(status="approved", approval_revision=revision + 1)
        else:
            job.update(status="declined", declined_revision=revision + 1)
    return ws


def _claim(store, project_id, revision, generation_id, confirmed_credits):
    with workspace._change(store, project_id, revision) as (_, ws):
        job, _ = _job(ws, generation_id, "approved")
        _require(not job.get("connector"))
        _require(not job["references"] or job.get("transfer_revision"))
        if confirmed_credits > job["estimated_credits"]:
            raise ProjectError(409, "OVER_BUDGET", "Costul depășește suma aprobată. Cere un nou acord.")
        _require((confirmed_credits == 0) == (job["model"] == "blender"))
        for ref in job["references"]:
            workspace.asset_path(store, project_id, ref["asset_id"])
        job.update(status="claimed", confirmed_credits=confirmed_credits, claimed_revision=revision + 1)
    return job


def report(store, project_id, revision, generation_id, status, provider_job_id=None):
    """Keep the original provider receipt for recovery. Never submit while reporting a result."""
    with workspace._change(store, project_id, revision) as (_, ws):
        job, _ = _job(ws, generation_id, "claimed", "running")
        _require(not job.get("connector"))
        if status == "running":
            _require(job["status"] == "claimed" and job["model"] != "blender" and provider_job_id)
            _require(not any(j.get("provider_job_id") == provider_job_id for j in ws["generations"]))
            job.update(status="running", provider_job_id=provider_job_id)
        else:
            _require(status == "failed" and provider_job_id == job.get("provider_job_id"))
            job["status"] = "failed"
    return ws


def complete(store, project_id, revision, generation_id, provider_job_id=None, *, local_input=None):
    """Atomically publish a validated result and its stage association, never approve it."""
    ws = workspace.get_brief(store, project_id)
    request, _ = _job(ws, generation_id, "claimed", "running")
    _require(not request.get("connector"))
    local = request["model"] == "blender"
    _require(local == bool(local_input) and (request["status"] == "claimed") == local
             and request.get("provider_job_id") == provider_job_id)
    expected = {"video": "video", "previs": "video", "voice": "audio"}.get(request["kind"], "image")
    input_id = local_input or generation_input(store, generation_id, expected)

    def bind(current, asset):
        job, stage = _job(current, generation_id, request["status"])
        _require(asset["kind"] == expected and job.get("provider_job_id") == provider_job_id)
        _require(not any(j.get("input_id") == input_id for j in current["generations"]))
        stage["asset_ids"].append(asset["id"])
        asset["generation_id"] = generation_id
        job.update(status="completed", asset_id=asset["id"], input_id=input_id)

    return attach_result(store, project_id, revision, input_id, expected,
                         "variant" if request["kind"] == "video" else "reference", bind)


async def start(store, project_id, revision, generation_id, confirmed_credits):
    job = await asyncio.to_thread(_claim, store, project_id, revision, generation_id, confirmed_credits)
    if job["model"] != "blender":
        # A single-use handoff to the creator's active AI. The server has no paid provider credentials.
        return {"project_id": project_id, "revision": revision + 1, "submitted": False,
                "generation": job, "result_stem": generation_id,
                "next": "Submit once with your authorized connector. Record its ID with report_generation. "
                        "Save the exact output in the private inbox under result_stem with its original extension. "
                        "Then call complete_generation with the same provider job ID."}
    try:
        metadata, _ = await blender_previs(store, **job["scene"])
        current = workspace.get_brief(store, project_id)
        return await asyncio.to_thread(complete, store, project_id, current["revision"], generation_id,
                                       local_input=metadata["input_id"])
    except (Exception, asyncio.CancelledError):
        current = workspace.get_brief(store, project_id)
        if any(j["id"] == generation_id and j["status"] == "claimed" for j in current["generations"]):
            report(store, project_id, current["revision"], generation_id, "failed")
        raise
