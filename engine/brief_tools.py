"""Private, project-scoped Codex adapter. Only commit() writes a project snapshot."""

from typing import Literal

from pydantic import ValidationError

from . import mcp_server as mcp, studio, studio_recipes, workspace
from .projects import ProjectError, _read, _require, _summary

# These names reuse MCP validation and handlers without enabling an MCP server.
READS = ("list_workflows", "get_workflow", "get_brief", "get_project", "get_preview")
MEDIA = ("inspect_asset", "inspect_media", "analyze_references", "transcribe_media")
PROPOSALS = ("reply_brief", "propose_stage", "propose_generation")
TOOLS = (*READS, *MEDIA, "quote_higgsfield", *PROPOSALS)
BOUND = {"project_id", "revision", "reply_to", "message_id"}
DESCRIPTIONS = {
    "propose_generation": "Stage one request on any matching Studio stage, in any order. Use stage_id 'new' "
                          "if the plan has no matching stage. Supply the exact prompt, "
                          "ordered references and model settings. Set estimated_credits to 0 as a placeholder. "
                          "For voice supply the dialogue only. The creator selects a preset, requests a price "
                          "and approves a single job in Studio. No transfer or spend in this call.",
    "get_brief": "Read the selected request, stages, approved choices and asset IDs by alias. No other messages.",
    "get_project": "Read the head version, approval and timeline. Caption text requires include_captions and consent.",
    "get_preview": "Read the preview status of the current edit version.",
    "reply_brief": "Stage a Studio plan (steps and matching stage_kinds) or an Editing draft. "
                   "When a concept is accepted include first_generation in this same call so the creator "
                   "can choose quantity immediately. No stage_id required. No spending. "
                   "Use the final answer for the reply text.",
}


class PlanReply(mcp.Reply):
    stage_kinds: list[mcp.GenerationKind] | None = None
    first_generation: mcp.GenerationSpec | None = None


def _model(name):
    return PlanReply if name == "reply_brief" else mcp.TOOLS[name][0]


class Context(mcp.Parameters):
    revision: int
    reply_to: str


class Tool(mcp.Parameters):
    tool: str
    arguments: dict


class Request(Context):
    call: Tool
    permission: Literal["media", "quote"] | None = None
    quote: dict | None = None


class Reply(Context):
    text: str
    proposal: Tool | None = None
    quote: dict | None = None


def catalog():
    tools = []
    for name in TOOLS:
        description = mcp.TOOLS[name][1]
        schema = _model(name).model_json_schema()
        props = schema["properties"]
        for key in BOUND:
            props.pop(key, None)
        if name == "reply_brief":
            props.pop("text")
            props["steps"]["anyOf"][0]["minItems"] = 1
        if name == "get_project":
            props["include_captions"] = {"type": "boolean"}
        schema["required"] = [key for key in schema.get("required", []) if key in props]
        tools.append({"type": "function", "name": name, "description": DESCRIPTIONS.get(name, description),
                      "inputSchema": schema})
    return tools


def _context(state, body):
    ws = workspace._workspace(state)
    message = next((m for m in ws["messages"] if m["id"] == body.reply_to and m["role"] == "user"), None)
    _require(message is not None and not any(m["reply_to"] == body.reply_to for m in ws["messages"]))
    if (ws["revision"] != body.revision or message["source_id"] != ws["primary_asset_id"]
            or message["version"] != (len(state["edits"]) or None)):
        raise ProjectError(409, "WORKSPACE_CONFLICT", "Verifică mesajul, sursa și versiunea actuală.")
    return ws, message


def _arguments(call, ws, message):
    name = call.tool
    _require(name in TOOLS and not BOUND.intersection(call.arguments))
    model = _model(name)
    bound = {"project_id": ws["project_id"], "revision": ws["revision"],
             "message_id": message["id"], "reply_to": message["id"]}
    args = {k: v for k, v in bound.items() if k in model.model_fields}
    args.update(call.arguments)
    if name == "reply_brief":
        _require("text" not in args)
        args["text"] = "Pending"
    try:
        parsed = model.model_validate(args)
        values = parsed.model_dump(by_alias=True, exclude_unset=name == "reply_brief")
        if name == "reply_brief" and parsed.first_generation:
            values["first_generation"] = parsed.first_generation.model_dump()
        return values
    except ValidationError as exc:
        if any("duration_s" in item["loc"] for item in exc.errors()):
            raise ProjectError(422, "VIDEO_DURATION", "Pentru video, precizează o durată între 4 și 10 secunde.") from None
        raise ProjectError(422, "INVALID_INPUT", "Verifică argumentele instrumentului.") from None


