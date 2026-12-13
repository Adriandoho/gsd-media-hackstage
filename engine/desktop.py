"""Private Mac worker. Electron owns the lifetime of the stdin pipe."""

import asyncio
import os
import shutil
import sys
from pathlib import Path

import uvicorn

from .api import create_app
from .projects import ProjectStore


class DesktopWorker(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        if self.started:
            print("ready", flush=True)


async def serve(socket_path, projects):
    if not all(shutil.which(exe) for exe in ("ffmpeg", "ffprobe")):
        sys.exit("Missing FFmpeg or ffprobe")
    projects.mkdir(mode=0o700, parents=True, exist_ok=True)
    if "GSD_HIGGSFIELD_BIN" not in os.environ:
        os.environ["GSD_HIGGSFIELD_BIN"] = shutil.which("higgsfield") or ""
    worker = DesktopWorker(uvicorn.Config(
        create_app(ProjectStore(projects), desktop_streams=True), uds=socket_path, access_log=False,
        proxy_headers=False, log_level="error", lifespan="on",
    ))
    loop = asyncio.get_running_loop()
    pipe = sys.stdin.fileno()

    def parent_closed():
        if not os.read(pipe, 1):
            loop.remove_reader(pipe)
            worker.should_exit = True

    loop.add_reader(pipe, parent_closed)
    try:
        await worker.serve()
    finally:
        loop.remove_reader(pipe)


if __name__ == "__main__":
    asyncio.run(serve(sys.argv[1], Path(sys.argv[2])))
