"""Private Mac project index. Project metadata never enters a Brief or a prompt."""

import re
import subprocess
from pathlib import Path
from tempfile import mkdtemp
from threading import Lock

from .projects import ProjectError, _read, _require
from .workspace import _workspace


def _busy():
    return ProjectError(409, "PROJECT_BUSY", "Așteaptă finalizarea lucrării înainte să ștergi proiectul.")


def _stamp(directory):
    snapshot = directory / "project.json"
    if snapshot.is_symlink() or not snapshot.is_file():
        raise ProjectError(404, "NOT_FOUND", "Proiect indisponibil.")
    return str(snapshot.stat().st_mtime_ns)


def _summary(pid, state, stamp):
    ws = _workspace(state)
    _require(state["upload"]["project_id"] == ws["project_id"] == pid)
    metadata = state.get("library", {})
    idea = next((m["text"] for m in ws["messages"] if m["role"] == "user"), "")
    source = next((a["name"] for a in ws["assets"] if a["id"] == ws["primary_asset_id"]), "")
    fallback = ws["assets"][0]["name"] if ws["assets"] else "Proiect nou"
    title = metadata.get("title") or idea or source or fallback
    return {"project_id": pid, "title": " ".join(title.split())[:100], "stamp": stamp,
            "updated_ms": int(stamp) // 1_000_000, "revision": ws["revision"],
            "pinned": bool(metadata.get("pinned")), "archived": bool(metadata.get("archived")),
            "has_source": bool(ws["primary_asset_id"]),
            "generating": any(g["status"] in ("pricing", "claimed", "running")
                              for g in ws.get("generations", []))}


def _trash(bundle):
    subprocess.run(["/usr/bin/trash", str(bundle)], check=True, capture_output=True)


class ProjectLibrary:
    def __init__(self, store, jobs):
        self.store = store
        self.jobs = jobs
        self._index = {}
        self._lock = Lock()

    def list(self):
        # Polling the sidebar should only parse changed snapshots, never media.
        with self._lock:
            rows = {}
            for path in self.store.root.glob("prj_*"):
                try:
                    directory = self.store._directory(path.name)
                    stamp = _stamp(directory)
                    row = self._index.get(path.name)
                    if not row or row["stamp"] != stamp:
                        row = _summary(path.name, _read(directory), stamp)
                    rows[path.name] = row
                except (OSError, ProjectError, ValueError, TypeError, KeyError, AttributeError, IndexError):
                    continue
            self._index = rows
            return sorted(rows.values(), key=lambda r: (r["pinned"], int(r["stamp"])), reverse=True)

    def change(self, pid, revision, stamp, action, title=None):
        directory = self.store._directory(pid)
        _stamp(directory)
        with self.store.locked(pid, save=action != "trash") as state:
            row = _summary(pid, state, _stamp(directory))
            if row["revision"] != revision or row["stamp"] != stamp:
                raise ProjectError(409, "WORKSPACE_CONFLICT", "Proiectul s-a schimbat. Verifică lista actualizată.")
            _require((action == "rename") == (title is not None))
            if action == "trash":
                if row["generating"]:
                    raise _busy()
                self._move_to_trash(directory)
                return
            metadata = state.setdefault("library", {})
            if action == "rename":
                name = " ".join(title.split())
                _require(0 < len(name) <= 100)
                metadata["title"] = name
            elif action in ("pin", "unpin"):
                metadata["pinned"] = action == "pin"
            else:
                _require(action in ("archive", "restore"))
                metadata["archived"] = action == "archive"

    def _move_to_trash(self, directory):
        pid = directory.name
        root = self.store.root
        paths = [directory]
        if not self.jobs.root.is_symlink():
            for path in self.jobs.root.glob("job_*"):
                if not re.fullmatch(r"job_[0-9a-f]{32}", path.name) or path.is_symlink():
                    continue
                record = path / "job.json"
                if not record.is_file() or record.is_symlink():
                    continue
                job = self.jobs.get(path.name)
                if job["project_id"] == pid and job["id"] == path.name:
                    if job["status"] in ("queued", "running"):
                        raise _busy()
                    paths.append(path)
        pointers = root.parent / "brief-codex"
        if root.name == "projects" and not pointers.is_symlink():
            paths.extend(p for p in pointers.glob(f"*-{pid}.json")
                         if re.fullmatch(r"[a-f0-9]{64}-" + pid + r"\.json", p.name)
                         and p.is_file() and not p.is_symlink())

        # One reversible operation. Keep the profile-relative layout for recovery.
        bundle = Path(mkdtemp(prefix="GSD Media - ", dir=root))
        moved = []
        try:
            for path in paths:
                target = bundle / path.relative_to(root.parent)
                target.parent.mkdir(parents=True, exist_ok=True)
                path.rename(target)
                moved.append((path, target))
            _trash(bundle)
        except (OSError, subprocess.SubprocessError) as error:
            if bundle.exists():
                for path, target in reversed(moved):
                    target.rename(path)
                for folder in (bundle / "projects/jobs", bundle / "projects", bundle / "brief-codex", bundle):
                    if folder.exists():
                        folder.rmdir()
            raise ProjectError(500, "TRASH_FAILED", "Nu am putut muta proiectul în Coș. Verifică lista.") from error
