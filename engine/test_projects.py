"""Persistence, approvals and independent writers against the v1 fixtures."""

import json
import multiprocessing
import shutil
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch

from .example import EXAMPLES, MEDIA, make_source
from .projects import ProjectError, ProjectStore
from .render import render


def fixture(name):
    return json.loads((EXAMPLES / f"{name}.json").read_text(encoding="utf-8"))


def competing_revision(root, project_id, changes, barrier):
    store = ProjectStore(root)
    base = store.project(project_id)["head_version"]
    barrier.wait(timeout=15)
    try:
        return store.revise(project_id, base, changes)
    except ProjectError as error:
        return error.status, error.body


def process_revision(queue, *args):
    queue.put(competing_revision(*args))


class ProjectTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        MEDIA.mkdir(parents=True, exist_ok=True)
        temp = TemporaryDirectory(dir=MEDIA)
        cls.addClassCleanup(temp.cleanup)
        cls.source = Path(temp.name) / "original take.mp4"
        make_source(cls.source)

    def setUp(self):
        temp = TemporaryDirectory(dir=MEDIA)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.store = ProjectStore(self.root / "projects")
        self.upload = self.store.create(self.source, fixture("upload")["transcript"])
        self.pid = self.upload["project_id"]
        self.asset = self.upload["asset_id"]
        self.draft = self.bound_edit("edit")
        for field in ("id", "project_id", "version"):
            del self.draft[field]

    def bound_edit(self, name):
        edit = fixture(name)
        edit["project_id"] = self.pid
        for segment in edit["segments"]:
            segment["src"] = self.asset
        return edit

    def first(self):
        return self.store.create_edit(self.pid, self.draft)

    def failure(self, status, code, operation, *args):
        with self.assertRaises(ProjectError) as caught:
            operation(*args)
        error = caught.exception
        self.assertEqual((error.status, error.body["error"]["code"]), (status, code))
        self.assertNotIn(str(self.root), json.dumps(error.body))
        self.assertEqual("current_version" in error.body["error"], code == "VERSION_CONFLICT")
        return error.body

    def test_upload_and_first_edit_are_isolated_and_created_once(self):
        expected = fixture("upload") | {"project_id": self.pid, "asset_id": self.asset}
        self.assertEqual(self.upload, expected)
        self.assertEqual(self.store.project(self.pid), {
            "project_id": self.pid, "head_version": None, "approved_version": None, "versions": [],
        })
        self.failure(404, "NOT_FOUND", self.store.approve, self.pid, 1, True)
        other = self.store.create(self.source)
        self.assertEqual(other["transcript"], [])
        self.assertNotEqual(other["asset_id"], self.asset)
        self.failure(422, "INVALID_INPUT", self.store.create_edit, other["project_id"], self.draft)
        self.failure(404, "NOT_FOUND", self.store.project, "../" + self.pid)
        edit = self.first()
        self.failure(409, "VERSION_CONFLICT", self.first)
        self.assertEqual(self.store.edit(self.pid, 1), self.bound_edit("edit") | {"id": edit["id"]})
        self.assertEqual(self.store.project(other["project_id"])["versions"], [])

    def test_restore_survives_reopen_and_renders_the_original(self):
        p = self.pid
        v1 = self.first()
        self.store.approve(p, 1, True, "Păstrează v1.")
        v2 = self.store.revise(p, 1, {"zooms": []})
        self.assertEqual(v2, self.bound_edit("edit-v2") | {"id": v2["id"]})
        self.assertEqual(self.store.project(p), fixture("project") | {"project_id": p})
        v3 = self.store.restore(p, 2, 1)
        self.assertEqual(len({v["id"] for v in (v1, v2, v3)}), 3)
        self.assertEqual(v3, v1 | {"version": 3, "id": v3["id"]})
        reopened = ProjectStore(self.store.root)
        self.assertEqual(reopened.upload(p), self.upload)
        self.assertEqual(reopened.project(p), {
            "project_id": p, "head_version": 3, "approved_version": 1, "versions": [1, 2, 3],
        })
        self.assertEqual([reopened.edit(p, i) for i in (1, 2, 3)], [v1, v2, v3])
        self.failure(409, "NOT_APPROVED", reopened.render_inputs, p, 3, "final")
        previews = []
        for version in (1, 3):
            edit, source, asset = reopened.render_inputs(p, version, "preview")
            output = self.root / f"v{version}.mp4"
            render(edit, source, output, asset)
            previews.append(output.read_bytes())
        self.assertEqual(*previews)

    def test_rejection_preserves_the_proposal_and_previous_approval(self):
        p = self.pid
        v1 = self.first()
        self.failure(409, "NOT_APPROVED", self.store.render_inputs, p, 1, "final")
        self.store.approve(p, 1, True)
        v2 = self.store.revise(p, 1, {"captions": []})
        self.assertEqual(v2, v1 | {"captions": [], "version": 2, "id": v2["id"]})
        result = self.store.approve(p, 2, False, "Refă subtitrarea.")
        self.assertEqual(result, fixture("project") | {"project_id": p})
        self.assertEqual(ProjectStore(self.store.root).decisions(p), [
            {"version": 1, "approved": True, "comment": ""},
            {"version": 2, "approved": False, "comment": "Refă subtitrarea."},
        ])
        self.assertEqual(self.store.edit(p, 2), v2)
        self.assertEqual(self.store.render_inputs(p, 1, "final")[0], v1)
        self.failure(409, "NOT_APPROVED", self.store.render_inputs, p, 2, "final")
        self.store.approve(p, 2, True)
        self.assertEqual(self.store.render_inputs(p, 2, "final")[0], v2)
        self.failure(409, "NOT_APPROVED", self.store.render_inputs, p, 1, "final")

    def test_manual_changes_replace_lists_without_mutating_previous_versions(self):
        v1 = self.first()
        changes = {"zooms": [], "captions": [
            {"start": 0, "end": 1.1, "text": "Ceasul tău", "emphasis": True},
        ]}
        v2 = self.store.revise(self.pid, 1, changes)
        expected = v1 | changes | {"version": 2, "id": v2["id"]}
        self.assertEqual(v2, expected)
        changes["captions"].clear()
        v2["segments"].clear()
        self.assertEqual(self.store.edit(self.pid, 1), v1)
        self.assertEqual(self.store.edit(self.pid, 2)["captions"][0]["text"], "Ceasul tău")
        self.assertEqual(self.store.edit(self.pid, 2)["segments"], v1["segments"])

    def test_stale_writes_match_the_contract_and_keep_history(self):
        self.first()
        self.store.revise(self.pid, 1, {"zooms": []})
        for operation, argument in ((self.store.revise, {"captions": []}),
                                    (self.store.approve, True), (self.store.restore, 1)):
            body = self.failure(409, "VERSION_CONFLICT", operation, self.pid, 1, argument)
            self.assertEqual(body, fixture("error"))
        self.assertEqual(self.store.decisions(self.pid), [])
        self.assertEqual(self.store.project(self.pid)["versions"], [1, 2])

    def test_invalid_inputs_never_publish_a_version(self):
        p = self.pid
        self.failure(422, "INVALID_INPUT", self.store.create_edit, p, self.draft | {"ai_label": False})
        v1 = self.first()
        late = {"start": 0, "end": 7, "text": "Late", "emphasis": False}
        for change in ({}, {"id": "injected"}, {"segments": []}, {"captions": None},
                       {"zooms": [{"at": 1, "duration": float("nan"), "scale": 1.2}]},
                       {"captions": [{"text": "Missing timing"}]}, {"ai_label": False},
                       {"zooms": [], "request": "test"}, {"captions": [late]}):
            with self.subTest(change=change):
                self.failure(422, "INVALID_INPUT", self.store.revise, p, 1, change)
        for invalid in (None, 0, True, 1.0, "1", -1):
            self.failure(422, "INVALID_INPUT", self.store.revise, p, invalid, {"zooms": []})
            self.failure(422, "INVALID_INPUT", self.store.edit, p, invalid)
        self.failure(422, "INVALID_INPUT", self.store.approve, p, 1, 1)
        self.failure(404, "NOT_FOUND", self.store.restore, p, 1, 9)
        self.assertEqual(self.store.edit(p, 1), v1)
        self.assertEqual(self.store.project(p)["versions"], [1])

    def test_failed_save_keeps_the_previous_snapshot(self):
        v1 = self.first()
        with patch.object(Path, "replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.store.revise(self.pid, 1, {"zooms": []})
        self.assertEqual(self.store.project(self.pid)["versions"], [1])
        self.assertEqual(self.store.edit(self.pid, 1), v1)
        self.assertEqual(self.store.revise(self.pid, 1, {"zooms": []})["version"], 2)

    def test_private_source_copy_and_failed_import(self):
        source = self.root / "private.mp4"
        source.write_bytes(b"broken video")
        self.failure(415, "UNSUPPORTED_MEDIA", self.store.create, source)
        self.failure(422, "INVALID_INPUT", self.store.create, self.source,
                     [{"start": 0, "end": 9, "text": "Late"}])
        self.assertEqual(list(self.store.root.iterdir()), [self.store.root / self.pid])
        shutil.copyfile(self.source, source)
        other = self.store.create(source)
        source.unlink()
        for segment in self.draft["segments"]:
            segment["src"] = other["asset_id"]
        p = other["project_id"]
        self.store.create_edit(p, self.draft)
        _, stored, asset = self.store.render_inputs(p, 1, "preview")
        self.assertEqual(asset, other["asset_id"])
        self.assertEqual(stored.read_bytes(), self.source.read_bytes())
        stored.unlink()
        self.failure(404, "NOT_FOUND", self.store.render_inputs, p, 1, "preview")

    def test_no_transcript_for_video_without_audio(self):
        silent = self.root / "silent.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", self.source,
                        "-c:v", "copy", "-an", silent], check=True)
        self.failure(422, "INVALID_INPUT", self.store.create, silent, self.upload["transcript"])
        self.assertEqual(self.store.create(silent)["transcript"], [])

    def test_horizontal_asset_is_kept_without_an_unrenderable_vertical_edit(self):
        landscape = self.root / "landscape.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i",
                        "color=s=320x180:d=8", "-c:v", "libx264", landscape], check=True)
        upload = self.store.create(landscape)
        p = upload["project_id"]
        for segment in self.draft["segments"]:
            segment["src"] = upload["asset_id"]
        self.failure(415, "UNSUPPORTED_MEDIA", self.store.create_edit, p, self.draft)
        self.assertEqual(self.store.project(p)["versions"], [])
        self.assertEqual(self.store.upload(p), upload)

    def check_competition(self, results):
        winners = [r for r in results if isinstance(r, dict)]
        conflicts = [r for r in results if isinstance(r, tuple)]
        self.assertEqual(winners, [self.store.edit(self.pid, 2)])
        self.assertEqual(conflicts, [(409, fixture("error"))])
        self.assertEqual(self.store.project(self.pid)["versions"], [1, 2])

    def test_concurrent_processes(self):
        self.first()
        ctx = multiprocessing.get_context("spawn")
        barrier = ctx.Barrier(2)
        queue = ctx.Queue()
        self.addCleanup(queue.close)
        writers = [ctx.Process(target=process_revision,
                               args=(queue, self.store.root, self.pid, changes, barrier))
                   for changes in ({"zooms": []}, {"captions": []})]
        for writer in writers:
            writer.start()
        try:
            results = [queue.get(timeout=20) for _ in writers]
        finally:
            for writer in writers:
                writer.join(timeout=3)
                if writer.is_alive():
                    writer.terminate()
                    writer.join()
        self.assertEqual([writer.exitcode for writer in writers], [0, 0])
        self.check_competition(results)

    def test_concurrent_threads(self):
        self.first()
        barrier = Barrier(2)
        with ThreadPoolExecutor(max_workers=2) as pool:
            writers = [pool.submit(competing_revision, self.store.root, self.pid, changes, barrier)
                       for changes in ({"zooms": []}, {"captions": []})]
        self.check_competition([writer.result() for writer in writers])