_TITLES = {"portrait": "Portret", "outfit": "Ținută", "character": "Fișa personajului", "location": "Locație",
           "object": "Obiect", "storyboard": "Storyboard", "frame": "Imagine", "anchor": "Cadru de referință",
           "previs": "Previzualizare 3D", "video": "Video", "voice": "Voce"}


def _generation(store, ws, message, args, quote):
    kind = args["kind"]
    target = args["stage_id"]
    if target != "new":
        _, stage = workspace._stage(ws, target)
    else:
        stage = None
    requested = studio_recipes.intent(message["text"])
    direct = studio_recipes.direct_video(message["text"])
    if direct and kind != "video":
        raise ProjectError(422, "VIDEO_REQUESTED", "Ai cerut direct video, dar propunerea este pentru alt tip de material.")
    if stage is None or (requested == kind and stage.get("kind", kind) != kind):
        matching = [s for s in ws["stages"] if s.get("kind") == kind]
        if len(matching) > 1:
            raise ProjectError(422, "STAGE_TARGET", "Există mai multe etape de acest tip. Alege una și apasă „Cere o variantă”.")
        if matching:
            stage = matching[0]
        else:
            _require(not ws["primary_asset_id"] and len(ws["stages"]) < 64)
            stage = workspace._new_stage(_TITLES[kind]) | {"kind": kind}
            ws["stages"].append(stage)
            ws["steps"].append(stage["title"])
        args["stage_id"] = stage["id"]
    if message.get("stage_id", stage["id"]) != stage["id"] and requested != kind:
        raise ProjectError(422, "STAGE_TARGET", "Mesajul este legat de altă etapă. Alege etapa dorită în Brief.")
    if args["kind"] != "previs" and args["estimated_credits"] != 0:
        _require(quote and quote.get("model") == studio.MODELS[args["kind"]]
                 and quote.get("estimated_credits") == args["estimated_credits"]
                 and quote.get("aspect") == studio_recipes.ASPECTS.get(args["kind"], args["aspect"])
                 and (args["kind"] not in studio_recipes.SKILLS
                      or quote.get("resolution") == studio_recipes.resolution(args["kind"]))
                 and quote.get("duration_s") == args["duration_s"]
                 and quote.get("characters") == (len(args["prompt"]) if args["kind"] == "voice" else None))
    studio.propose_in_workspace(store, ws, desktop=True, **{k: v for k, v in args.items() if k not in ("project_id", "revision")})
    if direct:
        for other in ws["stages"][:ws["stages"].index(stage)]:
            if not other["approved_asset_id"] and not other.get("skipped"):
                workspace._skip(ws, other)


def _plan(store, ws, message, args, quote):
    """Bind the first proposal only after allocating stage IDs, in the same snapshot."""
    _require(message["room"] == "studio")
    steps = args["steps"]
    kinds = args.get("stage_kinds")
    if kinds is None:
        # Older plans use plain titles. Preserve their free-form stages.
        inferred = [studio_recipes.intent(title) for title in steps]
        if inferred and inferred[0] == "portrait":
            kinds = inferred
    first = args.get("first_generation")
    if kinds is not None:
        _require(len(kinds) == len(steps))
    workspace._plan(ws, steps)
    if kinds:
        for stage, kind in zip(ws["stages"], kinds, strict=True):
            if kind is None:
                continue
            _require(stage.get("kind", kind) == kind)
            stage["kind"] = kind
    if first:
        matches = [s for s in ws["stages"] if s.get("kind", first["kind"]) == first["kind"]]
        if not matches:
            raise ProjectError(422, "STAGE_KIND", "Propunerea nu corespunde niciunei etape din plan.")
        stage = next((s for s in matches if s["id"] == message.get("stage_id")), None)
        if not stage:
            stage = next((s for s in matches if not s.get("skipped") and not s["approved_asset_id"]), matches[0])
        stage.setdefault("kind", first["kind"])
        _generation(store, ws, message, first | {"message_id": message["id"], "stage_id": stage["id"]}, quote)


