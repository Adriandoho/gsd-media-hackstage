"""Local-only HTTP adapter for contract v1 edits, previews and approved exports."""

import re
import subprocess
from contextlib import asynccontextmanager
from threading import BoundedSemaphore
from typing import Literal

from fastapi import FastAPI, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, PositiveInt
from starlette.exceptions import HTTPException

from . import studio, workspace
from .analysis import analyze
from .editing import first_edit, revise_edit, styles
from .jobs import RenderQueue
from .projects import MAX_UPLOAD, ProjectError, ProjectStore, check_mp4

LOCAL_HOSTS = {"localhost", "127.0.0.1"}
ORIGINS = {f"http://{host}:{port}" for host in LOCAL_HOSTS for port in (5173, 8000)}


class ProjectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    project_id: str


class WorkspaceWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int


class ProjectAction(WorkspaceWrite):
    stamp: str = Field(pattern=r"^[0-9]{1,24}$")
    action: Literal["rename", "pin", "unpin", "archive", "restore", "trash"]
    title: str | None = Field(default=None, max_length=100)


class BriefRequest(WorkspaceWrite):
    base_version: PositiveInt | None = None
    style_only_ids: list[str] | None = None
    stage_id: str | None = None
    room: Literal["studio", "editing"]
    text: str


class StageAction(WorkspaceWrite):
    action: Literal["propose", "approve", "revise", "select_image", "clear_image", "skip", "resume"]
    asset_id: str | None = None
    feedback: str | None = None


class Selection(WorkspaceWrite):
    asset_id: str


class ImageName(WorkspaceWrite):
    handle: str = Field(min_length=1, max_length=65)


class GenerationDecision(WorkspaceWrite):
    action: Literal["allow_inputs", "approve", "decline"]


class PriceRequest(WorkspaceWrite):
    voice_id: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{1,128}$")


class CreditApproval(WorkspaceWrite):
    credits: float = Field(gt=0, allow_inf_nan=False)


class GenerateRequest(CreditApproval, PriceRequest):
    count: int = Field(ge=1, le=4)


class EditRequest(ProjectRequest):
    asset_id: str
    style_id: str


class VersionRequest(ProjectRequest):
    base_version: PositiveInt


class ManualRevision(VersionRequest):
    # ProjectStore validates each complete list against the project's timeline.
    changes: dict[Literal["captions", "zooms"], list[dict]]


class TextRevision(VersionRequest):
    request: str


class RestoreRequest(VersionRequest):
    source_version: PositiveInt


class ApprovalRequest(VersionRequest):
    approved: bool
    comment: str


class RenderRequest(ProjectRequest):
    version: int
    quality: Literal["preview", "final"]


def _error(status, message, code="INVALID_INPUT", **kwargs):
    return JSONResponse(ProjectError(status, code, message).body, status_code=status, **kwargs)


def _read_range(path, start, length):
    with path.open("rb") as file:
        file.seek(start)
        while length:
            chunk = file.read(min(length, 256 * 1024))
            if not chunk:
                break
            length -= len(chunk)
            yield chunk


def _media(path, ranges, mime="video/mp4"):
    headers = {"X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes", "Cache-Control": "private, no-store"}
    if path.name == "final.mp4":
        headers["Content-Disposition"] = 'attachment; filename="gsd-final.mp4"'
    if not ranges:
        return FileResponse(path, media_type=mime, headers=headers)
    size = path.stat().st_size
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", ranges[0], re.IGNORECASE)
    if match and len(ranges) == 1:
        left, right = match.groups()
        start = int(left) if left else max(0, size - int(right or 0))
        end = min(int(right), size - 1) if left and right else size - 1
        if start <= end:
            length = end - start + 1
            headers.update({"Content-Range": f"bytes {start}-{end}/{size}", "Content-Length": str(length)})
            return StreamingResponse(_read_range(path, start, length), status_code=206,
                                     media_type=mime, headers=headers)
    headers["Content-Range"] = f"bytes */{size}"
    return _error(416, "Interval media invalid.", headers=headers)


