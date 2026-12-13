"""Desktop library tests use a private profile and a simulated Trash."""

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from .api import create_app
from .projects import ProjectStore


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.store = ProjectStore(self.home / "projects")
        self.api = self.enterContext(TestClient(create_app(self.store, desktop_streams=True),
                                               base_url="http://localhost"))
        self.pid = self.api.post("/api/projects").json()["project_id"]
        self.directory = self.store.root / self.pid
        self.route = "/api/desktop/projects"
        self.trash = self.enterContext(patch("engine.project_library._trash",
                                             side_effect=lambda path: path.rename(self.home / "Trash")))

    def rows(self):
        return self.api.get(self.route).json()

    def change(self, action, row=None, **extra):
        row = row or next(p for p in self.rows() if p["project_id"] == self.pid)
        return self.api.post(self.route + "/" + self.pid, json={
            "action": action, "revision": row["revision"], "stamp": row["stamp"], **extra})

    def test_only_desktop_lists_healthy_local_snapshots(self):
        with TestClient(create_app(self.store), base_url="http://localhost") as web:
            self.assertEqual(web.get(self.route).status_code, 404)
            self.assertEqual(web.post(self.route + "/" + self.pid, json={}).status_code, 404)
        (self.store.root / ("prj_" + "a" * 32)).symlink_to(self.directory)
        bad = self.store.root / ("prj_" + "b" * 32)
        bad.mkdir()
        (bad / "project.json").write_text("[]")
        self.assertEqual([p["project_id"] for p in self.rows()], [self.pid])
        with self.store.locked(self.pid) as state:
            del state["workspace"]
            state["upload"]["asset_id"] = "asset_1"
            state["upload"]["transcript"] = ["private"]
        self.assertTrue(self.rows()[0]["has_source"])
        self.assertNotIn("private", str(self.rows()))

    def test_titles_pins_archives_and_stale_dialogs(self):
        self.api.post("/api/projects/" + self.pid + "/brief",
                      json={"revision": 0, "room": "studio", "text": "Primul clip"})
        first = self.rows()[0]
        self.assertEqual(first["title"], "Primul clip")
        self.assertEqual(self.change("rename", title="   ").status_code, 422)
        self.assertEqual(self.change("rename", title="  Al doilea  ").status_code, 200)
        self.assertEqual(self.change("trash", first).status_code, 409)
        self.assertEqual(self.rows()[0]["title"], "Al doilea")
        self.change("pin")
        self.api.post("/api/projects")
        self.assertTrue(self.rows()[0]["pinned"])
        self.change("archive")
        self.assertTrue(self.rows()[0]["archived"])
        self.change("restore")
        self.assertFalse(self.rows()[0]["archived"])
        self.change("unpin")
        self.assertFalse(self.rows()[0]["pinned"])
        self.assertEqual(self.rows()[0]["revision"], 1)
        self.trash.assert_not_called()

    def test_contract_example_and_snapshot_guard_across_edit_only_changes(self):
        fixture = Path(__file__).resolve().parents[1] / "contract/examples/desktop-projects.json"
        example = json.loads(fixture.read_text())
        first = self.rows()[0]
        self.assertEqual(set(first), set(example["list"][0]))
        body = example["request"] | {"revision": first["revision"], "stamp": first["stamp"]}
        result = self.api.post(self.route + "/" + self.pid, json=body)
        self.assertEqual(result.json(), example["response"] | {"project_id": self.pid})
        before = self.rows()[0]
        self.assertEqual(before["title"], body["title"])
        with self.store.locked(self.pid) as state:
            state["decisions"].append({"version": 1})
        self.assertEqual(self.rows()[0]["revision"], before["revision"])
        self.assertEqual(self.change("trash", before).status_code, 409)
        self.trash.assert_not_called()

    def test_busy_work_prevents_deletion(self):
        with self.store.locked(self.pid) as state:
            state["workspace"]["generations"] = [{"status": "running"}]
        self.assertEqual(self.change("trash").status_code, 409)
        with self.store.locked(self.pid) as state:
            state["workspace"]["generations"] = []
        self.job("queued")
        self.assertEqual(self.change("trash").status_code, 409)
        self.trash.assert_not_called()

    def job(self, status):
        path = self.store.root / "jobs" / ("job_" + "b" * 32)
        path.mkdir(parents=True)
        (path / "job.json").write_text(json.dumps({"id": path.name, "project_id": self.pid, "status": status}))
        return path

    def test_one_recoverable_bundle_only_for_selected_project(self):
        jobs = self.job("succeeded")
        other = self.api.post("/api/projects").json()["project_id"]
        links = self.home / "brief-codex"
        links.mkdir()
        pointer = links / ("a" * 64 + "-" + self.pid + ".json")
        pointer.touch()
        settings = links / "settings.json"
        settings.touch()
        self.assertEqual(self.change("trash").status_code, 200)
        self.trash.assert_called_once()
        self.assertEqual([p["project_id"] for p in self.rows()], [other])
        for path in (self.directory, pointer, jobs):
            self.assertFalse(path.exists())
            self.assertTrue((self.home / "Trash" / path.relative_to(self.home)).exists())
        self.assertTrue(settings.exists())

    def test_failed_trash_rolls_back(self):
        job = self.job("failed")
        self.trash.side_effect = OSError()
        before = self.rows()
        self.assertEqual(self.change("trash").status_code, 500)
        self.assertEqual(self.rows(), before)
        self.assertTrue(job.exists())
        self.assertTrue(self.directory.exists())
