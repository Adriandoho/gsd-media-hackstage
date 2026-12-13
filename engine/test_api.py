"""Exercise the real upload, analysis, worker and byte-range path without model weights."""

import json
import subprocess
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np
from fastapi.testclient import TestClient

from .analysis import align_word, analyze, audio_samples
from .api import create_app
from .example import EXAMPLES, make_source
from .projects import ProjectError, ProjectStore
from .render import probe
from .test_render import bright_pixels, ffmpeg, frame_hashes
from .transcribe import timed_words

BASE = "http://127.0.0.1:8000"


def fixture(name):
    return json.loads((EXAMPLES / (name + ".json")).read_text(encoding="utf-8"))


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.source = Path(temp.name) / "source.mp4"
        make_source(cls.source)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = ProjectStore(Path(temp.name) / "projects")
        self.recognize = Mock(return_value=fixture("upload")["transcript"])
        self.client = self.connect()

    def connect(self):
        def analyzer(*args):
            return analyze(*args, recognize=self.recognize)

        return self.enterContext(TestClient(create_app(self.store, analyzer), base_url=BASE))

    def error(self, response, status, code):
        self.assertEqual(response.status_code, status, response.text[:200])
        body = response.json()
        self.assertEqual(set(body), {"error"})
        self.assertEqual(body["error"]["code"], code)
        self.assertEqual("current_version" in body["error"], code == "VERSION_CONFLICT")
        self.assertNotIn(str(self.store.root), response.text)
        self.assertNotIn("private-name", response.text)

    def upload(self, path=None):
        data = (path or self.source).read_bytes()
        result = self.client.post("/api/upload", files={"file": ("private-name.mp4", data)})
        self.assertEqual(result.status_code, 201, result.text)
        self.assertNotIn("private-name", result.text)
        self.assertEqual(set(result.json()), set(fixture("upload")))
        return result.json()

    def edit(self, upload, **changes):
        body = {k: upload[k] for k in ("project_id", "asset_id")}
        return self.client.post("/api/edit", json=body | {"style_id": "ugc-produs-rapid"} | changes)

    def render(self, upload, quality="preview", version=1):
        return self.client.post("/api/render", json={
            "project_id": upload["project_id"], "version": version, "quality": quality})

    def finish(self, upload, expected="succeeded", version=1, quality="preview"):
        response = self.render(upload, quality, version)
        self.assertEqual(response.status_code, 202)
        first = response.json()
        self.assertEqual(first["quality"], quality)
        self.assertEqual((first["project_id"], first["version"]), (upload["project_id"], version))
        self.assertEqual(set(first), set(fixture("jobs")["preview_v1"][0]))
        self.assertEqual((first["status"], first["result_url"]), ("queued", None))
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            response = self.client.get("/api/jobs/" + first["id"])
            self.assertEqual(response.status_code, 200)
            job = response.json()
            for field in ("id", "project_id", "version", "quality"):
                self.assertEqual(job[field], first[field])
            if job["status"] in ("failed", "succeeded"):
                self.assertEqual(job["status"], expected)
                return job
            time.sleep(0.05)
        self.fail("Worker did not finish")

    def test_upload_and_private_frames_on_source_clock(self):
        upload = self.upload()
        self.assertEqual(upload["transcript"], fixture("upload")["transcript"])
        samples, duration = self.recognize.call_args.args
        self.assertEqual((len(samples), duration), (128000, 8))
        self.assertTrue(np.isfinite(samples).all())
        directory = self.store.root / upload["project_id"] / "analysis"
        index = json.loads((directory / "index.json").read_text())
        self.assertEqual((index["fps"], index["has_audio"], len(index["rms"])), (60, True, 400))
        windows = index["windows"]
        self.assertEqual(index["rms_step_s"], 0.02)
        self.assertEqual((windows[0]["frame"], windows[-1]["frame"], windows[-1]["end"]), (0, 479, 8))
        for window in windows:
            self.assertEqual(window["frame"] / 60, window["start"])
            self.assertTrue((directory / window["image"]).read_bytes().startswith(b"\xff\xd8"))
            start, end = window["rms_range"]
            self.assertTrue(index["rms"][start:end])
            overlapping = [i for i in range(len(index["rms"]))
                           if i / 50 < window["end"] and (i + 1) / 50 > window["start"]]
            self.assertEqual(list(range(start, end)), overlapping)
        self.assertEqual(windows[-1]["rms_range"], [399, 400])
        self.assertEqual([w["word_indices"] for w in windows if w["start"] in (0.2, 0.4, 3, 4)],
                         [[], [0], [3], [3]])
        self.error(self.client.get("/api/media/index.json"), 404, "NOT_FOUND")
        source = self.client.get("/api/media/" + upload["asset_id"])
        self.assertEqual(source.content, self.source.read_bytes())

    def test_bad_neighbour_does_not_hide_source(self):
        upload = self.upload()
        directory = self.store.root / upload["project_id"]
        bad = []
        for name, body in [("prj_001", "{}"), ("prj_" + "b" * 32, "{"),
                           ("prj_" + "c" * 32, '{"upload": null}')]:
            path = self.store.root / name
            path.mkdir()
            (path / "project.json").write_text(body)
            bad.append(path)
        # Exercise the bad entries first regardless of filesystem enumeration order.
        with patch.object(Path, "glob", return_value=[*bad, directory]):
            self.assertEqual(self.client.get("/api/media/" + upload["asset_id"]).content,
                             self.source.read_bytes())
            self.error(self.client.get("/api/media/asset_" + "a" * 32), 404, "NOT_FOUND")

    def test_late_video_keeps_last_flash_and_tone(self):
        path = self.store.root.parent / "offset.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-itsoffset", "0.5", "-f", "lavfi", "-i",
            "color=black:s=180x320:r=30:d=2.5,drawbox=c=white:t=fill:enable='between(t,2.1,2.3)'",
            "-f", "lavfi", "-i",
            "sine=frequency=1000:duration=3:sample_rate=48000,volume='between(t,2.6,2.8)':eval=frame",
            "-c:v", "libx264", "-c:a", "aac", "-fps_mode:v", "passthrough", path,
        ], check=True)
        self.recognize.return_value = []
        upload = self.upload(path)
        self.assertEqual(upload["duration_s"], 3)
        directory = self.store.root / upload["project_id"] / "analysis"
        index = json.loads((directory / "index.json").read_text())
        self.assertEqual(index["windows"][-1]["frame"], 179)
        self.assertGreater(index["rms"][135], 0.05)
        flash = next(w for w in index["windows"] if w["frame"] == 156)
        self.assertEqual(bright_pixels(directory / flash["image"], 20, 20, 50, 50), [400])
        self.assertEqual(self.edit(upload).json()["segments"][0]["out"], 3)
        job = self.finish(upload)
        preview = self.store.root / "jobs" / job["id"] / "preview.mp4"
        pixels = bright_pixels(preview, 20, 20, 200, 200)
        self.assertEqual((len(pixels), pixels[150], pixels[162], pixels[179]), (180, 0, 400, 0))
        samples = audio_samples(preview, 3)
        self.assertGreater(np.max(np.abs(samples[42400:44000])), 0.05)
        self.assertLess(np.max(np.abs(samples[:40000])), 0.001)

    def test_subframe_words_survive_in_order(self):
        words = [{"start": a, "end": b, "text": text} for a, b, text in
                 [(0.1, 0.504, "Ăsta"), (0.504, 0.505, "e"), (0.505, 1, "ceasul"),
                  (7.998, 8, "meu.")]]
        self.recognize.return_value = words
        upload = self.upload()
        captions = self.edit(upload).json()["captions"]
        self.assertEqual([c["text"] for c in captions], ["Ăsta", "e ceasul", "meu."])
        self.assertEqual(self.store.upload(upload["project_id"])["transcript"], words)
        self.assertEqual(captions[-1]["end"], 8)
        self.assertTrue(all(a["end"] <= b["start"] for a, b in zip(captions, captions[1:])))

    def test_styles_project_and_first_edit(self):
        styles = self.client.get("/api/styles").json()
        self.assertEqual([s["id"] for s in styles], ["original", "ugc-produs-rapid"])
        self.assertEqual([s["aspect"] for s in styles], ["Original", "9:16"])
        for style in styles:
            self.assertEqual(set(style), set(fixture("style")))
        upload = self.upload()
        project = "/api/projects/" + upload["project_id"]
        self.assertEqual(self.client.get(project).json(), {"project_id": upload["project_id"],
                         "head_version": None, "approved_version": None, "versions": []})
        for change in ({"asset_id": "other"}, {"style_id": "other"}, {"segments": []}):
            self.error(self.edit(upload, **change), 422, "INVALID_INPUT")
        result = self.edit(upload)
        self.assertEqual(result.status_code, 201)
        first = result.json()
        self.assertEqual(set(first), set(fixture("edit")))
        self.assertEqual(first["segments"], [{"src": upload["asset_id"], "in": 0, "out": 8}])
        self.assertEqual(first["zooms"], fixture("edit")["zooms"])
        self.assertEqual([c["text"] for c in first["captions"]], ["Ăsta", "e", "ceasul", "meu."])
        self.assertIs(first["ai_label"], True)
        self.error(self.edit(upload), 409, "VERSION_CONFLICT")
        self.assertEqual(self.client.get(project + "/edits/1").json(), first)
        self.assertEqual(self.client.get(project).json()["versions"], [1])
        self.error(self.render(upload, "final"), 409, "NOT_APPROVED")

    def test_export_uses_approved_cut_even_with_a_newer_draft(self):
        upload = self.upload()
        pid = upload["project_id"]
        self.edit(upload, style_id="original")
        self.store.preview_cut(pid, 1, [{"start": 2, "end": 2.5}, {"start": 5, "end": 6}])
        self.approve(upload, 2)
        self.change("edit/restore", upload, 2, source_version=1).raise_for_status()
        self.error(self.render(upload, "final", 3), 409, "NOT_APPROVED")
        job = self.finish(upload, version=2, quality="final")
        path = self.store.root / "jobs" / job["id"] / "final.mp4"
        video, audio = probe(path)
        self.assertEqual((video["width"], video["height"], video["nb_frames"]), (1080, 1920, "90"))
        self.assertEqual((video["codec_name"], video["avg_frame_rate"], audio["codec_name"]),
                         ("h264", "60/1", "aac"))
        self.assertEqual(float(audio["duration"]), 1.5)
        url = job["result_url"]
        self.assertTrue(url.startswith("/api/media/final_"))
        full = self.client.get(url)
        self.assertEqual(full.content, path.read_bytes())
        self.assertEqual(full.headers["content-disposition"], 'attachment; filename="gsd-final.mp4"')
        self.assertEqual(full.headers["cache-control"], "private, no-store")
        part = self.client.get(url, headers={"Range": "bytes=0-31"})
        self.assertEqual((part.status_code, part.content), (206, full.content[:32]))
        self.assertEqual(part.headers["content-range"], f"bytes 0-31/{len(full.content)}")
        self.error(self.client.get(url, headers={"Range": "bytes=-0"}), 416, "INVALID_INPUT")
        path.with_name("preview.mp4").write_bytes(b"wrong job")
        self.error(self.client.get(url.replace("final_", "preview_")), 404, "NOT_FOUND")
        self.approve(upload, 3)
        self.error(self.render(upload, "final", 2), 409, "NOT_APPROVED")
        with patch("engine.jobs.render", side_effect=OSError("private-name")):
            failed = self.finish(upload, "failed", version=3, quality="final")
        self.assertIsNone(failed["result_url"])
        self.assertEqual(failed["error"]["code"], "RENDER_FAILED")
        self.error(self.client.get("/api/media/" + failed["id"].replace("job_", "final_")), 404, "NOT_FOUND")
        self.assertEqual(self.connect().get(url).content, full.content)

    def change(self, route, upload, base, **fields):
        return self.client.post("/api/" + route, json={
            "project_id": upload["project_id"], "base_version": base, **fields})

    def approve(self, upload, base, approved=True, comment=""):
        response = self.change("approve", upload, base, approved=approved, comment=comment)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_optional_caption_position_is_strict_and_survives_history(self):
        upload = self.upload()
        pid = upload["project_id"]
        first = self.edit(upload, style_id="original").json()
        old = fixture("edit-v2")["captions"]
        request = fixture("revise-position") | {"project_id": pid}
        moved = request["changes"]["captions"]
        self.assertEqual(moved, [old[0] | {"position": "top"}, *old[1:]])
        self.change("edit/revise", upload, 1, changes={"captions": old})
        for field in ({"position": None}, {"position": []}, {"position": "left"}, {"x": 1},
                      {"position": "top", "y": 2}):
            with self.subTest(field=field):
                result = self.change("edit/revise", upload, 2, changes={"captions": [old[0] | field]})
                self.error(result, 422, "INVALID_INPUT")
        result = self.client.post("/api/edit/revise", json=request)
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json()["captions"], moved)
        self.assertEqual(self.store.edit(pid, 2)["captions"], old)
        self.assertEqual(self.store.edit(pid, 1), first)
        self.error(self.client.post("/api/edit/revise", json=request), 409, "VERSION_CONFLICT")
        self.change("edit/restore", upload, 3, source_version=2)
        restored = self.change("edit/restore", upload, 4, source_version=3)
        self.assertEqual(restored.json()["captions"], moved)
        self.assertIsNone(self.store.project(pid)["approved_version"])

    def test_correct_caption_decline_and_restore_keep_approved_preview(self):
        upload = self.upload()
        pid = upload["project_id"]
        path = "/api/projects/" + pid
        v1 = self.edit(upload).json()
        self.assertEqual(self.approve(upload, 1)["approved_version"], 1)
        captions = [v1["captions"][0] | {"text": "Acesta"}, *v1["captions"][1:]]
        response = self.change("edit/revise", upload, 1, changes={"captions": captions})
        self.assertEqual(response.status_code, 201)
        v2 = response.json()
        self.assertEqual(v2, v1 | {"id": v2["id"], "version": 2, "captions": captions})
        self.assertEqual(self.approve(upload, 2, False, "Păstrează v1."),
                         fixture("project") | {"project_id": pid})
        self.assertEqual(self.store.decisions(pid)[-1],
                         {"version": 2, "approved": False, "comment": "Păstrează v1."})
        response = self.change("edit/restore", upload, 2, source_version=1)
        self.assertEqual(response.status_code, 201)
        v3 = response.json()
        self.assertEqual(v3, v1 | {"id": v3["id"], "version": 3})
        self.assertEqual(len({v1["id"], v2["id"], v3["id"]}), 3)
        reopened = self.connect()
        self.assertEqual(reopened.get(path).json(), {"project_id": pid, "versions": [1, 2, 3],
                                                     "head_version": 3, "approved_version": 1})
        for edit in (v1, v2, v3):
            self.assertEqual(reopened.get(f"{path}/edits/{edit['version']}").json(), edit)
        self.assertEqual(self.store.upload(pid), upload)
        self.error(self.render(upload, "final", 3), 409, "NOT_APPROVED")
        self.assertEqual(self.approve(upload, 3)["approved_version"], 3)
        self.error(self.render(upload, "final", 1), 409, "NOT_APPROVED")

    def test_remove_zoom_preserves_audio_and_previous_previews(self):
        upload = self.upload()
        v1 = self.edit(upload).json()
        first = self.finish(upload)
        v2 = self.change("edit/revise", upload, 1, changes={"zooms": []}).json()
        self.assertEqual(v2, v1 | {"id": v2["id"], "version": 2, "zooms": []})
        second = self.finish(upload, version=2)
        self.assertNotEqual(first["result_url"], second["result_url"])
        files = [self.store.root / "jobs" / job["id"] / "preview.mp4" for job in (first, second)]
        for job, file in zip((first, second), files):
            self.assertEqual(self.client.get(job["result_url"]).content, file.read_bytes())
        audio = ("-vn", "-c:a", "copy", "-f", "adts", "-")
        self.assertEqual(ffmpeg(files[0], *audio), ffmpeg(files[1], *audio))
        hashes = [frame_hashes(file) for file in files]
        self.assertEqual([i for i, (a, b) in enumerate(zip(*hashes, strict=True)) if a != b],
                         list(range(72, 90)))
        v3 = self.change("edit/revise", upload, 2, changes={"captions": [], "zooms": v1["zooms"]}).json()
        self.assertEqual(v3, v1 | {"id": v3["id"], "version": 3, "captions": []})

    def test_text_requests_are_explicitly_unavailable_and_do_not_mutate(self):
        upload = self.upload()
        self.edit(upload)
        pid = upload["project_id"]
        before = (self.store.root / pid / "project.json").read_bytes()
        for route in ("edit/revise", "chat"):
            response = self.change(route, upload, 1, request=fixture("revise")["request"])
            self.error(response, 503, "PROVIDER_UNAVAILABLE")
            self.assertFalse(response.json()["error"]["retryable"])
            self.error(self.change(route, upload, 1, request="  "), 422, "INVALID_INPUT")
        self.error(self.change("chat", upload, 1, changes={"zooms": []}), 422, "INVALID_INPUT")
        self.assertEqual((self.store.root / pid / "project.json").read_bytes(), before)

    def test_invalid_manual_requests_never_publish(self):
        upload = self.upload()
        pid = upload["project_id"]
        self.error(self.change("edit/revise", upload, 1, changes={"zooms": []}), 404, "NOT_FOUND")
        first = self.edit(upload).json()
        snapshot = self.store.root / pid / "project.json"
        before = snapshot.read_bytes()
        for fields in ({}, {"changes": {}}, {"changes": None}, {"changes": {"segments": []}},
                       {"changes": {"captions": None}}, {"changes": {"zooms": []}, "request": "x"},
                       {"changes": {"zooms": []}, "ai_label": False},
                       {"changes": {"captions": [first["captions"][0] | {"end": 99}]}},
                       {"changes": {"zooms": [first["zooms"][0] | {"scale": True}]}}):
            self.error(self.change("edit/revise", upload, 1, **fields), 422, "INVALID_INPUT")
        for base in (True, 1.0, "1", 0, -1):
            self.error(self.change("edit/revise", upload, base, changes={"zooms": []}), 422, "INVALID_INPUT")
        for fields in ({"approved": "false", "comment": ""}, {"approved": True},
                       {"approved": 1, "comment": ""}, {"approved": False, "comment": None}):
            self.error(self.change("approve", upload, 1, **fields), 422, "INVALID_INPUT")
        self.error(self.change("edit/restore", upload, 1, source_version=True), 422, "INVALID_INPUT")
        self.error(self.change("edit/restore", upload, 1, source_version=7), 404, "NOT_FOUND")
        self.assertEqual(snapshot.read_bytes(), before)

    def test_concurrent_revisions_and_stale_decisions(self):
        upload = self.upload()
        self.edit(upload)
        self.approve(upload, 1)
        gate = Barrier(2, timeout=5)

        def send(key):
            gate.wait()
            return self.change("edit/revise", upload, 1, changes={key: []})

        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(send, ("zooms", "captions")))
        created, conflict = sorted(replies, key=lambda r: r.status_code)
        self.assertEqual(created.status_code, 201)
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.json(), fixture("error"))
        for route, fields in [("approve", {"approved": True, "comment": ""}),
                              ("edit/restore", {"source_version": 1}),
                              ("edit/revise", {"request": "Scoate zoomul."})]:
            response = self.change(route, upload, 1, **fields)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json(), fixture("error"))
        pid = upload["project_id"]
        self.assertEqual(self.store.project(pid), fixture("project") | {"project_id": pid})
        self.assertEqual(self.store.edit(pid, 2), created.json())
        self.assertEqual(len(self.store.decisions(pid)), 1)

    def test_preview_ranges_reopen_and_failed_job(self):
        upload = self.upload()
        self.edit(upload)
        job = self.finish(upload)
        self.assertEqual((job["progress"], job["error"]), (100, None))
        url = job["result_url"]
        self.assertTrue(url.startswith("/api/media/preview_"))
        self.error(self.client.get(url.replace("preview_", "final_")), 404, "NOT_FOUND")
        file = self.client.get(url)
        self.assertNotIn("content-disposition", file.headers)
        self.assertEqual(file.status_code, 200)
        self.assertEqual(file.headers["content-type"], "video/mp4")
        self.assertEqual(file.headers["accept-ranges"], "bytes")
        size = len(file.content)
        for spec, a, b in [("0-1", 0, 2), ("19-", 19, size), ("-40", size - 40, size),
                           (f"15-{size+100}", 15, size), (f"-{size+1}", 0, size)]:
            reply = self.client.get(url, headers={"Range": "bytes=" + spec})
            self.assertEqual(reply.status_code, 206)
            self.assertEqual(reply.headers["content-range"], f"bytes {a}-{b-1}/{size}")
            self.assertEqual(reply.content, file.content[a:b])
        for bad in ("bytes=4-1", f"bytes={size}-", "bytes=-0", "bytes=-", "seconds=1-2", "bytes=a-b"):
            reply = self.client.get(url, headers={"Range": bad})
            self.error(reply, 416, "INVALID_INPUT")
            self.assertEqual(reply.headers["content-range"], f"bytes */{size}")
        with patch("engine.jobs.render", side_effect=OSError("private-name")):
            failure = self.finish(upload, "failed")
        self.assertEqual(failure["error"]["code"], "RENDER_FAILED")
        self.assertEqual(failure["progress"], 1)
        self.assertIsNone(failure["result_url"])
        self.assertNotIn("private-name", str(failure))
        other = self.connect()
        self.assertEqual(other.get("/api/jobs/" + job["id"]).json(), job)
        self.assertEqual(other.get(url).content, file.content)

    def test_interrupted_job_is_not_replayed(self):
        directory = self.store.root / "jobs" / ("job_" + "a" * 32)
        directory.mkdir(parents=True)
        job = fixture("jobs")["preview"][1] | {"id": directory.name}
        (directory / "job.json").write_text(json.dumps(job))
        recovered = self.connect().get("/api/jobs/" + job["id"]).json()
        self.assertEqual(recovered["status"], "failed")
        self.assertEqual(recovered["error"]["code"], "RENDER_FAILED")

    def test_silent_short_clip_and_phone_rotation(self):
        raw = self.store.root.parent / "horizontal.mp4"
        rotated = raw.with_name("phone.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=0.8",
                        "-c:v", "libx264", raw], check=True)
        subprocess.run(["ffmpeg", "-v", "error", "-display_rotation:v:0", "90", "-i", raw,
                        "-c", "copy", rotated], check=True)
        self.assertIn(90, [s.get("rotation") for s in probe(rotated)[0]["side_data_list"]])
        horizontal = self.upload(raw)
        self.error(self.edit(horizontal), 415, "UNSUPPORTED_MEDIA")
        self.assertEqual(self.store.project(horizontal["project_id"])["versions"], [])
        upload = self.upload(rotated)
        self.assertEqual(upload["transcript"], [])
        self.recognize.assert_not_called()
        edit = self.edit(upload).json()
        self.assertEqual((edit["zooms"], edit["captions"]), ([], []))
        job = self.finish(upload)
        video, audio = probe(self.store.root / "jobs" / job["id"] / "preview.mp4")
        self.assertEqual((video["width"], video["height"], video["nb_frames"]), (540, 960, "48"))
        self.assertFalse(any(s.get("rotation") for s in video.get("side_data_list", [])))
        self.assertEqual(audio["codec_name"], "aac")

    def test_invalid_pixel_or_rotation_metadata_returns_415_without_edit(self):
        upload = self.upload()
        stream = {"codec_type": "video", "width": 640, "height": 360}
        for bad in ({"sample_aspect_ratio": "0:0"}, {"sample_aspect_ratio": "1:0"},
                    {"sample_aspect_ratio": None}, {"side_data_list": [{"rotation": None}]}):
            with self.subTest(metadata=bad):
                with patch("engine.analysis.probe", return_value=[stream | bad]):
                    request = self.client.post("/api/upload", files={"file": ("x.mp4", self.source.read_bytes())})
                    self.error(request, 415, "UNSUPPORTED_MEDIA")
                with patch("engine.projects.probe", return_value=[stream | bad]):
                    self.error(self.edit(upload, style_id="original"), 415, "UNSUPPORTED_MEDIA")
        self.assertEqual(self.store.project(upload["project_id"])["versions"], [])
        self.assertEqual(list(self.store.root.glob("prj_*")), [self.store.root / upload["project_id"]])

    def test_original_keeps_transcript_separate_and_allows_explicit_captions(self):
        upload = self.upload()
        pid = upload["project_id"]
        default = self.client.get("/api/styles").json()[0]
        result = self.edit(upload, style_id=default["id"])
        self.assertEqual(result.status_code, 201)
        first = result.json()
        self.assertEqual(set(first), set(fixture("edit")))
        self.assertEqual((first["style"], first["look"], first["aspect"]), ("original", "original", "9:16"))
        self.assertEqual(first["segments"], [{"src": upload["asset_id"], "in": 0, "out": 8}])
        self.assertEqual((first["captions"], first["zooms"], first["ai_label"]), ([], [], True))
        captions = [word | {"emphasis": False} for word in upload["transcript"]]
        self.assertTrue(captions)
        result = self.change("edit/revise", upload, 1, changes={"captions": captions})
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json()["captions"], captions)
        self.assertEqual(self.store.upload(pid), upload)
        self.assertEqual(self.store.edit(pid, 1), first)

    def test_panorama_keeps_edges_color_audio_and_approved_history(self):
        path = self.store.root.parent / "panorama.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i",
            "color=c=0x407090:s=2048x858:r=24:d=2,drawbox=c=white:t=14",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
            "-c:v", "libx264", "-c:a", "aac", path,
        ], check=True)
        self.recognize.return_value = []
        upload = self.upload(path)
        pid = upload["project_id"]
        self.error(self.edit(upload), 415, "UNSUPPORTED_MEDIA")
        self.assertEqual(self.store.project(pid)["versions"], [])
        result = self.edit(upload, style_id="original")
        self.assertEqual(result.status_code, 201)
        v1 = result.json()
        self.assertEqual((v1["aspect"], v1["zooms"]), ("2.39:1", []))
        self.approve(upload, 1)
        caption = {"text": "Păstrează tot cadrul", "start": 0.4, "end": 1.7, "emphasis": True}
        v2 = self.change("edit/revise", upload, 1, changes={"captions": [caption]}).json()
        self.assertEqual(v2, v1 | {"version": 2, "id": v2["id"], "captions": [caption]})
        self.change("edit/restore", upload, 2, source_version=1).raise_for_status()
        self.assertEqual(self.store.project(pid)["approved_version"], 1)
        files = []
        for version in (1, 2, 3):
            job = self.finish(upload, version=version)
            files.append(self.store.root / "jobs" / job["id"] / "preview.mp4")
            video, audio = probe(files[-1])
            self.assertEqual(video["display_aspect_ratio"], "1024:429")
            self.assertEqual((video["height"], video["nb_frames"], audio["codec_name"]), (540, "120", "aac"))
        self.assertEqual(files[0].read_bytes(), files[2].read_bytes())
        self.assertEqual(self.store.asset(upload["asset_id"]).read_bytes(), path.read_bytes())
        self.assertEqual(ffmpeg(files[0], "-vn", "-c:a", "copy", "-f", "adts", "-"),
                         ffmpeg(files[1], "-vn", "-c:a", "copy", "-f", "adts", "-"))
        bottom = bright_pixels(files[1], 640, 96, 324, 374)
        self.assertEqual([i for i, count in enumerate(bottom) if count > 100], list(range(24, 102)))
        self.assertFalse(any(bright_pixels(files[1], 640, 80, 324, 230)))
        self.assertGreater(min(bright_pixels(files[1], 200, 28, 36, 16)), 80)
        # A white border would disappear at the UGC preset's automatic zoom time.
        def image(path):
            data = ffmpeg(path, "-ss", "1.3", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-")
            return np.frombuffer(data, np.uint8).reshape((probe(path)[0]["height"], -1, 3))

        src, out = image(path), image(files[0])
        for y, x in [(2, 600), (-3, 600), (240, 2), (240, -3)]:
            self.assertGreater(min(out[y, x]), 235)
        np.testing.assert_allclose(out[270, 640], src[429, 1024], atol=3)
        self.change("edit/restore", upload, 3, source_version=2).raise_for_status()
        self.approve(upload, 4)
        job = self.finish(upload, version=4, quality="final")
        final = self.store.root / "jobs" / job["id"] / "final.mp4"
        v = probe(final)[0]
        self.assertEqual((v["width"], v["height"], v["display_aspect_ratio"]), (2578, 1080, "1024:429"))
        self.assertGreater(min(bright_pixels(final, 400, 56, 72, 32)), 320)
        bottom = bright_pixels(final, 1280, 192, 648, 748)
        self.assertEqual([i for i, count in enumerate(bottom) if count > 400], list(range(24, 102)))
        exported = image(final)
        for pixel in (exported[2, 1200], exported[480, -3]):
            self.assertGreater(min(pixel), 235)

    def test_original_square_anamorphic_and_rotated_analysis_match_preview(self):
        for name, size, sar, rotation, aspect, sample, preview in (
            ("square", "240x240", "1/1", 0, "1:1", (360, 360), (540, 540)),
            ("wide", "360x288", "64/45", 0, "16:9", (640, 360), (960, 540)),
            ("phone", "360x288", "64/45", -90, "9:16", (360, 640), (540, 960)),
        ):
            with self.subTest(name=name):
                path = self.store.root.parent / f"{name}.mp4"
                subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                                f"testsrc2=s={size}:r=25:d=0.4,setsar={sar}", "-c:v", "libx264", path],
                               check=True)
                if rotation:
                    rotated = path.with_name("rotated.mp4")
                    subprocess.run(["ffmpeg", "-v", "error", "-display_rotation:v:0", str(rotation),
                                    "-i", path, "-c", "copy", rotated], check=True)
                    path = rotated
                upload = self.upload(path)
                jpg = self.store.root / upload["project_id"] / "analysis/frames/0000.jpg"
                dims = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                                                "stream=width,height", "-of", "csv=p=0", jpg])
                self.assertEqual(tuple(map(int, dims.split(b","))), sample)
                self.assertEqual(self.edit(upload, style_id="original").json()["aspect"], aspect)
                job = self.finish(upload)
                video = probe(self.store.root / "jobs" / job["id"] / "preview.mp4")[0]
                self.assertEqual((video["width"], video["height"]), preview)
                self.assertEqual(video["sample_aspect_ratio"], "1:1")
                self.assertFalse(any(s.get("rotation") for s in video.get("side_data_list", [])))
                self.approve(upload, 1)
                job = self.finish(upload, quality="final")
                video = probe(self.store.root / "jobs" / job["id"] / "final.mp4")[0]
                self.assertEqual((video["width"], video["height"]), tuple(2 * n for n in preview))
                self.assertEqual(video["sample_aspect_ratio"], "1:1")
                self.assertFalse(any(s.get("rotation") for s in video.get("side_data_list", [])))

    def test_invalid_upload_bad_input_and_external_origin(self):
        self.error(self.client.post("/api/upload", files={"file": ("x.mp4", b"no")}), 415, "UNSUPPORTED_MEDIA")
        self.error(self.client.post("/api/upload", json={"file": "private-name"}), 422, "INVALID_INPUT")
        self.error(self.client.get("/api/styles", headers={"Origin": "https://example.org"}), 403, "INVALID_INPUT")
        self.error(self.client.post("/api/render", json={"project_id": "x", "version": True,
                   "quality": "preview"}), 422, "INVALID_INPUT")
        for route in ("jobs", "projects", "media"):
            self.error(self.client.get("/api/" + route + "/private-name"), 404, "NOT_FOUND")
        self.assertFalse(self.store.root.exists())

    def test_failure_does_not_publish_partial_project(self):
        self.recognize.side_effect = ProjectError(503, "PROVIDER_UNAVAILABLE", "Model indisponibil.")
        response = self.client.post("/api/upload", files={"file": ("x.mp4", self.source.read_bytes())})
        self.error(response, 503, "PROVIDER_UNAVAILABLE")
        self.assertEqual(list(self.store.root.iterdir()), [])

    def test_local_worker_failure_allows_explicit_retry(self):
        with patch("engine.projects.probe", side_effect=OSError("private-name")):
            upload = self.store.create(self.source)
            response = self.edit(upload)
        self.error(response, 503, "PROVIDER_UNAVAILABLE")
        self.assertTrue(response.json()["error"]["retryable"])
        self.assertEqual(self.edit(upload).status_code, 201)

    def test_non_monotonic_transcript_rejected(self):
        for start in (0.1, 0.8):
            words = [{"start": 0.5, "end": 1, "text": "a"}, {"start": start, "end": 2, "text": "b"}]
            with self.assertRaises(ProjectError):
                self.store.create(self.source, words)
        self.assertEqual(list(self.store.root.iterdir()), [])

    def test_asr_edge_times(self):
        raw = [(0.1, 0.1, "Un"), (0.1, 0.6, " test"), (0.58, 1.05, "nou"), (1.1, 2, "padding")]
        words = [SimpleNamespace(start=a, end=b, word=t) for a, b, t in raw]
        self.assertEqual(timed_words([SimpleNamespace(words=words)], 1), [
            {"start": 0.1, "end": 0.6, "text": "Un test"}, {"start": 0.6, "end": 1, "text": "nou"}])

    def test_long_silent_word_edges_are_bounded(self):
        word = {"start": 0.11, "end": 1.8, "text": "test"}
        levels = [0] * 25 + [0.1] * 25 + [0] * 40
        self.assertEqual(align_word(word, levels), {"start": 0.46, "end": 1.04, "text": "test"})
        self.assertEqual(align_word(word, [0] * 90), word)
        self.assertEqual(align_word(word, [0.1] * 90), word)