def _apply(store, state, body, proposal, text):
    ws, message = _context(state, body)
    changes = {}
    if proposal:
        _require(proposal.tool in PROPOSALS)
        args = _arguments(proposal, ws, message)
        if proposal.tool == "reply_brief":
            _require((args.get("steps") is None) != (args.get("edit") is None))
            if args.get("steps") is not None:
                _plan(store, ws, message, args, body.quote)
            else:
                _require(args.get("stage_kinds") is None and args.get("first_generation") is None)
                changes["edit"] = args["edit"]
        else:
            _require(message["room"] == "studio")
            if proposal.tool == "propose_stage":
                _require(message.get("stage_id", args["stage_id"]) == args["stage_id"])
                _, stage = workspace._stage(ws, args["stage_id"])
                workspace._propose(store, ws, stage, args["asset_ids"])
            else:
                _generation(store, ws, message, args, body.quote)
    workspace._reply(store, state, ws, message["id"], text, **changes, desktop_codex=True)


def commit(store, project_id, body):
    with workspace._change(store, project_id, body.revision) as (state, ws):
        _apply(store, state, body, body.proposal, body.text)
    return {"revision": ws["revision"]}


def _pick(data, *keys):
    return {key: data[key] for key in keys if key in data}


def _brief(ws, message):
    return {
        "request": message, "primary_asset_id": ws["primary_asset_id"],
        "assets": [_pick(a, "id", "alias", "handle", "role", "kind", "duration_s", "ai_label") for a in ws["assets"]],
        "stages": [_pick(s, "id", "kind", "title", "asset_ids", "approved_asset_id", "skipped", "needs_review") for s in ws["stages"]],
        "generations": [_pick(g, "stage_id", "kind", "status", "asset_id") for g in ws.get("generations", [])],
    }


def _project(state, captions):
    result = {"project": _summary(state), "edit": None}
    if state["edits"]:
        edit = state["edits"][-1]
        result["edit"] = _pick(edit, "segments", "captions", "effects", "grade", "zooms", "broll", "music", "aspect")
        if not captions:
            result["edit"]["captions"] = [_pick(c, "start", "end", "position", "emphasis") for c in edit["captions"]]
    return result


def _media_content(result):
    items = []
    for part in result.content:
        if part.type == "text":
            items.append({"type": "inputText", "text": part.text})
        elif part.type in ("image", "audio"):
            key = "imageUrl" if part.type == "image" else "audioUrl"
            items.append({"type": "inputImage" if part.type == "image" else "inputAudio",
                          key: f"data:{part.mimeType};base64,{part.data}"})
    return {"contentItems": items}


def run(store, project_id, body):
    state = _read(store._directory(project_id))
    ws, message = _context(state, body)
    call = body.call
    name = call.tool
    if name in PROPOSALS:
        # Validate against a disposable snapshot. A stop, timeout or lost call leaves no proposal.
        _apply(store, state, body, call, "Pending")
        return {"staged": True}
    captions = name == "get_project" and call.arguments.get("include_captions", False)
    if name == "get_project":
        _require(type(captions) is bool)
        call = Tool(tool=name, arguments={k: v for k, v in call.arguments.items() if k != "include_captions"})
    args = _arguments(call, ws, message)
    if name == "get_brief":
        return {"data": _brief(ws, message),
                "guidance": [mcp._skill(key) for key in studio_recipes.directions(ws, message)]}
    if "version" in args and args["version"] is not None:
        _require(args["version"] == message["version"])
    if name in MEDIA or captions:
        allowed = set(message["asset_ids"])
        if message["source_id"]:
            allowed.add(message["source_id"])
        _require(allowed and set(args.get("asset_ids", [])) <= allowed)
        if name == "inspect_asset":
            _require(args["asset_id"] in allowed)
        if name in ("inspect_media", "transcribe_media") or captions:
            _require(message["source_id"])
        if body.permission != "media":
            aliases = [a.get("handle", a["alias"]) for a in ws["assets"] if a["id"] in allowed]
            return {"permission": {"kind": "media", "aliases": aliases, "version": message["version"]}}
    if name == "get_project":
        return {"data": _project(state, captions)}
    if name == "quote_higgsfield":
        _require(message["room"] == "studio")
        if body.permission != "quote":
            return {"permission": {"kind": "quote", "model": args["model"]}}
    try:
        result = mcp._call(store, name, args)
    except (ValueError, OverflowError):
        raise ProjectError(422, "INVALID_INPUT", "Verifică argumentele și intervalele.") from None
    if name in MEDIA or name == "quote_higgsfield":
        _context(_read(store._directory(project_id)), body)
    if name in ("inspect_asset", "inspect_media"):
        return _media_content(result)
    if name == "get_preview":
        result = _pick(result, "version", "status", "progress")
    return {"data": result}