def _local_only(app, *, desktop_streams):
    async def guard(scope, receive, send):
        if scope["type"] != "http":
            return await app(scope, receive, send)
        request = Request(scope)
        origin = request.headers.get("origin")
        if request.url.hostname not in LOCAL_HOSTS or (origin and origin not in ORIGINS):
            return await _error(403, "Accesul este permis doar aplicației locale.")(scope, receive, send)
        if request.method != "POST":
            return await app(scope, receive, send)

        upload = request.url.path == "/api/upload" or re.fullmatch(
            r"/api/projects/prj_[a-f0-9]{32}/assets", request.url.path)
        limit = MAX_UPLOAD + 65536 if upload else 65536
        length = request.headers.get("content-length", "")
        # Electron streams form uploads over the private socket without Content-Length.
        if desktop_streams and not length and request.headers.get("transfer-encoding") == "chunked":
            remaining = limit

            async def bounded_receive():
                nonlocal remaining
                message = await receive()
                remaining -= len(message.get("body", b""))
                if remaining < 0:
                    raise HTTPException(422)
                return message

            return await app(scope, bounded_receive, send)
        if not re.fullmatch("[0-9]{1,12}", length) or int(length) > limit:
            return await _error(422, "Verifică dimensiunea cererii. Limita pentru un MP4 este 256 MiB.")(
                scope, receive, send)
        return await app(scope, receive, send)

    return guard


