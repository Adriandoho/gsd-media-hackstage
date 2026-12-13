"""Transport bounds for the Mac socket and the original loopback API."""

import json
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from .api import create_app
from .projects import ProjectStore


class DesktopTransportTests(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(TemporaryDirectory())
        self.store = ProjectStore(Path(root))

    def client(self, desktop):
        return self.enterContext(TestClient(
            create_app(self.store, desktop_streams=desktop), base_url="http://localhost"))

    def test_only_desktop_accepts_a_stream_without_length(self):
        with TestClient(create_app(self.store), base_url="http://localhost") as web:
            response = web.post("/api/projects", content=iter([b"{}"]))
            self.assertEqual(response.status_code, 422)
            self.assertEqual(list(self.store.root.iterdir()), [])
        desktop = self.client(True)
        project = desktop.post("/api/projects", content=iter([b"{}"])).json()
        route = f"/api/projects/{project['project_id']}/brief"
        body = json.dumps({"revision": 0, "room": "studio", "text": "Test"}).encode()
        response = desktop.post(route, content=iter([body[:5], body[5:]]),
                                headers={"Content-Type": "application/json"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["revision"], 1)

    def test_large_stream_is_rejected_before_writing(self):
        desktop = self.client(True)
        project = desktop.post("/api/projects").json()
        path = f"/api/projects/{project['project_id']}"
        body = json.dumps({"revision": 0, "room": "studio", "text": "Test"}).encode()
        response = desktop.post(path + "/brief", content=iter([body, b" " * 65536]),
                                headers={"Content-Type": "application/json"})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(desktop.get(path + "/workspace").json(), project)

    def test_origin_guard_still_applies(self):
        desktop = self.client(True)
        response = desktop.post("/api/projects", headers={"Origin": "https://example.org"},
                                content=iter([b"{}"]))
        self.assertEqual(response.status_code, 403)
        self.assertEqual(list(self.store.root.iterdir()), [])

    def test_only_desktop_can_commit_one_text_reply_at_the_read_revision(self):
        desktop, web = self.client(True), self.client(False)
        project = desktop.post("/api/projects").json()["project_id"]
        base = f"/api/projects/{project}"
        path = f"/internal/projects/{project}/codex-reply"
        request = desktop.post(base + "/brief", json={
            "revision": 0, "room": "studio", "text": "Dă-mi o idee."}).json()["messages"][0]
        reply = {"revision": 1, "reply_to": request["id"], "text": "Un răsărit."}
        self.assertEqual(web.post(path, json=reply).status_code, 404)
        for field in ("steps", "edit", "approved", "source_id"):
            self.assertEqual(desktop.post(path, json=reply | {field: []}).status_code, 422)
        self.assertEqual(desktop.post(path, json=reply).json(), {"revision": 2})
        self.assertEqual(desktop.post(path, json=reply).status_code, 409)
        self.assertEqual(desktop.post(path, json=reply | {"revision": 2}).status_code, 422)
        ws = desktop.get(base + "/workspace").json()
        self.assertEqual([m["text"] for m in ws["messages"]], ["Dă-mi o idee.", "Un răsărit."])
        self.assertEqual(ws["messages"][1]["reply_to"], request["id"])
        self.assertEqual(ws["messages"][1]["provider"], "codex")
        self.assertEqual(ws["steps"], [])
        self.assertEqual(desktop.get(base).json()["versions"], [])

    def start_request(self):
        self.mac = self.client(True)
        pid = self.mac.post("/api/projects").json()["project_id"]
        self.project = "/api/projects/" + pid
        self.private = "/internal/projects/" + pid + "/codex-"
        self.send("Plan")

    def send(self, text, room="studio"):
        revision = self.mac.get(self.project + "/workspace").json()["revision"]
        ws = self.mac.post(self.project + "/brief", json={
            "text": text, "room": room, "revision": revision,
            "base_version": self.mac.get(self.project).json()["head_version"]}).json()
        self.context = {"revision": ws["revision"], "reply_to": ws["messages"][-1]["id"]}

    def tool(self, name, args, **extra):
        return self.mac.post(self.private + "tool", json=self.context | {
            "call": {"tool": name, "arguments": args}, **extra})

    def commit(self, name, args, **extra):
        return self.mac.post(self.private + "reply", json=self.context | {
            "text": "Propunere.", "proposal": {"tool": name, "arguments": args}, **extra})

    def test_scoped_catalog_excludes_global_and_approval_tools(self):
        self.start_request()
        self.assertEqual(self.client(False).get("/internal/codex-tools").status_code, 404)
        catalog = self.mac.get("/internal/codex-tools").json()
        self.assertEqual(len(catalog), 13)
        for spec in catalog:
            self.assertFalse({"project_id", "revision", "message_id", "reply_to"} &
                             spec["inputSchema"]["properties"].keys())
        workflows = self.tool("list_workflows", {}).json()["data"]["workflows"]
        self.assertEqual(len(workflows), 14)
        for flow in workflows:
            self.assertTrue(self.tool("get_workflow", {"name": flow["name"]}).json()["data"]["instructions"])
        for name in ("approve", "list_projects", "import_media", "start_generation", "revise_edit",
                     "preview_cut", "blender_previs", "complete_generation", "render", "report_generation"):
            self.assertEqual(self.tool(name, {}).status_code, 422)
            self.assertEqual(self.commit(name, {}).status_code, 422)
        for key in ("reply_to", "revision", "message_id", "project_id", "permission", "text"):
            self.assertEqual(self.tool("reply_brief", {key: "x", "steps": ["A"]}).status_code, 422)
        self.assertEqual(self.tool("reply_brief", {"steps": ["A"]}).json(), {"staged": True})
        self.assertEqual(self.mac.get(self.project + "/workspace").json()["steps"], [])
        self.mac.post(self.project + "/brief", json={"revision": 1, "room": "studio", "text": "Concurrent"})
        self.assertEqual(self.commit("reply_brief", {"steps": ["A"]}).status_code, 409)
        self.assertEqual(self.mac.get(self.project + "/workspace").json()["steps"], [])

    @patch("engine.production._higgsfield", return_value={"credits": 2})
    def test_quote_requires_permission_and_cannot_start_paid_work(self, provider):
        self.start_request()
        self.assertEqual(self.commit("reply_brief", {"steps": ["Cadru"]}).status_code, 200)
        self.send("Propune cadrul")
        stage = self.tool("get_brief", {}).json()["data"]["stages"][0]["id"]
        args = {"model": "nano_banana_3", "aspect": "9:16"}
        self.assertEqual(self.tool("quote_higgsfield", args).json()["permission"]["kind"], "quote")
        provider.assert_not_called()
        self.assertEqual(self.tool("quote_higgsfield", args, permission="quote").status_code, 503)
        provider.assert_not_called()
        with patch("engine.higgsfield._account", return_value=("synthetic", {"account": "Test"})):
            self.mac.post("/api/higgsfield/connect")
            quote = self.tool("quote_higgsfield", args, permission="quote").json()["data"]
        provider.assert_called_once()
        self.assertNotIn("Propune cadrul", str(provider.call_args))
        job = {"stage_id": stage, "kind": "frame", "prompt": "Un nor", "estimated_credits": 2, "aspect": "9:16"}
        self.assertEqual(self.commit("propose_generation", job).status_code, 422)
        self.assertEqual(self.commit("propose_generation", job | {"estimated_credits": 1}, quote=quote).status_code, 422)
        self.assertEqual(self.tool("propose_generation", job, quote=quote).json(), {"staged": True})
        self.assertEqual(self.commit("propose_generation", job, quote=quote).status_code, 200)
        ws = self.mac.get(self.project + "/workspace").json()
        self.assertEqual(len(ws["generations"]), 1)
        generation = ws["generations"][0]
        self.assertEqual(generation["status"], "permission")
        self.assertNotIn("estimated_credits", generation)
        self.assertEqual(generation["message_id"], self.context["reply_to"])
        route = self.project + "/generations/" + generation["id"]
        self.assertEqual(self.mac.post(route, json={"revision": ws["revision"], "action": "approve"}).status_code, 409)
        self.assertEqual(self.mac.post(route + "/render", json={"revision": ws["revision"]}).status_code, 409)
        self.assertEqual(self.mac.get(self.project + "/workspace").json(), ws)
        provider.assert_called_once()

    def test_media_scope_text_redaction_and_atomic_draft(self):
        self.start_request()
        clip = subprocess.check_output(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                                        "testsrc2=size=320x180:duration=2", "-c:v", "libx264",
                                        "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-"])
        for revision, role in enumerate(["source", "reference", "reference"], start=1):
            ws = self.mac.post(self.project + "/assets", data={"revision": revision, "role": role},
                               files={"file": ("confidential.mp4", clip)}).json()
        self.send("Inserează @Video2", "editing")
        brief = self.tool("get_brief", {})
        self.assertNotIn("confidential", brief.text)
        self.assertNotIn("Plan", brief.text)
        _, mentioned, other = (a["id"] for a in ws["assets"])
        self.assertEqual(self.tool("inspect_asset", {"asset_id": other}, permission="media").status_code, 422)
        ask = self.tool("inspect_asset", {"asset_id": mentioned}).json()
        self.assertEqual(ask["permission"]["aliases"], ["@Video1", "@Video2"])
        self.assertNotIn("contentItems", ask)
        result = self.tool("inspect_asset", {"asset_id": mentioned, "end": 0.5}, permission="media").json()
        self.assertEqual([p["type"] for p in result["contentItems"]], ["inputText", "inputImage"])
        grade = self.tool("analyze_references", {"asset_ids": [mentioned]}, permission="media").json()
        self.assertEqual(grade["data"]["references"][0]["alias"], "@Video2")
        edit = {"broll": [{"src": mentioned, "at": 0, "duration": 0.5, "in": 0.2}],
                "captions": [{"text": "Cuvinte", "start": 0, "end": 1, "emphasis": False}]}
        self.assertEqual(self.tool("reply_brief", {"edit": edit}).json(), {"staged": True})
        self.assertIsNone(self.mac.get(self.project).json()["head_version"])
        self.assertEqual(self.commit("reply_brief", {"edit": edit}).status_code, 200)
        self.assertEqual(self.commit("reply_brief", {"edit": edit}).status_code, 409)
        self.assertEqual(self.mac.get(self.project).json()["versions"], [1])
        self.assertEqual(self.mac.get(self.project + "/edits/1").json()["broll"][0]["in"], 0.2)
        self.send("Ce subtitrare am?", "editing")
        self.assertNotIn("Cuvinte", self.tool("get_project", {}).text)
        self.assertIn("permission", self.tool("get_project", {"include_captions": True}).json())
        self.assertIn("Cuvinte", self.tool("get_project", {"include_captions": True}, permission="media").text)
        self.assertEqual(self.tool("inspect_media", {"start": 0, "end": 1, "version": 2}).status_code, 422)

    def test_codex_contract_example_stages_then_commits_the_plan_once(self):
        fixture = Path(__file__).resolve().parents[1] / "contract" / "examples" / "brief-codex.json"
        sample = json.loads(fixture.read_text())
        self.start_request()
        request, reply = sample["tool_request"], sample["reply"]
        self.assertEqual(request["call"], reply["proposal"])
        self.assertEqual(request["reply_to"], sample["turn"]["message"])
        self.assertEqual(self.mac.post(self.private + "tool", json=request | self.context).json(), sample["tool_result"])
        self.assertEqual(self.mac.get(self.project + "/workspace").json()["steps"], [])
        self.assertEqual(self.mac.post(self.private + "reply", json=reply | self.context).json(), {"revision": 2})
        ws = self.mac.get(self.project + "/workspace").json()
        self.assertEqual(ws["steps"], request["call"]["arguments"]["steps"])
        self.assertEqual(ws["messages"][-1], sample["saved_message"] | {
            "id": ws["messages"][-1]["id"], "reply_to": self.context["reply_to"]})

    def test_acceptance_saves_typed_plan_and_neutral_portrait_in_a_single_revision(self):
        sample = json.loads((Path(__file__).parents[1] / "contract/examples/brief-studio.json").read_text())
        self.start_request()
        self.send("Da, sună bine")
        proposal = sample["accepted_idea"]["arguments"]
        # A creator can omit the wardrobe suggestion entirely.
        proposal["steps"].pop(1)
        proposal["stage_kinds"].pop(1)
        first = proposal["first_generation"]
        first["prompt"] += ". Positano summer 1978, vintage 35mm film, fine grain, soft highlight bloom, golden hour."
        first["aspect"] = "9:16"
        self.assertIn("character-portrait", str(self.tool("get_brief", {}).json()["guidance"]))
        for bad in ({"stage_kinds": ["portrait"]}, {"first_generation": first | {"kind": "frame"}},
                    {"first_generation": first | {"stage_id": "untrusted"}},
                    {"first_generation": first | {"resolution": "4k"}}):
            self.assertEqual(self.commit("reply_brief", proposal | bad).status_code, 422)
        self.assertEqual(self.tool("reply_brief", proposal).json(), {"staged": True})
        self.assertFalse(self.mac.get(self.project + "/workspace").json()["stages"])
        self.assertEqual(self.commit("reply_brief", proposal).json(), {"revision": 3})
        ws = self.mac.get(self.project + "/workspace").json()
        self.assertEqual([s["kind"] for s in ws["stages"]],
                         ["portrait", "character", "location", "anchor", "video"])
        job, = ws["generations"]
        self.assertEqual((job["message_id"], job["stage_id"]), (self.context["reply_to"], ws["stages"][0]["id"]))
        self.assertEqual((job["model"], job["aspect"], job["resolution"], job["status"]),
                         ("text2image_soul_v2", "3:4", "2k", "permission"))
        self.assertIn("warm brown eyes", job["prompt"])
        self.assertIn("Single studio product photograph", job["prompt"])
        self.assertNotRegex(job["prompt"].lower(), "1978|grain|bloom|35mm|golden hour|positano")
        self.assertEqual(self.commit("reply_brief", proposal).status_code, 409)

    def test_first_proposal_can_be_any_kind_and_an_extra_stage_can_be_added(self):
        self.start_request()
        plan = {"steps": ["Portret", "Decor", "Video"], "stage_kinds": ["portrait", "location", "video"],
                "first_generation": {"kind": "video", "prompt": "The sea.", "estimated_credits": 0,
                                     "duration_s": 5, "aspect": "9:16"}}
        self.assertEqual(self.commit("reply_brief", plan).status_code, 200)
        before = self.mac.get(self.project + "/workspace").json()
        self.assertEqual(before["generations"][0]["stage_id"], before["stages"][2]["id"])
        self.send("Acum ținuta")
        args = {"stage_id": "new", "kind": "outfit", "prompt": "Cotton dress", "estimated_credits": 0, "aspect": "3:4"}
        self.assertEqual(self.tool("propose_generation", args | {"stage_id": "foreign"}).status_code, 404)
        self.assertEqual(self.tool("propose_generation", args).json(), {"staged": True})
        self.assertEqual(self.mac.get(self.project + "/workspace").json()["stages"], before["stages"])
        self.assertEqual(self.commit("propose_generation", args).status_code, 200)
        after = self.mac.get(self.project + "/workspace").json()
        self.assertEqual(after["stages"][:-1], before["stages"])
        self.assertEqual(after["stages"][-1]["kind"], "outfit")
        self.assertEqual(after["generations"][0], before["generations"][0])

    def test_studio_guidance_follows_intent_and_never_uses_a_handle_as_a_skill(self):
        self.start_request()
        for text, key in [("Pregătește ținuta", "outfit"), ("Character sheet", "character-sheet"),
                          ("Portret", "character-portrait"), ("Cadru de deschidere", "anchor-frame"),
                          ("Locația", "location"), ("Poster", "image-generation"),
                          ("Clip de cinci secunde", "seedance-prompt-writer")]:
            self.send(text)
            guidance = self.tool("get_brief", {}).json()["guidance"]
            self.assertIn("name: " + key + "\n", guidance[0])
        self.send("Personaj", "editing")
        self.assertEqual(self.tool("get_brief", {}).json()["guidance"], [])
