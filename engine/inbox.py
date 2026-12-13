"""MCP imports are limited to permitted media deliberately placed in the local inbox."""

import hashlib
import os
import stat
from contextlib import contextmanager
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from uuid import uuid4

from .analysis import analyze
from .editing import first_edit
from .render import FORMATS
from .workspace import add_asset
from .projects import MAX_UPLOAD, ProjectError, ProjectStore, check_mp4

_imports = BoundedSemaphore(1)


@contextmanager
def _inbox(store):
    try:
        handle = os.open(store.root / "inbox", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        yield None
        return
    try:
        yield handle
    finally:
        os.close(handle)


def _identifier(info):
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_UPLOAD:
        return None
    # Bind the ID to this file, invalidating a selection after a replacement.
    stamp = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    return "input_" + hashlib.sha256(str(stamp).encode()).hexdigest()[:32]


def _entries(handle, kind="video"):
    if handle is None:
        return
    for name in os.listdir(handle):
        if name.startswith(".") or FORMATS.get(Path(name).suffix.lower(), (None,))[0] != kind:
            continue
        try:
            info = os.stat(name, dir_fd=handle, follow_symlinks=False)
        except OSError:
            continue
        identifier = _identifier(info)
        if identifier:
            yield name, {"input_id": identifier, "size_bytes": info.st_size}


def list_imports(store, kind="video"):
    with _inbox(store) as handle:
        return {"inputs": [item for _, item in _entries(handle, kind)]}


def generation_input(store, generation_id, kind):
    """Resolve only a single finished file named for the exact generation."""
    with _inbox(store) as handle:
        found = [item["input_id"] for name, item in _entries(handle, kind)
                 if Path(name).stem == generation_id]
    if len(found) != 1:
        raise ProjectError(409, "RESULT_UNAVAILABLE", "Verifică dacă există un singur rezultat pentru această cerere.")
    return found[0]


def stage_previs(store, movie):
    """Publish a finished study atomically on the same volume, without overwriting an input."""
    (store.root / "inbox").mkdir(mode=0o700, exist_ok=True)
    with _inbox(store) as handle:
        if handle is None:
            raise OSError("Invalid inbox")
        name = f"previs_{uuid4().hex}.mp4"
        os.link(movie, name, dst_dir_fd=handle)
        movie.unlink()
        return _identifier(os.stat(name, dir_fd=handle, follow_symlinks=False))


@contextmanager
def _chosen_input(store, input_id, kind="video"):
    """Pin one chosen, regular inbox file for the duration of a single write."""
    if not _imports.acquire(blocking=False):
        raise ProjectError(503, "PROVIDER_UNAVAILABLE", "Import MCP în curs.", retryable=True)
    missing = ProjectError(404, "NOT_FOUND", "Sursa nu mai este disponibilă în inbox.")
    try:
        with _inbox(store) as handle:
            name = next((name for name, item in _entries(handle, kind) if item["input_id"] == input_id), None)
            if name is None:
                raise missing
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            try:
                descriptor = os.open(name, flags, dir_fd=handle)
            except OSError:
                raise missing from None
        with os.fdopen(descriptor, "rb") as file:
            info = os.fstat(descriptor)
            if _identifier(info) != input_id:
                raise missing
            if kind == "video":
                check_mp4(file, info.st_size)

            def verify():
                if _identifier(os.fstat(descriptor)) != input_id:
                    raise missing

            yield file, info.st_size, verify, Path(name).suffix.lower()
    finally:
        _imports.release()


def attach_video(store, project_id, revision, input_id, role, ai_label=False):
    """Attach the chosen inbox video without exposing its file name or selecting it."""
    with _chosen_input(store, input_id) as (file, size, verify, _):
        return add_asset(store, project_id, revision, role, file, size, "Clip MCP.mp4", verify=verify, ai_label=ai_label)


def import_media(store, input_id):
    """Make Original and publish it together with its source. No automatic ASR."""
    with _chosen_input(store, input_id) as (file, _, verify, _), TemporaryDirectory(dir=store.root) as tmp:
        staging = ProjectStore(tmp)
        upload = staging.import_file(file, analyze=partial(analyze, recognize=None))
        verify()
        pid = upload["project_id"]
        edit = first_edit(staging, pid, upload["asset_id"], "original")
        status = staging.transcript_status(pid)
        (staging.root / pid).rename(store.root / pid)
        return {"project_id": pid, "edit": edit, "source_transcript_status": status}


def attach_result(store, project_id, revision, input_id, kind, role, bind):
    with _chosen_input(store, input_id, kind) as (file, size, verify, suffix):
        return add_asset(store, project_id, revision, role, file, size, "Studio" + suffix,
                         verify=verify, ai_label=True, bind=bind)
