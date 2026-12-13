"""A single local render worker with durable, version-bound job records."""

import json
import re
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from uuid import uuid4

from .projects import ProjectError
from .render import render
from .workspace import layer_files


def _missing():
    return ProjectError(404, "NOT_FOUND", "Randarea sau fișierul lipsește.")


def _save(directory, job):
    temp = directory / "job.tmp"
    temp.write_text(json.dumps(job, ensure_ascii=False), encoding="utf-8")
    temp.replace(directory / "job.json")


def _failed(job):
    return job | {"status": "failed", "error": {
        "code": "RENDER_FAILED", "message": "Randarea s-a oprit. Încearcă din nou.", "retryable": True,
    }}


class RenderQueue:
    def __init__(self, store):
        self.store = store
        self.root = store.root / "jobs"
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="render")
        self.slots = BoundedSemaphore(8)

    def recover(self):
        # One server process per project root. Never resubmit interrupted work.
        for path in self.root.glob("job_*/job.json"):
            job = json.loads(path.read_text(encoding="utf-8"))
            if job["status"] in ("running", "queued"):
                _save(path.parent, _failed(job))

    def submit(self, project_id, version, quality):
        # A project cannot leave the library between validation and job publication.
        with self.store.locked(project_id, save=False):
            return self._submit(project_id, version, quality)

    def _submit(self, project_id, version, quality):
        inputs = self.store.render_inputs(project_id, version, quality)
        assets = layer_files(self.store, inputs[0])
        if not self.slots.acquire(blocking=False):
            raise ProjectError(503, "PROVIDER_UNAVAILABLE", "Coada de randare este plină.", retryable=True)
        try:
            job = {"id": f"job_{uuid4().hex}", "project_id": project_id, "version": version,
                   "quality": quality, "status": "queued", "progress": 0, "result_url": None, "error": None}
            directory = self.root / job["id"]
            directory.mkdir(parents=True, mode=0o700)
            _save(directory, job)
            self.worker.submit(self._run, directory, job, inputs, assets)
            return job
        except Exception:
            self.slots.release()
            raise

    def _run(self, directory, job, inputs, assets):
        running = job | {"status": "running", "progress": 1}
        try:
            _save(directory, running)
            edit, source, asset_id = inputs
            quality = job["quality"]
            render(edit, source, directory / f"{quality}.mp4", asset_id, quality=quality, assets=assets)
            media_id = job["id"].replace("job_", f"{quality}_", 1)
            _save(directory, job | {"status": "succeeded", "progress": 100,
                                    "result_url": f"/api/media/{media_id}"})
        except Exception:
            _save(directory, _failed(running))
        finally:
            self.slots.release()

    def get(self, job_id):
        if not re.fullmatch(r"job_[0-9a-f]{32}", job_id):
            raise _missing()
        directory = self.root / job_id
        if directory.is_symlink():
            raise _missing()
        try:
            return json.loads((directory / "job.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise _missing() from None

    def media(self, media_id):
        if media_id.startswith("asset_"):
            return self.store.asset(media_id)
        match = re.fullmatch(r"(preview|final)_([0-9a-f]{32})", media_id)
        if not match:
            raise _missing()
        quality, identifier = match.groups()
        job_id = "job_" + identifier
        job = self.get(job_id)
        path = self.root / job_id / f"{quality}.mp4"
        if (job["status"] != "succeeded" or job["quality"] != quality
                or not path.is_file() or path.is_symlink()):
            raise _missing()
        return path
