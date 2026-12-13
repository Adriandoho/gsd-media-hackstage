"""Synthetic local projects only. Exercise the same HTTP and stdio boundaries as the creator."""

import asyncio
import json
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from . import studio, workspace
from .api import create_app
from .projects import ProjectError, ProjectStore


class WorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.files = {}
        for ext in ["mp4", "png", "jpg", "webp", "wav", "mp3"]:
            path = Path(temp.name) / ("sample." + ext)
            audio = ext in ("wav", "mp3")
            source = "sine=frequency=360:duration=1" if audio else "testsrc2=size=320x180:duration=2"
            options = [] if audio else ["-c:v", "libx264"] if ext == "mp4" else ["-frames:v", "1"]
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", source, *options, path], check=True)
            cls.files[ext] = path.read_bytes()

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = ProjectStore(Path(temp.name) / "projects")
        self.client = self.enterContext(TestClient(create_app(self.store), base_url="http://127.0.0.1:8000"))
        self.ws = self.client.post("/api/projects").json()
        self.pid = self.ws["project_id"]
        self.route = f"/api/projects/{self.pid}"

    def asset(self, role="reference", ext="mp4"):
        response = self.client.post(self.route + "/assets", data={"revision": self.ws["revision"], "role": role},
                                    files={"file": ("sample." + ext, self.files[ext])})
        self.assertEqual(response.status_code, 201, response.text)
        self.ws = response.json()
        return self.ws["assets"][-1]

    def send(self, text, room="studio"):
        response = self.client.post(self.route + "/brief", json={
            "text": text, "room": room, "revision": self.ws["revision"]})
        self.assertEqual(response.status_code, 201, response.text)
        self.ws = response.json()
        return self.ws["messages"][-1]

    def test_image_name_resolves_to_one_permanent_asset_across_rooms(self):
        fixture = json.loads((Path(__file__).resolve().parents[1] / "contract/examples/brief-name.json").read_text())
        first, second = self.asset(ext="png"), self.asset(ext="png")
        route = self.route + "/assets/"
        name = lambda asset: route + asset["id"] + "/name"
        result = self.client.post(name(second), json=fixture["name"])
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["assets"][1]["handle"], "@suzi")
        self.assertEqual(self.client.post(name(first), json=fixture["name"]).status_code, 409)
        self.ws = self.client.post(self.route + "/brief", json=fixture["message"]).json()
        self.assertEqual(self.ws["messages"][-1]["asset_ids"], [second["id"]])
        for handle, status in [("SUZI", 409), ("Image31", 422), ("a b", 422), ("a/b", 422)]:
            response = self.client.post(name(first), json={"revision": 4, "handle": handle})
            self.assertEqual(response.status_code, status)
        self.ws = self.client.post(name(second), json={"revision": 4, "handle": "Ștefi"}).json()
        self.assertEqual(self.send("Decor la test@example.org. @Ștefi @Suzi @Image2", "editing")["asset_ids"], [second["id"]])
        self.assertEqual(self.ws["assets"][1]["alias"], "@Image2")
        self.assertEqual(self.ws["messages"][0]["asset_ids"], [second["id"]])
        self.assertEqual(self.client.post(name(first), json={"revision": 6, "handle": "@suzi"}).status_code, 409)

    def test_one_project_from_idea_to_source(self):
        self.send("O plimbare pe Lună.")
        self.assertIsNone(self.ws["primary_asset_id"])
        first = self.asset()
        second = self.asset()
        clip = self.asset("variant")
        self.assertEqual([a["alias"] for a in self.ws["assets"]], ["@Video1", "@Video2", "@Video3"])
        message = self.send("Stil @Video2, apoi @Video1 și @video2.")
        self.assertEqual(message["asset_ids"], [second["id"], first["id"]])
        original = workspace.asset_path(self.store, self.pid, clip["id"])[1]
        selected = self.client.post(self.route + "/select", json={"revision": 5, "asset_id": clip["id"]})
        self.assertEqual(selected.status_code, 200, selected.text)
        self.assertEqual(selected.json()["primary_asset_id"], clip["id"])
        self.assertEqual(self.store.asset(clip["id"]), original)
        self.assertEqual(self.client.get("/api/media/" + clip["id"]).content, self.files["mp4"])
        self.assertEqual(len(list(self.store.root.glob("prj_*"))), 1)
        self.assertFalse((self.store.root / self.pid / "source.mp4").exists())
        self.assertEqual(self.client.get(self.route + "/workspace").json(), selected.json())
        self.assertEqual(self.client.get(self.route).json()["versions"], [])
        self.assertFalse(list(self.store.root.glob("jobs/job_*")))
        self.assertEqual(self.client.post(self.route + "/select", json={
            "revision": 6, "asset_id": first["id"]}).status_code, 409)

    def test_reject_foreign_references_bad_types_and_unknown_mentions(self):
        ref = self.asset()
        other = self.client.post("/api/projects").json()["project_id"]
        self.assertEqual(self.client.get(f"/api/projects/{other}/assets/{ref['id']}").status_code, 404)
        self.assertEqual(self.client.post(self.route + "/select", json={
            "revision": 1, "asset_id": ref["id"]}).status_code, 422)
        for text in ["  ", "@Video2", "@Image1"]:
            self.assertEqual(self.client.post(self.route + "/brief", json={
                "revision": 1, "text": text, "room": "editing"}).status_code, 422)
        for role, name in [("variant", "x.png"), ("source", "x.wav"), ("reference", "x.png"),
                           ("reference", "x.svg"), ("reference", "x.mp4")]:
            result = self.client.post(self.route + "/assets", data={"revision": 1, "role": role},
                                      files={"file": (name, b"not media")})
            self.assertEqual(result.status_code, 415)
        self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)

    def test_content_types_ranges_and_rejected_symlinks(self):
        for ext, mime in [("jpg", "image/jpeg"), ("webp", "image/webp"), ("mp3", "audio/mpeg"),
                          ("wav", "audio/wav"), ("png", "image/png"), ("mp4", "video/mp4")]:
            asset = self.asset(ext=ext)
            url = self.route + "/assets/" + asset["id"]
            sample = self.client.get(url, headers={"Range": "bytes=0-7"})
            self.assertEqual((sample.status_code, sample.headers["content-type"]), (206, mime))
            self.assertEqual(sample.content, self.files[ext][:8])
            path = workspace.asset_path(self.store, self.pid, asset["id"])[1]
            path.unlink()
            path.symlink_to(path.parent.parent / "project.json")
            self.assertEqual(self.client.get(url).status_code, 404)

    def test_conflict_never_duplicates_a_message(self):
        def send_once(text):
            try:
                workspace.send_brief(self.store, self.pid, 0, "editing", text)
                return 201
            except ProjectError as error:
                return error.status
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(send_once, ["unu", "doi"])), [201, 409])
        self.assertEqual(len(workspace.get_brief(self.store, self.pid)["messages"]), 1)

    def test_legacy_upload_is_read_only_until_first_write(self):
        upload = self.client.post("/api/upload", files={"file": ("sample.mp4", self.files["mp4"])}).json()
        pid = upload["project_id"]
        snapshot = self.store.root / pid / "project.json"
        before = snapshot.read_bytes()
        ws = workspace.get_brief(self.store, pid)
        self.assertEqual(ws["primary_asset_id"], upload["asset_id"])
        self.assertEqual(ws["assets"][0]["alias"], "@Video1")
        self.assertEqual(snapshot.read_bytes(), before)
        self.assertEqual(workspace.asset_path(self.store, pid, upload["asset_id"])[1].read_bytes(), self.files["mp4"])

    def test_atomic_reply_and_stale_edit(self):
        self.asset("source")
        first = self.send("Păstrează prima secundă.", "editing")
        stale = self.send("Mai taie puțin.", "editing")
        edit = {"keep": [{"start": 0, "end": 1}]}
        with self.assertRaises(ProjectError):
            workspace.reply_brief(self.store, self.pid, 3, first["id"], "@Video999", edit=edit)
        self.assertEqual(self.store.project(self.pid)["versions"], [])
        workspace.reply_brief(self.store, self.pid, 3, first["id"], "Prima secundă.", edit=edit)
        with self.assertRaises(ProjectError) as error:
            workspace.reply_brief(self.store, self.pid, 4, stale["id"], "Răspuns vechi.", desktop_codex=True)
        self.assertEqual(error.exception.status, 409)
        with self.assertRaises(ProjectError) as error:
            workspace.reply_brief(self.store, self.pid, 4, stale["id"], "Nu se aplică.", edit=edit)
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.store.project(self.pid)["versions"], [1])
        self.assertIsNone(self.store.project(self.pid)["approved_version"])
        self.assertEqual(self.client.post(self.route + "/brief", json={
            "text": "Cerere pe o versiune veche", "room": "editing", "revision": 4,
            "base_version": None}).status_code, 409)

    def stage(self, index, action, asset=None, feedback=None, expected=200):
        sid = self.ws["stages"][index]["id"]
        result = self.client.post(f"{self.route}/stages/{sid}", json={
            "revision": self.ws["revision"], "action": action,
            "asset_id": asset and asset["id"], "feedback": feedback})
        self.assertEqual(result.status_code, expected, result.text)
        if expected == 200:
            self.ws = result.json()
        else:
            self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)

    def plan(self, titles):
        idea = self.send("Plan pentru o plimbare pe Lună.")
        self.ws = workspace.reply_brief(self.store, self.pid, self.ws["revision"], idea["id"],
                                        "Propun aceste etape.", steps=titles)

    def test_image_choice_is_reversible_and_never_sends_a_message(self):
        sample = json.loads((Path(__file__).parents[1] / "contract/examples/studio-image-choice.json").read_text())
        self.plan(["Portret", "Clip"])
        first, second = self.asset(ext="png"), self.asset(ext="png")
        for asset in (first, second):
            self.stage(0, "propose", asset)
        route = self.route + "/stages/" + self.ws["stages"][0]["id"]
        before = self.ws
        for key, asset in (("select", first), ("replace", second), ("clear", None)):
            body = sample[key] | {"asset_id": asset and asset["id"]}
            result = self.client.post(route, json=body)
            self.assertEqual(result.status_code, 200, result.text)
            self.ws = result.json()
            self.assertEqual(self.ws["stages"][0]["approved_asset_id"], body["asset_id"])
            self.assertEqual(self.ws["stages"][0]["asset_ids"], [first["id"], second["id"]])
            self.assertEqual(self.ws["messages"], before["messages"])
            self.assertEqual(self.ws["stage_decisions"][-1]["action"], body["action"])
            self.assertEqual(self.client.post(route, json=body).status_code, 409)
        self.stage(0, "select_image", expected=422)
        self.stage(0, "clear_image", first, expected=422)
        self.stage(1, "select_image", first, expected=422)
        clip = self.asset("variant")
        self.stage(1, "propose", clip)
        self.stage(1, "select_image", clip, expected=422)
        self.stage(0, "approve", first)  # Existing v1 project.
        self.stage(1, "approve", clip)
        self.stage(0, "select_image", second)
        self.assertIsNone(self.ws["stages"][1]["approved_asset_id"])
        self.stage(1, "approve", clip)
        self.ws = workspace.select(self.store, self.pid, self.ws["revision"], clip["id"])
        self.stage(0, "select_image", first)
        self.assertEqual(self.ws["primary_asset_id"], clip["id"])
        self.assertEqual(self.ws["stages"][1]["approved_asset_id"], clip["id"])
        self.assertEqual(self.ws["messages"], before["messages"])
        self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)

    def test_changing_identity_keeps_independent_choices_and_all_candidates(self):
        kinds = ["portrait", "outfit", "character", "location", "anchor", "video"]
        self.plan(kinds)
        with self.store.locked(self.pid) as state:
            for stage, kind in zip(state["workspace"]["stages"], kinds):
                stage["kind"] = kind
        choices = [self.asset(ext="png") for _ in range(5)] + [self.asset("variant")]
        for i, asset in enumerate(choices):
            self.stage(i, "propose", asset)
            self.stage(i, "approve", asset)
        other = self.asset(ext="png")
        self.stage(0, "propose", other)
        attached = [s["asset_ids"] for s in self.ws["stages"]]
        self.stage(0, "select_image", other)
        self.assertEqual([s["approved_asset_id"] for s in self.ws["stages"]],
                         [other["id"], choices[1]["id"], None, choices[3]["id"], None, None])
        self.assertEqual([s["asset_ids"] for s in self.ws["stages"]], attached)
        self.assertTrue(self.ws["stages"][2]["needs_review"])
        self.stage(2, "select_image", choices[2])
        self.assertNotIn("needs_review", self.ws["stages"][2])
        self.stage(1, "clear_image")
        self.assertIsNone(self.ws["stages"][2]["approved_asset_id"])
        self.assertEqual(self.ws["stages"][3]["approved_asset_id"], choices[3]["id"])

    def test_optional_stages_revision_and_handoff(self):
        self.plan(["Personaj", "Cadru final"])
        still = self.asset(ext="png")
        first, second = self.asset("variant"), self.asset("variant")
        self.stage(0, "propose", still)
        self.stage(1, "propose", first)
        self.stage(1, "propose", second)
        self.stage(0, "approve", first, expected=422)
        self.stage(1, "approve", first)
        self.stage(0, "approve", still)
        self.stage(1, "approve", second, expected=409)
        self.stage(0, "revise", feedback="Schimbă lumina.")
        self.assertEqual([s["approved_asset_id"] for s in self.ws["stages"]], [None, None])
        self.assertEqual(self.ws["messages"][-1]["stage_id"], self.ws["stages"][0]["id"])
        self.assertEqual(self.ws["messages"][-1]["text"], "Schimbă lumina.")
        self.assertEqual(self.ws["stage_decisions"][0]["asset_id"], first["id"])
        self.assertEqual(self.client.post(self.route + "/select", json={
            "revision": self.ws["revision"], "asset_id": first["id"]}).status_code, 409)
        self.assertEqual(self.client.post(self.route + "/assets", data={
            "revision": self.ws["revision"], "role": "source"},
            files={"file": ("sample.mp4", self.files["mp4"])}).status_code, 409)
        self.stage(0, "approve", still)
        self.stage(1, "approve", second)
        self.assertEqual(self.client.post(self.route + "/select", json={
            "revision": self.ws["revision"], "asset_id": first["id"]}).status_code, 409)
        self.ws = workspace.select(self.store, self.pid, self.ws["revision"], second["id"])
        self.stage(0, "revise", feedback="Schimbare după transfer.", expected=409)
        self.assertEqual(self.ws["primary_asset_id"], second["id"])
        self.assertEqual(self.store.project(self.pid)["versions"], [])

    def test_plan_protects_approved_prefix_and_atomic_proposals(self):
        self.plan(["Chip", "Decor"])
        face = self.asset(ext="png")
        stage = self.ws["stages"][0]
        with self.assertRaises(ProjectError):
            workspace.propose_stage(self.store, self.pid, self.ws["revision"], stage["id"], [face["id"], "foreign"])
        self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)
        self.stage(0, "propose", face)
        self.stage(0, "approve", face)
        self.plan(["Chip", "Locație", "Video"])
        self.assertEqual(self.ws["stages"][0]["id"], stage["id"])
        self.assertEqual(self.ws["stages"][0]["approved_asset_id"], face["id"])
        ids = [s["id"] for s in self.ws["stages"]]
        self.plan(["Video", "Chip", "Locație"])
        self.assertEqual([s["id"] for s in self.ws["stages"]], [ids[2], ids[0], ids[1]])
        self.assertEqual(self.ws["stages"][1]["approved_asset_id"], face["id"])
        with self.assertRaises(ProjectError):
            self.plan(["Altceva"])
        self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)
        self.assertEqual(self.client.post(self.route + "/stages/" + stage["id"], json={
            "revision": 0, "action": "revise", "feedback": "Schimbă"}).status_code, 409)

    def request_edit(self, text, style_only=None):
        version = self.store.project(self.pid)["head_version"]
        self.ws = workspace.send_brief(self.store, self.pid, self.ws["revision"], "editing",
                                       text, version, style_only)

    def production(self, kind, references, index=0, **options):
        self.ws = studio.propose(self.store, self.pid, self.ws["revision"], self.ws["stages"][index]["id"],
                                 self.ws["messages"][0]["id"], kind, "Proiect sintetic", 5, references, **options)
        return self.ws["generations"][-1]["id"]

    def decision(self, gid, action, expected=200):
        response = self.client.post(f"{self.route}/generations/{gid}",
                                    json={"revision": self.ws["revision"], "action": action})
        self.assertEqual(response.status_code, expected, response.text)
        if expected == 200:
            self.ws = response.json()

    def test_targeted_variant_uses_any_project_stage(self):
        self.plan(["Portret", "Personaj"])
        first, later = self.ws["stages"]
        request = {"revision": self.ws["revision"], "room": "studio", "text": "Încă o variantă"}
        for bad in ({"stage_id": "unrelated"}, {"stage_id": first["id"], "room": "editing"}):
            self.assertGreaterEqual(self.client.post(self.route + "/brief", json=request | bad).status_code, 400)
        response = self.client.post(self.route + "/brief", json=request | {"stage_id": later["id"]})
        self.assertEqual(response.status_code, 201)
        ws = response.json()
        self.assertEqual(ws["stages"], self.ws["stages"])
        self.assertEqual(ws["messages"][-1]["stage_id"], later["id"])
        self.assertFalse(ws.get("generations"))

    def test_standalone_video_bypasses_suggestions_without_approving_them(self):
        self.plan(["Voce", "Portret"])
        clip = self.asset("variant")
        self.stage(0, "skip")
        selected = workspace.select(self.store, self.pid, self.ws["revision"], clip["id"])
        self.assertEqual(selected["stages"], self.ws["stages"])
        self.assertEqual(selected["primary_asset_id"], clip["id"])

    def test_skip_resume_and_video_handoff_without_completing_plan(self):
        sample = json.loads((Path(__file__).parents[1] / "contract/examples/studio-optional.json").read_text())
        self.plan(["Studiu de mișcare", "Locație", "Clip"])
        clip = self.asset("variant")
        self.stage(2, "propose", clip)
        original = self.ws
        route = self.route + "/stages/" + self.ws["stages"][0]["id"]
        for action in ("skip", "resume"):
            body = sample[action] | {"revision": self.ws["revision"]}
            result = self.client.post(route, json=body)
            self.assertEqual(result.status_code, 200)
            self.ws = result.json()
            self.assertEqual(self.ws["stages"][0].get("skipped", False), action == "skip")
            self.assertEqual(self.ws["stage_decisions"][-1]["action"], action)
            self.assertEqual(self.client.post(route, json=body).status_code, 409)
        self.assertEqual(self.ws["stages"], original["stages"])
        self.stage(0, "skip")
        self.stage(0, "skip", expected=422)
        self.stage(1, "skip", clip, expected=422)
        self.stage(2, "approve", clip)
        self.assertEqual(self.ws["messages"], original["messages"])
        self.assertTrue(workspace.get_brief(self.store, self.pid)["stages"][0]["skipped"])
        self.assertIsNone(self.ws["stages"][1]["approved_asset_id"])
        self.ws = workspace.select(self.store, self.pid, self.ws["revision"], clip["id"])
        self.assertEqual(self.ws["primary_asset_id"], clip["id"])
        self.stage(0, "resume", expected=409)

    def test_later_production_and_receipt_survive_skip_and_earlier_choice(self):
        self.plan(["Portret", "Voce", "Clip"])
        still = self.asset(ext="png")
        self.stage(0, "propose", still)
        clip = self.production("video", [], 2, aspect="16:9", duration_s=5)
        voice = self.production("voice", [], 1, voice_id="preset")
        self.stage(1, "skip")
        self.assertEqual(self.ws["generations"][-1]["status"], "superseded")
        self.stage(1, "resume")
        self.decision(voice, "approve", expected=409)
        self.stage(0, "select_image", still)
        self.decision(clip, "approve")
        result = asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], clip, 5))
        self.ws = studio.report(self.store, self.pid, result["revision"], clip, "running", "pending-clip")
        self.stage(2, "skip")
        self.assertEqual(self.ws["generations"][0]["status"], "running")
        inbox = self.store.root / "inbox"
        inbox.mkdir()
        (inbox / (clip + ".mp4")).write_bytes(self.files["mp4"])
        self.ws = studio.complete(self.store, self.pid, self.ws["revision"], clip, "pending-clip")
        self.assertTrue(self.ws["stages"][2]["skipped"])
        self.assertEqual(self.ws["stages"][2]["asset_ids"], [self.ws["assets"][-1]["id"]])
        self.assertIsNone(self.ws["stages"][2]["approved_asset_id"])

    def test_external_production_approval_cost_receipt_and_result(self):
        self.plan(["Fișă de personaj", "Clip"])
        ref = self.asset(ext="png")
        refs = [{"asset_id": ref["id"], "role": "identity"}]
        gid = self.production("character", refs, aspect="16:9")
        self.decision(gid, "approve", expected=409)
        self.decision(gid, "allow_inputs")
        with self.assertRaises(ProjectError):
            asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], gid, 5))
        self.decision(gid, "approve")
        with self.assertRaises(ProjectError):
            asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], gid, 6))
        result = asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], gid, 4))
        self.assertFalse(result["submitted"])
        self.assertEqual(result["generation"]["references"], refs)
        with self.assertRaises(ProjectError):
            asyncio.run(studio.start(self.store, self.pid, result["revision"], gid, 4))
        self.ws = studio.report(self.store, self.pid, result["revision"], gid, "running", "synthetic-1")
        inbox = self.store.root / "inbox"
        inbox.mkdir()
        (inbox / "other.png").write_bytes(self.files["png"])
        (inbox / (gid + ".mp4")).write_bytes(self.files["mp4"])
        with self.assertRaises(ProjectError):
            studio.complete(self.store, self.pid, self.ws["revision"], gid, "synthetic-1")
        (inbox / (gid + ".png")).write_bytes(self.files["png"])
        with self.assertRaises(ProjectError):
            studio.complete(self.store, self.pid, self.ws["revision"], gid, "synthetic-2")
        self.ws = studio.complete(self.store, self.pid, self.ws["revision"], gid, "synthetic-1")
        output = self.ws["assets"][-1]
        self.assertEqual((output["generation_id"], output["ai_label"], output["role"]), (gid, True, "reference"))
        self.assertEqual(self.ws["stages"][0]["asset_ids"], [output["id"]])
        self.assertIsNone(self.ws["stages"][0]["approved_asset_id"])
        with self.assertRaises(ProjectError):
            studio.complete(self.store, self.pid, self.ws["revision"], gid, "synthetic-1")
        self.stage(0, "approve", output)
        clip = self.production("video", [{"asset_id": output["id"], "role": "identity"}], 1,
                               aspect="16:9", duration_s=4)
        self.assertTrue(self.ws["generations"][-1]["draft"])
        self.assertEqual(self.ws["generations"][-1]["resolution"], "480p")
        self.decision(clip, "allow_inputs")
        self.decision(clip, "approve")
        self.stage(0, "revise", feedback="Alt costum.")
        self.assertEqual(self.ws["generations"][-1]["status"], "superseded")
        with self.assertRaises(ProjectError):
            asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], clip, 5))
        self.assertEqual(self.store.project(self.pid)["versions"], [])

    def test_voice_and_video_are_bound_to_separate_attempts(self):
        self.plan(["Voce", "Video"])
        inbox = self.store.root / "inbox"
        inbox.mkdir()
        rejected = self.production("voice", [], voice_id="preset")
        self.decision(rejected, "decline")
        self.decision(rejected, "approve", expected=409)
        for i, (kind, ext) in enumerate([("voice", "wav"), ("video", "mp4")]):
            args = {"voice_id": "preset"} if i == 0 else {"aspect": "16:9", "duration_s": 4}
            gid = self.production(kind, [], i, **args)
            self.decision(gid, "approve")
            receipt = f"synthetic-{i}"
            handoff = asyncio.run(studio.start(self.store, self.pid, self.ws["revision"], gid, 5))
            self.ws = studio.report(self.store, self.pid, handoff["revision"], gid, "running", receipt)
            (inbox / (gid + "." + ext)).write_bytes(self.files[ext])
            self.ws = studio.complete(self.store, self.pid, self.ws["revision"], gid, receipt)
            asset = self.ws["assets"][-1]
            self.assertEqual(asset["role"], "reference" if i == 0 else "variant")
            self.assertIsNone(self.ws["primary_asset_id"])
            self.stage(i, "approve", asset)
        self.ws = workspace.select(self.store, self.pid, self.ws["revision"], asset["id"])
        self.assertEqual(self.ws["primary_asset_id"], asset["id"])
        self.assertEqual(self.store.project(self.pid)["versions"], [])

    def test_retime_and_visual_grade_on_request_only(self):
        self.asset("source")
        self.request_edit("Adaugă un titlu.")
        self.apply_edit(captions=[{"start": 0.2, "end": 0.8, "text": "Test", "emphasis": False}])
        self.request_edit("Dublez viteza primei secunde, culori reci și tranziție între cadre.")
        self.apply_edit(keep=[{"start": 0, "end": 1, "speed": 2}, {"start": 1, "end": 2}],
                        grade={"warmth": -0.1}, effects=[{"kind": "dissolve", "at": 0.4, "duration": 0.2}])
        edit = self.store.edit(self.pid, 2)
        self.assertEqual(edit["captions"][0]["end"], 0.4)
        self.assertEqual(edit["grade"], {"warmth": -0.1})
        self.assertEqual(edit["segments"][0]["speed"], 2)
        shortened = self.store.preview_cut(self.pid, 2, [{"start": .2, "end": 1}, {"start": 1, "end": 2}])
        self.assertEqual(shortened["effects"], [{"kind": "dissolve", "at": .3, "duration": .2}])
        self.assertEqual(shortened["segments"][0]["speed"], 2)
        self.assertNotIn("grade", self.store.edit(self.pid, 1))
        self.request_edit("Elimină efectele, păstrează viteza.")
        self.apply_edit(grade={}, effects=[])
        self.assertEqual(self.store.edit(self.pid, 4)["segments"], shortened["segments"])

    def apply_edit(self, **edit):
        self.ws = workspace.reply_brief(self.store, self.pid, self.ws["revision"],
                                        self.ws["messages"][-1]["id"], "Am aplicat cererea.", edit=edit)

    def test_inserts_require_explicit_mentions_and_valid_local_assets(self):
        self.asset("source")
        style = self.asset()
        still = self.asset(ext="png")
        hidden = self.asset(ext="jpg")
        audio = self.asset(ext="wav")
        self.request_edit("Ritmul din @Video2. Adaugă @Image1 și @Audio1.", [style["id"]])
        layer = {"src": still["id"], "at": 0.25, "duration": 1}
        music = {"src": audio["id"], "volume_db": -6}
        for bad in ({"src": style["id"]}, {"src": hidden["id"]}, {"src": "foreign"},
                    {"src": audio["id"]}, {"at": 1.5}):
            with self.subTest(bad=bad), self.assertRaises(ProjectError):
                self.apply_edit(broll=[layer | bad], music=music)
            self.assertEqual(self.store.project(self.pid)["versions"], [])
            self.assertEqual(workspace.get_brief(self.store, self.pid), self.ws)
        self.apply_edit(broll=[layer], music=music)
        self.request_edit("Mută @Image1 în centru.")
        self.apply_edit(broll=[layer | {"position": "center"}])
        self.assertEqual(self.store.edit(self.pid, 2)["music"], music)
        self.request_edit("Scoate muzica.")
        self.apply_edit(music=None)
        self.assertEqual(self.store.edit(self.pid, 3)["broll"], [layer | {"position": "center"}])
        self.assertIsNone(self.store.edit(self.pid, 3)["music"])
        self.store.approve(self.pid, 3, True)
        restored = self.store.restore(self.pid, 3, 1)
        self.assertEqual((restored["broll"], restored["music"]), ([layer], music))
        with self.assertRaises(ProjectError):
            self.store.render_inputs(self.pid, 4, "final")
        result = self.store.render_inputs(self.pid, 3, "final")[0]
        self.assertEqual(set(workspace.layer_files(self.store, result)), {still["id"]})
        path = workspace.asset_path(self.store, self.pid, still["id"])[1]
        path.unlink()
        path.symlink_to(path.parent.parent / "project.json")
        with self.assertRaises(ProjectError):
            workspace.layer_files(self.store, restored)

    def test_recut_preserves_layer_offsets_and_requires_explicit_split_soundtrack(self):
        self.asset("source")
        clip = self.asset()
        track = self.asset(ext="wav")
        self.request_edit("Inserează @Video2 cu @Audio1.")
        layer = {"src": clip["id"], "at": 0.25, "in": 0.5, "duration": 1.25}
        music = {"src": track["id"], "volume_db": -3, "at": 0.25, "duration": 1}
        self.apply_edit(broll=[layer], music=music)
        self.request_edit("Începe la jumătate de secundă.")
        self.apply_edit(keep=[{"start": 0.5, "end": 2}])
        v2 = self.store.edit(self.pid, 2)
        self.assertEqual(v2["broll"], [layer | {"at": 0, "in": 0.75, "duration": 1}])
        self.assertEqual(v2["music"], music | {"at": 0, "in": 0.25, "duration": 0.75})
        self.request_edit("Taie din mijloc și scoate pista audio.")
        spans = [{"start": 0.5, "end": 0.75}, {"start": 1, "end": 2}]
        with self.assertRaises(ProjectError):
            self.apply_edit(keep=spans)
        self.assertEqual(self.store.project(self.pid)["versions"], [1, 2])
        self.apply_edit(keep=spans, music=None)
        v3 = self.store.edit(self.pid, 3)
        self.assertIsNone(v3["music"])
        self.assertEqual(v3["broll"], [layer | {"at": 0, "in": 0.75, "duration": 0.25},
                                        layer | {"at": 0.25, "in": 1.25, "duration": 0.5}])

    def test_mcp_roundtrip(self):
        asyncio.run(self.roundtrip())

    async def roundtrip(self):
        params = StdioServerParameters(command=sys.executable, args=[
            "-B", "-m", "engine.mcp_server", "--projects", str(self.store.root)])
        async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
            await client.initialize()
            project = {"project_id": self.pid}
            idea = self.send("O femeie se plimbă pe Lună.")
            brief = await client.call_tool("get_brief", project)
            self.assertEqual(brief.structuredContent, self.ws)
            reply = project | {"reply_to": idea["id"], "revision": 1, "text": "Propun două etape.",
                               "steps": ["Personaj", "Clip lunar"]}
            self.assertTrue((await client.call_tool("reply_brief", reply | {"desktop_codex": True})).isError)
            response = await client.call_tool("reply_brief", reply)
            self.assertFalse(response.isError, response.content)
            self.ws = response.structuredContent
            self.assertEqual(self.ws["steps"], reply["steps"])
            self.assertTrue((await client.call_tool("reply_brief", reply | {"revision": 2})).isError)
            for ext in ["png", "wav", "mp4"]:
                asset = self.asset(ext=ext)
                result = await client.call_tool("inspect_asset", project | {"asset_id": asset["id"]})
                self.assertFalse(result.isError, result.content[0])
                self.assertEqual(result.structuredContent["alias"], asset["alias"])
                self.assertEqual(result.content[1].type, "audio" if ext == "wav" else "image")
            inbox = self.store.root / "inbox"
            inbox.mkdir()
            (inbox / "private.mp4").write_bytes(self.files["mp4"])
            [item] = (await client.call_tool("list_imports", {})).structuredContent["inputs"]
            attachment = project | {"revision": self.ws["revision"], "role": "variant", "input_id": item["input_id"]}
            self.assertTrue((await client.call_tool("attach_video", attachment | {"role": "source"})).isError)
            attached = await client.call_tool("attach_video", attachment)
            self.assertFalse(attached.isError, attached.content)
            self.assertNotIn("private.mp4", str(attached))
            self.ws = attached.structuredContent
            self.assertIsNone(self.ws["primary_asset_id"])
            source = self.ws["assets"][-1]
            for i, asset in enumerate([self.ws["assets"][0], source]):
                suggested = await client.call_tool("propose_stage", project | {
                    "revision": self.ws["revision"], "stage_id": self.ws["stages"][i]["id"],
                    "asset_ids": [asset["id"]]})
                self.assertFalse(suggested.isError, suggested.content)
                self.ws = suggested.structuredContent
                self.assertIsNone(self.ws["stages"][i]["approved_asset_id"])
                self.stage(i, "approve", asset)
            self.ws = self.client.post(self.route + "/select", json={
                "revision": self.ws["revision"], "asset_id": source["id"]}).json()
            self.assertEqual(self.ws["primary_asset_id"], source["id"])
            self.assertEqual(len(list(self.store.root.glob("prj_*"))), 1)
            before = await client.call_tool("inspect_media", project | {"start": 0, "end": 1})
            self.assertFalse(before.isError)
            self.assertEqual(self.store.project(self.pid)["versions"], [])
            request = self.send("Păstrează prima secundă, după modelul @Video1.", "editing")
            result = await client.call_tool("reply_brief", project | {
                "reply_to": request["id"], "revision": self.ws["revision"], "text": "Prima secundă.",
                "edit": {"keep": [{"start": 0, "end": 1}]}})
            self.assertFalse(result.isError, result.content)
            saved = self.store.edit(self.pid, 1)
            self.assertEqual(saved["segments"], [{"src": source["id"], "in": 0, "out": 1}])
            self.assertEqual((saved["zooms"], saved["captions"]), ([], []))
            self.assertEqual(self.client.get(self.route + "/workspace").json(), result.structuredContent)
            self.ws = result.structuredContent
            follow_up = self.send("Ce urmează?")
            ws = workspace.reply_brief(self.store, self.pid, self.ws["revision"], follow_up["id"],
                                       "Verifică prima secundă.", desktop_codex=True)
            self.assertEqual((await client.call_tool("get_brief", project)).structuredContent, ws)
            self.assertEqual(ws["messages"][-1]["provider"], "codex")
