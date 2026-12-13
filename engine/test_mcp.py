"""Use the real stdio client and the web worker on isolated synthetic projects."""

import asyncio
import base64
import io
import json
import shutil
import subprocess
import sys
import time
import unittest
import wave
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from .api import create_app
from .cuts import recut
from .editing import first_edit
from .example import EXAMPLES, make_source
from .inbox import import_media, list_imports
from .mcp_server import Generation, Reply, _transcribe
from .projects import ProjectError, ProjectStore
from .render import validate


def span(start, end):
    return {"start": start, "end": end}


class McpTests(unittest.TestCase):
    def test_production_and_effect_examples(self):
        spec = json.loads((EXAMPLES / "studio-generation.json").read_text())
        self.assertEqual(Generation.model_validate(spec).model_dump(exclude_unset=True), spec)
        payload = json.loads((EXAMPLES / "brief-effects.json").read_text())
        self.assertEqual(Reply.model_validate(payload).model_dump(by_alias=True, exclude_unset=True), payload)
        edit = payload["edit"]
        cuts = recut(self.first, self.upload, edit["keep"])
        plan = validate(cuts | {"effects": edit["effects"], "grade": edit["grade"]},
                        self.upload["asset_id"], self.upload["duration_s"])
        self.assertEqual((plan.lengths, plan.effects), ([60, 120], [("dissolve", 48, 72)]))

    def test_brief_layer_contract(self):
        ws = json.loads((EXAMPLES / "workspace.json").read_text())
        payload = json.loads((EXAMPLES / "brief-layers.json").read_text())
        reply = Reply.model_validate(payload).model_dump(by_alias=True, exclude_unset=True)
        self.assertEqual(reply, payload)
        self.assertEqual((reply["project_id"], reply["revision"]), (ws["project_id"], ws["revision"]))
        request = next(m for m in ws["messages"] if m["id"] == reply["reply_to"])
        self.assertEqual(request["source_id"], ws["primary_asset_id"])
        self.assertIn(request["source_id"], [s["approved_asset_id"] for s in ws["stages"]])
        allowed = set(request["asset_ids"]) - set(request["style_only_ids"])
        layers = reply["edit"]["broll"] + [reply["edit"]["music"]]
        self.assertEqual({layer["src"] for layer in layers}, allowed)

    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.source = Path(temp.name) / "sample.mp4"
        make_source(cls.source)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = ProjectStore(temp.name)
        self.upload = self.store.create(self.source, [span(4, 5) | {"text": "Test"}])
        self.pid = self.upload["project_id"]
        self.first = first_edit(self.store, self.pid, self.upload["asset_id"], "ugc-produs-rapid")
        self.store.approve(self.pid, 1, True)

    def test_remap_across_cuts_and_reordered_source(self):
        edit = self.store.preview_cut(self.pid, 1, [span(3, 5), span(1.3, 2)])
        self.assertEqual(edit["captions"], [span(1, 2) | {"text": "Test", "emphasis": True}])
        self.assertEqual(edit["zooms"], [{"at": 2, "duration": .2, "scale": 1.15}])
        next_edit = self.store.preview_cut(self.pid, 2, [span(1, 2), span(4.5, 6)])
        self.assertEqual(next_edit["captions"][0]["end"], 1.5)
        self.assertEqual(next_edit["zooms"][0]["at"], .3)
        self.assertEqual(next_edit["segments"][1]["src"], self.upload["asset_id"])
        self.assertEqual(self.store.upload(self.pid), self.upload)
        self.assertEqual(self.store.edit(self.pid, 1), self.first)
        self.assertEqual(self.store.project(self.pid)["approved_version"], 1)

    def test_reject_invalid_or_identical_cuts(self):
        for keep in ([], [span(0, 8)], [span(1, 4), span(3.9, 6)], [span(0, 8.001)],
                     [span(0, 1.006), span(1, 2)],
                     [span(-1, 5)], [span(.01, .02)], [span(3, 2)], [span(0, float("nan"))]):
            with self.subTest(keep=keep), self.assertRaises(ProjectError) as error:
                self.store.preview_cut(self.pid, 1, keep)
            self.assertEqual(error.exception.status, 422)
        self.assertEqual(self.store.project(self.pid)["versions"], [1])

    def test_player_duration_uses_the_rendered_frames(self):
        keep = [span(.8 * i + .008, .8 * i + .742) for i in range(10)]
        cut = self.store.preview_cut(self.pid, 1, keep)
        player_seconds = sum(s["out"] - s["in"] for s in cut["segments"])
        plan = validate(cut, self.upload["asset_id"], self.upload["duration_s"])
        self.assertAlmostEqual(player_seconds, 7.5)
        self.assertAlmostEqual(player_seconds, plan.frames / 60)
        late = span(7.4, 7.5) | {"text": "Final", "emphasis": False}
        edit = self.store.revise(self.pid, 2, {"captions": [late]})
        self.assertLess(edit["captions"][0]["start"], player_seconds)

    def test_last_boundary_round_trips(self):
        duration = 7.933333
        upload = self.upload | {"duration_s": duration}
        base = self.first | {"segments": [self.first["segments"][0] | {"out": duration}]}
        first = recut(base, upload, [span(1, duration)])
        end = first["segments"][-1]["out"]
        second = recut(first, upload, [span(2, end)])
        self.assertEqual(second["segments"][-1]["out"], 476 / 60)

    def test_import_id_is_bound_to_a_regular_file_in_the_inbox(self):
        inbox = self.store.root / "inbox"
        self.assertEqual(list_imports(self.store)["inputs"], [])
        inbox.symlink_to(self.source.parent, target_is_directory=True)
        self.assertEqual(list_imports(self.store)["inputs"], [])
        inbox.unlink()
        inbox.mkdir()
        (inbox / "alias.mp4").symlink_to(self.source)
        (inbox / "folder.mp4").mkdir()
        (inbox / "other.mov").touch()
        path = inbox / "private-name.MP4"
        shutil.copyfile(self.source, path)
        [item] = list_imports(self.store)["inputs"]
        self.assertEqual(set(item), {"input_id", "size_bytes"})
        path.write_bytes(b"bad")
        for value in (item["input_id"], str(path), "https://example.test/clip.mp4"):
            with self.assertRaises(ProjectError) as error:
                import_media(self.store, value)
            self.assertEqual(error.exception.status, 404)
        [bad] = list_imports(self.store)["inputs"]
        with self.assertRaises(ProjectError) as error:
            import_media(self.store, bad["input_id"])
        self.assertEqual(error.exception.status, 415)
        with path.open("wb") as file:
            file.truncate(256 * 1024 * 1024 + 1)
        self.assertEqual(list_imports(self.store)["inputs"], [])
        self.assertEqual(list(self.store.root.glob("prj_*")), [self.store.root / self.pid])

    def test_local_transcription_is_optional_even_on_model_failure(self):
        inbox = self.store.root / "inbox"
        inbox.mkdir()
        shutil.copyfile(self.source, inbox / "clip.mp4")
        [item] = list_imports(self.store)["inputs"]
        with patch("engine.transcribe._model", side_effect=RuntimeError("private")) as model:
            data = import_media(self.store, item["input_id"])
            model.assert_not_called()
            pid = data["project_id"]
            self.assertEqual(data["source_transcript_status"], "not_requested")
            self.assertEqual(self.store.upload(pid)["transcript"], [])
            self.assertEqual(self.store.edit(pid, 1)["captions"], [])
            self.assertEqual(self.store.edit(pid, 1)["zooms"], [])
            snapshot = self.store.root / pid / "project.json"
            original = snapshot.read_bytes()
            with self.assertRaises(ProjectError) as error:
                _transcribe(self.store, pid)
            self.assertEqual(error.exception.status, 503)
            model.assert_called_once()
        with patch("engine.mcp_server.transcribe", return_value=[]) as recognize:
            self.assertEqual(_transcribe(self.store, pid)["status"], "no_words")
            recognize.assert_called_once()
            recognize.return_value = [span(1, 2) | {"text": "Test"}]
            result = _transcribe(self.store, pid)
            self.assertEqual((result["clock"], result["status"], result["transcript"]),
                             ("source", "ready", recognize.return_value))
        self.assertEqual(snapshot.read_bytes(), original)

    def test_silent_import_by_stdio(self):
        inbox = self.store.root / "inbox"
        inbox.mkdir()
        subprocess.run(["ffmpeg", "-v", "error", "-i", self.source, "-t", "0.5",
                        "-an", "-c:v", "copy", inbox / "private-name.mp4"], check=True)
        asyncio.run(self.silent_import())

    async def silent_import(self):
        params = StdioServerParameters(command=sys.executable, args=[
            "-B", "-m", "engine.mcp_server", "--projects", str(self.store.root)])
        async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
            await client.initialize()
            listed = await client.call_tool("list_imports", {})
            self.assertNotIn("private-name", str(listed))
            [item] = listed.structuredContent["inputs"]
            for args in ({"input_id": "../clip.mp4"}, {"input_id": item["input_id"], "path": "/tmp"}):
                self.assertTrue((await client.call_tool("import_media", args)).isError)
            result = await client.call_tool("import_media", {"input_id": item["input_id"]})
            self.assertFalse(result.isError)
            data = result.structuredContent
            self.assertEqual((data["edit"]["style"], data["source_transcript_status"]), ("original", "no_audio"))
            args = {"project_id": data["project_id"]}
            current = (await client.call_tool("get_project", args)).structuredContent
            self.assertEqual(current["project"]["versions"], [1])
            self.assertIsNone(current["project"]["approved_version"])
            self.assertEqual(current["source_transcript_status"], "no_audio")
            words = (await client.call_tool("transcribe_media", args)).structuredContent
            self.assertEqual((words["status"], words["transcript"]), ("no_audio", []))
            self.assertEqual(current, (await client.call_tool("get_project", args)).structuredContent)
            index = self.store.root / data["project_id"] / "analysis" / "index.json"
            for corrupt in ("{", "null", "[]", '{"transcript_status":"ready"}'):
                index.write_text(corrupt)
                reopened = await client.call_tool("get_project", args)
                self.assertEqual(reopened.structuredContent, current | {"source_transcript_status": "unknown"})

    def check_reference_examples(self, instructions, name):
        # Check the examples the model actually receives, including the shared workflow.
        section = instructions.split("## Direct video with references\n", 1)[-1].split("\n## ", 1)[0]
        examples = [json.loads(block.split("\n```", 1)[0])
                    for block in section.split("```json\n")[1:]]
        shot = {"mode": "omni_reference", "draft": True, "resolution": "480p", "video_references": ["blockout"],
                "image_references": ["product", "location"], "generate_audio": False}
        self.assertEqual(examples, [shot, shot | {"start_image": "opening"}], name)

    def test_stdio_editor_to_web_preview(self):
        with TestClient(create_app(self.store), base_url="http://127.0.0.1:8000") as web:
            asyncio.run(self.exercise(web))

    async def exercise(self, web):
        params = StdioServerParameters(command=sys.executable, args=[
            "-B", "-m", "engine.mcp_server", "--projects", str(self.store.root)])
        async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
            await client.initialize()
            tools = {t.name: t.inputSchema for t in (await client.list_tools()).tools}
            self.assertEqual(set(tools), {"list_workflows", "get_workflow", "list_imports", "import_media",
                                     "get_brief", "reply_brief", "inspect_asset", "attach_video", "propose_stage",
                                     "list_projects", "get_project", "inspect_media", "transcribe_media",
                                     "preview_cut", "revise_edit", "get_preview",
                                     "blender_previs", "production_status", "quote_higgsfield", "analyze_references",
                                     "propose_generation", "start_generation", "report_generation", "complete_generation"})
            validator = Draft202012Validator(tools["revise_edit"])
            validator.validate(json.loads((EXAMPLES / "revise-position.json").read_text(encoding="utf-8")))
            base = {"project_id": self.pid, "base_version": 1}
            for data in ({}, {"changes": None}, {"request": None}, {"changes": {}},
                         {"request": "x", "changes": {"zooms": []}}, {"changes": {"captions": None}}):
                self.assertFalse(validator.is_valid(base | data))
            for data in ({"request": "x"}, {"changes": {"zooms": []}},
                         {"changes": {"captions": [], "zooms": []}}):
                validator.validate(base | data)
            skill = await client.call_tool("get_workflow", {})
            self.assertEqual(skill.structuredContent["name"], "gsd-ugc")
            catalog = await client.call_tool("list_workflows", {})
            workflows = catalog.structuredContent["workflows"]
            recipes = json.loads((EXAMPLES / "studio.json").read_text())["workflows"]
            expected = {"gsd-ugc-production" if row["id"] == "ugc" else "gsd-" + row["id"]
                        for row in recipes}
            expected.add("gsd-studio")
            expected.update({"character-portrait", "outfit", "character-sheet", "image-generation",
                             "location", "anchor-frame", "seedance-prompt-writer"})
            self.assertEqual({w["name"] for w in workflows}, expected | {"gsd-ugc", "gsd-editing"})
            for entry in workflows:
                name = entry["name"]
                result = await client.call_tool("get_workflow", {"name": name})
                self.assertFalse(result.isError)
                instructions = result.structuredContent["instructions"]
                self.assertIn(f"name: {name}\n", instructions)
                self.assertIn(entry["description"], instructions)
                self.assertIn("#/editing?project=<project_id>", instructions)
                if name in expected:
                    self.assertIn("propose_generation", instructions)
                    self.assertIn("## Production approvals", instructions)
                    for step in ("Object sheet", "Character sheet", "Location", "Optional opening",
                                 "nano_banana_3", "text2image_soul_v2", "audio_references"):
                        self.assertIn(step, instructions, name)
                    self.check_reference_examples(instructions, name)
                else:
                    self.assertIn("analyze_references", instructions)
                    self.assertNotIn("## Production approvals", instructions)
                    self.assertNotIn("omni_reference", instructions)
            self.assertTrue((await client.call_tool("get_workflow", {"name": "../../engine"})).isError)
            listing = await client.call_tool("list_projects", {})
            self.assertNotIn("transcript", str(listing.structuredContent))
            self.assertEqual(listing.structuredContent["projects"][0]["project_id"], self.pid)

            async def call(name, status=200, **args):
                result = await client.call_tool(name, {"project_id": self.pid, **args})
                self.assertEqual(result.isError, status >= 400, str(result.structuredContent)[:250])
                self.assertNotIn(str(self.store.root), str(result.structuredContent))
                if result.isError:
                    self.assertEqual(result.structuredContent["status"], status)
                return result

            source = await call("inspect_media", start=1.5, end=2.5, fps=10)
            self.assertEqual([block.type for block in source.content], ["text"] + ["image"] * 10 + ["audio"])
            self.assertEqual(source.structuredContent["image_times"][-1], 2.4)
            with wave.open(io.BytesIO(base64.b64decode(source.content[-1].data))) as audio:
                self.assertEqual((audio.getframerate(), audio.getnframes()), (16000, 16000))
            await call("inspect_media", 422, start=0, end=4, fps=60)
            await call("get_project", 404, project_id="../private")
            await call("preview_cut", 422, base_version=1, keep=[span(0, 3)], approved=True)
            await call("preview_cut", 422, base_version=True, keep=[span(0, 3)])
            await call("revise_edit", 503, base_version=1, request="Scoate zoomul")
            await call("revise_edit", 422, base_version=1, changes={"segments": []})
            await call("revise_edit", 422, base_version=1, request="x", changes={"zooms": []})
            await call("revise_edit", 422, base_version=1, changes={"zooms": [], "captions": None})
            cut = await call("preview_cut", base_version=1, keep=[span(0, 2), span(4, 6)])
            self.assertEqual(cut.structuredContent["version"], 2)
            self.assertEqual(cut.structuredContent["captions"][0]["start"], 2)
            endpoint = f"/api/projects/{self.pid}"
            self.assertEqual(web.get(endpoint + "/edits/2").json(), cut.structuredContent)
            await call("preview_cut", 409, base_version=1, keep=[span(0, 3)])
            conflict = await call("revise_edit", 409, base_version=1, changes={"zooms": []})
            self.assertEqual(conflict.structuredContent["error"]["current_version"], 2)
            await call("get_preview", 404, version=2)
            job = web.post("/api/render", json={"project_id": self.pid, "version": 2,
                                               "quality": "preview"}).json()
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if web.get("/api/jobs/" + job["id"]).json()["status"] == "succeeded":
                    break
                await asyncio.sleep(.1)
            preview = (await call("get_preview", version=2)).structuredContent
            self.assertEqual(preview["id"], job["id"])
            self.assertEqual(preview["status"], "succeeded")
            media = await call("inspect_media", version=2, start=1.5, end=2.5)
            self.assertEqual(media.structuredContent["duration_s"], 4)
            with patch("engine.mcp_server.transcribe", return_value=[span(2, 2.5) | {"text": "Test"}]) as model:
                reading = _transcribe(self.store, self.pid, version=2)
                self.assertEqual((reading["clock"], reading["duration_s"], reading["version"]), ("edit", 4, 2))
                samples, duration = model.call_args.args
                self.assertEqual((len(samples), duration), (64000, 4))
            await call("inspect_media", 404, version=1, start=1, end=2)
            await call("transcribe_media", 404, version=1)
            edit = await call("revise_edit", base_version=2, changes={"zooms": []})
            self.assertEqual(edit.structuredContent["zooms"], [])
            self.assertEqual(edit.structuredContent["captions"], cut.structuredContent["captions"])
            current = (await call("get_project")).structuredContent
            self.assertEqual(current["project"]["versions"], [1, 2, 3])
            self.assertEqual(current["project"]["approved_version"], 1)
            self.assertEqual(current["source"], self.upload)
            self.assertEqual(web.get(endpoint + "/edits/1").json(), self.first)

            def approve(version):
                result = web.post("/api/approve", json={"project_id": self.pid, "base_version": version,
                                                        "approved": True, "comment": ""})
                self.assertEqual(result.json()["approved_version"], version)

            approve(3)
            # A source word at 4.25 s now plays at 2.25 s. Reject text outside the cut.
            caption = {"start": 2.25, "end": 3.5, "text": "Se aprinde", "emphasis": True}
            await call("revise_edit", 422, base_version=3,
                       changes={"captions": [caption | {"start": 4.25, "end": 5.5}]})
            for value in (None, "left", True):
                changes = {"captions": [caption | {"position": value}]}
                self.assertFalse(validator.is_valid(base | {"changes": changes}))
                await call("revise_edit", 422, base_version=3, changes=changes)
            captions = [span(0, 1) | {"text": "Test", "emphasis": False}, caption | {"position": "top"}]
            labeled = await call("revise_edit", base_version=3, changes={"captions": captions})
            self.assertEqual(labeled.structuredContent, edit.structuredContent | {
                "version": 4, "id": labeled.structuredContent["id"], "captions": captions})
            self.assertEqual((await call("get_project")).structuredContent["project"]["approved_version"], 3)
            request = {"project_id": self.pid, "version": 4, "quality": "final"}
            self.assertEqual(web.post("/api/render", json=request).status_code, 409)
            approve(4)
            response = web.post("/api/render", json=request)
            self.assertEqual(response.status_code, 202)
            job = response.json()
            deadline = time.monotonic() + 30
            while job["status"] in ("queued", "running") and time.monotonic() < deadline:
                await asyncio.sleep(.1)
                job = web.get("/api/jobs/" + job["id"]).json()
            self.assertEqual((job["status"], job["quality"], job["version"]), ("succeeded", "final", 4))
            self.assertEqual(web.get(job["result_url"]).status_code, 200)
            await call("get_preview", 404, version=4)
            self.assertEqual((await call("get_preview", version=2)).structuredContent, preview)
            trimmed = await call("preview_cut", base_version=4, keep=[span(4.5, 5)])
            self.assertEqual(trimmed.structuredContent["captions"],
                             [caption | span(0, .5) | {"position": "top"}])