def create_app(store=None, analyzer=analyze, *, desktop_streams=False):
    store = store or ProjectStore()
    jobs = RenderQueue(store)
    imports = BoundedSemaphore(1)

    @asynccontextmanager
    async def lifespan(app):
        jobs.recover()
        if desktop_streams:
            provider.resume()
        try:
            yield
        finally:
            if desktop_streams:
                provider.stop.set()
            jobs.worker.shutdown()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    app.add_middleware(_local_only, desktop_streams=desktop_streams)

    @app.exception_handler(ProjectError)
    async def project_error(request, exc):
        return JSONResponse(exc.body, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return _error(422, "Verifică datele trimise.")

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        if exc.status_code == 404:
            return _error(404, "Ruta nu este disponibilă.", "NOT_FOUND")
        return _error(422, "Cerere invalidă.")

    @app.exception_handler(OSError)
    @app.exception_handler(subprocess.SubprocessError)
    async def worker_error(request, exc):
        error = ProjectError(503, "PROVIDER_UNAVAILABLE", "Procesarea locală nu este disponibilă.",
                             retryable=True)
        return JSONResponse(error.body, status_code=error.status)

    @app.get("/api/styles")
    def list_styles():
        return styles()

    @app.post("/api/upload", status_code=201)
    def upload(file: UploadFile):
        check_mp4(file.file, file.size)
        if not imports.acquire(blocking=False):
            raise ProjectError(503, "PROVIDER_UNAVAILABLE", "Un clip este deja în analiză.", retryable=True)
        try:
            return store.import_file(file.file, analyze=analyzer)
        finally:
            imports.release()

    @app.post("/api/edit", status_code=201)
    def edit(body: EditRequest):
        return first_edit(store, **body.model_dump())

    @app.post("/api/chat")
    def chat(body: TextRevision):
        return revise_edit(store, **body.model_dump())

    @app.post("/api/edit/revise", status_code=201)
    def revise(body: ManualRevision | TextRevision):
        return revise_edit(store, **body.model_dump())

    @app.post("/api/edit/restore", status_code=201)
    def restore(body: RestoreRequest):
        return store.restore(**body.model_dump())

    @app.post("/api/approve")
    def approve(body: ApprovalRequest):
        return store.approve(**body.model_dump())

    @app.post("/api/projects", status_code=201)
    def create_project():
        return workspace.create_workspace(store)

    @app.get("/api/projects/{project_id}/workspace")
    def get_workspace(project_id: str):
        return workspace.get_brief(store, project_id)

    @app.post("/api/projects/{project_id}/assets", status_code=201)
    def add_asset(project_id: str, file: UploadFile, role: str = Form(), revision: int = Form()):
        if not imports.acquire(blocking=False):
            raise ProjectError(503, "PROVIDER_UNAVAILABLE", "Un material este deja în analiză.")
        try:
            return workspace.add_asset(store, project_id, revision, role, file.file, file.size, file.filename)
        finally:
            imports.release()

    @app.get("/api/projects/{project_id}/assets/{asset_id}")
    def get_asset(project_id: str, asset_id: str, request: Request):
        _, path = workspace.asset_path(store, project_id, asset_id)
        return _media(path, request.headers.getlist("range"), workspace.FORMATS[path.suffix][1])

    @app.post("/api/projects/{project_id}/brief", status_code=201)
    def send_brief(project_id: str, body: BriefRequest):
        return workspace.send_brief(store, project_id, **body.model_dump())

    @app.post("/api/projects/{project_id}/assets/{asset_id}/name")
    def name_image(project_id: str, asset_id: str, body: ImageName):
        return workspace.name_image(store, project_id, body.revision, asset_id, body.handle)

    if desktop_streams:
        from . import brief_tools
        from .higgsfield import Higgsfield
        from .project_library import ProjectLibrary

        provider = Higgsfield(store)
        library = ProjectLibrary(store, jobs)

        @app.get("/api/desktop/projects")
        def projects():
            return library.list()

        @app.post("/api/desktop/projects/{project_id}")
        def change_project(project_id: str, body: ProjectAction):
            library.change(project_id, **body.model_dump())
            return {"project_id": project_id, "action": body.action}

        @app.get("/api/higgsfield")
        def provider_status():
            return provider.status()

        @app.post("/api/higgsfield/{action}")
        def provider_action(action: Literal["connect", "login", "disconnect", "voices"]):
            return provider.voices() if action == "voices" else provider.connection(action)

        generation = "/api/projects/{project_id}/generations/{generation_id}/higgsfield"

        @app.post(generation + "/estimate")
        def estimate(project_id: str, generation_id: str, body: PriceRequest):
            return provider.estimate(project_id, generation_id, **body.model_dump())

        @app.post(generation + "/generate")
        def generate(project_id: str, generation_id: str, body: GenerateRequest):
            return provider.generate(project_id, generation_id, **body.model_dump())

        @app.post(generation + "/quote")
        def price(project_id: str, generation_id: str, body: PriceRequest):
            return provider.quote(project_id, generation_id, body.revision, body.voice_id)

        @app.post(generation + "/submit")
        def submit(project_id: str, generation_id: str, body: CreditApproval):
            return provider.submit(project_id, generation_id, body.revision, body.credits)

        @app.post(generation + "/check")
        def check(project_id: str, generation_id: str, body: WorkspaceWrite):
            return provider.check(project_id, generation_id, body.revision)

        # The renderer cannot reach these routes or supply a model response.
        @app.get("/internal/codex-tools")
        def codex_tools():
            return brief_tools.catalog()

        @app.post("/internal/projects/{project_id}/codex-tool")
        def codex_tool(project_id: str, body: brief_tools.Request):
            if body.call.tool == "quote_higgsfield" and body.permission == "quote":
                provider.verify()
            return brief_tools.run(store, project_id, body)

        @app.post("/internal/projects/{project_id}/codex-reply")
        def codex_reply(project_id: str, body: brief_tools.Reply):
            return brief_tools.commit(store, project_id, body)

        # Only the creator UI can start an authorized, zero-credit local study.
        @app.post("/api/projects/{project_id}/generations/{generation_id}/render")
        async def local_study(project_id: str, generation_id: str, body: WorkspaceWrite):
            return await studio.start(store, project_id, body.revision, generation_id, confirmed_credits=0)

    @app.post("/api/projects/{project_id}/stages/{stage_id}")
    def stage_action(project_id: str, stage_id: str, body: StageAction):
        return workspace.stage_action(store, project_id, stage_id=stage_id, **body.model_dump())

    @app.post("/api/projects/{project_id}/select")
    def select_asset(project_id: str, body: Selection):
        return workspace.select(store, project_id, **body.model_dump())

    @app.post("/api/projects/{project_id}/generations/{generation_id}")
    def generation_decision(project_id: str, generation_id: str, body: GenerationDecision):
        return studio.decide(store, project_id, generation_id=generation_id, **body.model_dump())

    @app.get("/api/projects/{project_id}")
    def project(project_id: str):
        return store.project(project_id)

    @app.get("/api/projects/{project_id}/edits/{version}")
    def get_edit(project_id: str, version: int):
        return store.edit(project_id, version)

    @app.post("/api/render", status_code=202)
    def render(body: RenderRequest):
        return jobs.submit(**body.model_dump())

    @app.get("/api/jobs/{job_id}")
    def job(job_id: str):
        return jobs.get(job_id)

    @app.get("/api/media/{media_id}")
    def media(media_id: str, request: Request):
        return _media(jobs.media(media_id), request.headers.getlist("range"))

    return app


app = create_app()
