"""Offline desktop provider tests with synthetic media and a controlled CLI boundary."""

import io
import json
import os
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier, Event
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from . import higgsfield as hf, studio, workspace
from .api import create_app
from .projects import ProjectError, ProjectStore


class HiggsfieldTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.files = {}
        for ext, source, options in [
            ("png", "color=orange:s=64x64", ["-frames:v", "1"]),
            ("mp4", "testsrc2=size=320x180:duration=1", ["-c:v", "libx264"]),
            ("wav", "sine=frequency=360:duration=1", [])]:
            path = Path(tmp.name) / ("sample." + ext)
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", source, *options, path], check=True)
            cls.files[ext] = path.read_bytes()

    def setUp(self):
        self.store = ProjectStore(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, GSD_HIGGSFIELD_BIN=sys.executable))
        self.calls = []
        self.price = 3
        self.user = "example@example.invalid"
        self.scope = str(uuid4())
        self.receipt = str(uuid4())
        self.uploaded = []
        self.model = "nano_banana_3"
        self.status = "completed"
        self.output = "png"
        self.enterContext(patch.object(hf, "_cli", side_effect=self.cli))
        self.original_download = hf._download
        self.original_watch = hf.Higgsfield._watch
        self.original_scope = self.scope
        self.download = self.enterContext(patch.object(hf, "_download", side_effect=self.media))
        self.watch = self.enterContext(patch.object(hf.Higgsfield, "_watch"))
        self.mac = self.client()
        self.assertEqual(self.mac.get("/api/higgsfield").json()["state"], "off")
        self.assertEqual(self.calls, [])
        self.assertEqual(self.mac.post("/api/higgsfield/connect").json()["state"], "ready")
        self.pid = workspace.create_workspace(self.store)["project_id"]
        ws = workspace.send_brief(self.store, self.pid, 0, "studio", "Plan")
        workspace.reply_brief(self.store, self.pid, 1, ws["messages"][0]["id"], "Etape", ["Varianta"])

    def client(self, desktop=True):
        return self.enterContext(TestClient(create_app(self.store, desktop_streams=desktop), base_url="http://localhost"))

    def cli(self, *args, **kwargs):
        self.calls.append(args)
        match args[:2]:
            case ("account", "status"):
                return {"email": self.user, "credits": 40}
            case ("workspace", "status"):
                return {"workspace_id": self.scope}
            case ("voices", "list"):
                return {"items": [{"id": "test-preset", "name": "Test", "voice_type": "preset"},
                                  {"id": "private", "name": "Private", "voice_type": "clone"}]}
            case ("upload", "create"):
                path = Path(args[2])
                self.assertEqual(path.stem, "reference")
                self.assertIn(path.read_bytes(), self.files.values())
                self.uploaded.append(str(uuid4()))
                return {"id": self.uploaded[-1]}
            case ("generate", "cost"):
                return {"credits": self.price}
            case ("generate", "create"):
                return [self.receipt]
            case ("generate", "get"):
                self.assertEqual(args[2], self.receipt)
                return {"id": self.receipt, "job_type": self.model, "status": self.status,
                        "result_url": "https://media.example.invalid/temporary?private=1"}
            case _:
                self.fail("Unexpected CLI method")

    def media(self, url, target):
        self.assertTrue(url.startswith("https://media.example.invalid/"))
        target.write_bytes(self.files[self.output])

    def ws(self):
        return workspace.get_brief(self.store, self.pid)

    def asset(self, ext):
        data = self.files[ext]
        ws = workspace.add_asset(self.store, self.pid, self.ws()["revision"], "reference",
                                 io.BytesIO(data), len(data), "private." + ext)
        return ws["assets"][-1]["id"]

    def propose(self, kind="frame", **options):
        created = self.count("create")
        ws = workspace.send_brief(self.store, self.pid, self.ws()["revision"], "studio", "Variantă")
        call = {"tool": "propose_generation", "arguments": {
            "stage_id": ws["stages"][0]["id"], "kind": kind, "prompt": "Dimineață",
            "estimated_credits": 0, **({} if kind == "voice" else {"aspect": "16:9"}), **options}}
        response = self.mac.post(f"/internal/projects/{self.pid}/codex-reply", json={
            "text": "Propunere", "reply_to": ws["messages"][-1]["id"], "revision": ws["revision"], "proposal": call})
        self.assertEqual(response.status_code, 200, response.text)
        self.gid = self.ws()["generations"][-1]["id"]
        self.route = f"/api/projects/{self.pid}/generations/{self.gid}"
        self.assertEqual(self.count("create"), created)

    def count(self, method):
        return sum(args[:2] == ("generate", method) for args in self.calls)

    def post(self, action, expected=200, **args):
        body = {"revision": self.ws()["revision"]} | args
        response = self.mac.post(self.route + "/higgsfield/" + action, json=body)
        self.assertEqual(response.status_code, expected, response.text[:300])
        return response.json()

    def generate(self, **args):
        self.post("quote", **args)
        self.post("submit", credits=self.price)
        self.assertEqual(self.count("create"), 1)
        return self.post("check")

    def test_contract_example_through_verified_download(self):
        fixture = Path(__file__).resolve().parents[1] / "contract/examples/studio-higgsfield.json"
        example = json.loads(fixture.read_text())
        ws = workspace.send_brief(self.store, self.pid, 2, "studio", "Un cadru de dimineață")
        call = example["proposal"]
        call["arguments"]["stage_id"] = ws["stages"][0]["id"]
        response = self.mac.post(f"/internal/projects/{self.pid}/codex-reply", json={
            "text": "Propunere", "reply_to": ws["messages"][-1]["id"], "revision": ws["revision"], "proposal": call})
        self.assertEqual(response.status_code, 200)
        job = self.ws()["generations"][0]
        self.assertEqual((job["status"], job["connector"]), ("permission", "higgsfield"))
        self.assertNotIn("estimated_credits", job)
        self.route = f"/api/projects/{self.pid}/generations/{job['id']}"
        self.post("quote", **example["quote"])
        self.post("submit", **example["submit"])
        self.download.side_effect = self.original_download
        data = self.files["png"]
        with patch.object(hf.socket, "getaddrinfo", return_value=[(2, 1, 6, "", ("1.2.3.4", 443))]), \
                patch.object(hf.socket, "create_connection") as connect, \
                patch.object(hf.ssl, "create_default_context") as tls, \
                patch.object(hf.http.client, "HTTPSConnection") as https:
            client = https.return_value
            response = client.getresponse.return_value
            response.status = 200
            response.read.side_effect = io.BytesIO(data).read
            response.getheader.return_value = str(len(data) + 1)
            self.post("check", 503, **example["check"])
            self.assertEqual(self.ws()["assets"], [])
            response.read.side_effect = io.BytesIO(data).read
            response.getheader.return_value = str(len(data))
            result = self.post("check", **example["check"])
            connect.assert_called_with(("1.2.3.4", 443), timeout=45)
            self.assertEqual(tls.return_value.wrap_socket.call_args.kwargs["server_hostname"], "media.example.invalid")
            client.request.assert_called_with("GET", "/temporary?private=1")
        self.assertEqual(self.count("create"), 1)
        self.assertEqual(result["generations"][0]["status"], "completed")
        self.assertEqual(result["stages"][0]["asset_ids"], [result["assets"][0]["id"]])
        self.assertIsNone(result["stages"][0]["approved_asset_id"])

    def test_scoped_connection_restart_and_account_change(self):
        web = self.client(False)
        self.assertEqual(web.get("/api/higgsfield").status_code, 404)
        self.assertEqual(web.post("/api/higgsfield/connect").status_code, 404)
        self.assertNotIn(self.user, self.mac.get("/api/higgsfield").text)
        self.assertNotIn(self.user, (self.store.root / ".higgsfield").read_text())
        self.propose()
        self.assertEqual(web.post(self.route + "/higgsfield/quote", json={"revision": 4}).status_code, 404)
        self.post("quote")
        self.mac = self.client()
        self.assertEqual(self.mac.get("/api/higgsfield").json()["state"], "linked")
        self.user = "second@example.invalid"
        self.post("submit", 503, credits=3)
        self.assertEqual(self.mac.post("/api/higgsfield/disconnect").json()["state"], "off")
        self.mac.post("/api/higgsfield/connect")
        self.post("submit", 503, credits=3)
        self.assertEqual(self.count("create"), 0)

    def test_group_one_approval_four_results_and_no_replay(self):
        example = json.loads((Path(__file__).resolve().parents[1] / "contract/examples/studio-higgsfield.json").read_text())
        self.propose()
        self.assertEqual(self.post("estimate", **example["estimate"])["totals"], example["totals"])
        self.assertNotIn("Dimineață", str(self.calls))
        self.post("generate", 422, count=5, credits=15)
        self.post("generate", 422, count=4, credits=3)
        self.assertEqual(self.count("create"), 0)
        original = self.cli
        def cli(*args, **kwargs):
            if args[:2] == ("generate", "create"):
                self.receipt = str(uuid4())
            return original(*args, **kwargs)
        with patch.object(hf, "_cli", side_effect=cli):
            jobs = self.post("generate", **example["generate"])["generations"]
        self.assertEqual([j["position"] for j in jobs], [1, 2, 3, 4])
        self.assertEqual({j["group_id"] for j in jobs}, {self.gid})
        self.assertEqual({j["budget_credits"] for j in jobs}, {12})
        self.assertEqual(len({j["provider_job_id"] for j in jobs}), 4)
        self.post("generate", 409, **example["generate"])
        self.mac = self.client()
        for index, job in enumerate(reversed(jobs)):
            self.receipt = job["provider_job_id"]
            self.route = f"/api/projects/{self.pid}/generations/{job['id']}"
            result = self.post("check")
            if index == 0:
                first = result["assets"][0]["id"]
                workspace.stage_action(self.store, self.pid, result["revision"], result["stages"][0]["id"],
                                       "select_image", first)
        self.assertEqual(self.count("create"), 4)
        self.assertEqual(len(self.ws()["assets"]), 4)
        self.assertEqual(self.ws()["stages"][0]["approved_asset_id"], first)
        self.assertEqual(len(self.ws()["stages"][0]["asset_ids"]), 4)

    def test_portrait_outfit_and_sheet_bind_the_actual_approved_images_in_order(self):
        fixture = Path(__file__).parents[1] / "contract/examples/brief-studio.json"
        sample = json.loads(fixture.read_text())
        path = f"/internal/projects/{self.pid}/codex-reply"

        def request(text, proposal, status=200):
            ws = workspace.send_brief(self.store, self.pid, self.ws()["revision"], "studio", text)
            response = self.mac.post(path, json={"revision": ws["revision"], "reply_to": ws["messages"][-1]["id"],
                                                 "proposal": proposal, "text": "Propunere"})
            self.assertEqual(response.status_code, status, response.text[:100])
            return self.ws()["generations"][-1]

        def approve(index, handle):
            aid = self.asset("png")
            ws = workspace.name_image(self.store, self.pid, self.ws()["revision"], aid, handle)
            stage = ws["stages"][index]["id"]
            for action in ("propose", "approve"):
                ws = workspace.stage_action(self.store, self.pid, ws["revision"], stage, action, aid)
            return aid

        request("Da", sample["accepted_idea"])
        face = approve(0, "suzi")
        outfit_spec = sample["outfit"] | {"stage_id": self.ws()["stages"][1]["id"]}
        outfit_job = request("Pregătește 3 imagini pentru etapa curentă.",
                             {"tool": "propose_generation", "arguments": outfit_spec})
        self.assertEqual((outfit_job["resolution"], outfit_job["model"], outfit_job["suggested_count"]),
                         ("2k", "nano_banana_3", 3))
        self.assertIn("flat lay", outfit_job["prompt"])
        outfit = approve(1, "outfit1")
        spec = sample["sheet"] | {"stage_id": self.ws()["stages"][2]["id"]}
        refs = [{"asset_id": face, "role": "identity"}, {"asset_id": outfit, "role": "outfit"}]
        text = "Character sheet @suzi cu @outfit1"
        for bad in ({"kind": "frame"}, {"references": refs[::-1]},
                    {"references": [refs[0], refs[1] | {"asset_id": face}]},
                    {"references": [refs[0] | {"asset_id": outfit}, refs[1] | {"asset_id": face}]}):
            request(text, {"tool": "propose_generation", "arguments": spec | bad}, 422)
        job = request(text, {"tool": "propose_generation", "arguments": spec | {"references": []}})
        self.assertEqual(job["references"], refs)
        self.assertEqual((job["aspect"], job["resolution"], job["model"]), ("16:9", "4k", "nano_banana_3"))
        self.assertIn("exactly three panels", job["prompt"])
        self.assertIn("same uniform light grey studio background in all three panels", job["prompt"])
        self.assertIn("no texture, gradients, scenery, props or visual effects", job["prompt"])
        self.route = f"/api/projects/{self.pid}/generations/{job['id']}"
        self.post("estimate")
        self.assertFalse(self.uploaded)
        self.post("generate", count=1, credits=3)
        self.assertEqual(len(self.uploaded), 2)
        self.assertEqual(self.count("create"), 1)
        for args in self.calls:
            if args[:2] in (("generate", "cost"), ("generate", "create")):
                self.assertEqual(args[args.index("--resolution") + 1], "4k")
                self.assertEqual(args[args.index("--batch-size") + 1], "1")
                if args[1] == "create":
                    self.assertEqual(args[args.index("--prompt") + 1], job["prompt"])
                    self.assertEqual([args[i+1] for i, a in enumerate(args) if a == "--image-references"], self.uploaded)

    def test_direct_video_keeps_selected_references_and_retires_only_the_unsent_still(self):
        sample = json.loads((Path(__file__).parents[1] / "contract/examples/studio-optional.json").read_text())
        base = f"/internal/projects/{self.pid}/codex-"

        def send(text, target=None):
            ws = workspace.send_brief(self.store, self.pid, self.ws()["revision"], "studio", text, stage_id=target)
            return {"revision": ws["revision"], "reply_to": ws["messages"][-1]["id"]}

        def commit(context, proposal):
            response = self.mac.post(base + "reply", json=context | {"proposal": proposal, "text": "Propunere"})
            self.assertEqual(response.status_code, 200, response.text)

        kinds = ["portrait", "outfit", "character", "location", "anchor", "video"]
        commit(send("Plan nou"), {"tool": "reply_brief", "arguments": {"steps": kinds, "stage_kinds": kinds}})
        ids = [s["id"] for s in self.ws()["stages"]]
        for i in range(4):
            asset = self.asset("png")
            for action in ("propose", "select_image"):
                workspace.stage_action(self.store, self.pid, self.ws()["revision"], ids[i], action, asset)
        anchors = self.ws()["stages"][:4]
        spec = sample["proposal"]["arguments"]
        spec["stage_id"] = ids[-1]
        for ref, choice in zip(spec["references"], anchors[2:], strict=True):
            ref["asset_id"] = choice["approved_asset_id"]
        commit(send("Cadru de început"), {"tool": "propose_generation", "arguments": {
            "stage_id": ids[4], "kind": "anchor", "prompt": "Terrace", "aspect": "9:16",
            "estimated_credits": 0, "references": spec["references"]}})
        context = send(sample["request"], ids[4])
        before = self.ws()
        def check(args):
            return self.mac.post(base + "tool", json=context | {
                "call": {"tool": "propose_generation", "arguments": args}})

        self.assertEqual(check(spec | {"duration_s": 2}).json()["error"]["code"], "VIDEO_DURATION")
        self.assertEqual(check(spec).json(), {"staged": True})
        self.assertEqual(self.ws(), before)
        # Older threads may still target the previous stage and omit the references.
        commit(context, sample["proposal"] | {"arguments": spec | {"stage_id": ids[4], "references": []}})
        ws = self.ws()
        self.assertEqual(ws["stages"][:4], anchors)
        self.assertEqual(ws["assets"], before["assets"])
        self.assertTrue(ws["stages"][4]["skipped"])
        still, job = ws["generations"]
        self.assertEqual(still["status"], "superseded")
        self.assertEqual((job["stage_id"], job["mode"], job["references"], job["status"]),
                         (ids[5], "omni_reference", spec["references"], "permission"))
        self.assertEqual(self.count("create"), 0)
        self.assertFalse(self.uploaded)
        self.route = f"/api/projects/{self.pid}/generations/{job['id']}"
        self.post("estimate")
        self.assertFalse(self.uploaded)
        self.post("generate", count=1, credits=3)
        args, = [c for c in self.calls if c[:2] == ("generate", "create")]
        self.assertNotIn("--start-image", args)
        self.assertEqual(args.count("--image-references"), 2)
        self.assertEqual(args[args.index("--mode") + 1], "omni_reference")
        self.assertEqual(args[args.index("--duration") + 1], "5")

    def test_named_character_sheet_cannot_lose_its_identity(self):
        image, other = self.asset("png"), self.asset("png")
        ws = workspace.name_image(self.store, self.pid, self.ws()["revision"], image, "suzi")
        ws = workspace.send_brief(self.store, self.pid, ws["revision"], "studio", "Character sheet @suzi")
        args = {"stage_id": ws["stages"][0]["id"], "kind": "character", "aspect": "16:9",
                "estimated_credits": 0, "prompt": "Aceeași persoană, profil"}
        request = {"revision": ws["revision"], "reply_to": ws["messages"][-1]["id"], "text": "Propunere",
                   "proposal": {"tool": "propose_generation", "arguments": args}}
        path = f"/internal/projects/{self.pid}/codex-reply"
        args["references"] = [{"role": "identity", "asset_id": other}]
        self.assertEqual(self.mac.post(path, json=request).status_code, 422)
        del args["references"]
        self.assertEqual(self.mac.post(path, json=request).status_code, 200)
        self.assertEqual(self.ws()["generations"][0]["references"], [{"asset_id": image, "role": "identity"}])
        self.assertIn("uniform light grey studio background", self.ws()["generations"][0]["prompt"])
        self.assertFalse(self.uploaded)

    def test_group_uses_one_transfer_stops_on_increase_or_lost_receipt(self):
        self.propose(references=[{"asset_id": self.asset("png"), "role": "identity"}])
        self.post("estimate")
        self.assertFalse(self.uploaded)
        self.price = 4
        job = self.post("generate", credits=12, count=4)["generations"][0]
        self.assertEqual((job["status"], job["estimated_credits"]), ("quoted", 16))
        self.assertEqual(self.count("create"), 0)
        with patch.object(hf, "_price", side_effect=[4, 5]):
            self.post("submit", 503, credits=16)
        self.assertEqual(len(self.uploaded), 1)
        self.assertEqual(self.count("create"), 1)
        self.assertEqual([j["status"] for j in self.ws()["generations"]], ["running", "failed", "failed", "failed"])
        self.propose()
        self.post("estimate")
        def lose(*args, **kwargs):
            if args[:2] == ("generate", "create"):
                raise hf._error()
            return self.cli(*args, **kwargs)
        with patch.object(hf, "_cli", side_effect=lose):
            self.post("generate", 503, credits=8, count=2)
        self.assertEqual([j["status"] for j in self.ws()["generations"][-2:]], ["claimed", "failed"])
        self.post("generate", 409, credits=8, count=2)

    def test_resume_only_receipts_and_recover_transient_read(self):
        self.propose()
        self.post("estimate")
        self.post("generate", credits=3, count=1)
        provider = hf.Higgsfield(self.store)
        with patch.object(provider, "_monitor") as monitor:
            provider.resume()
            monitor.assert_called_once_with(self.pid, self.gid)
        calls = 0
        def once(*args, **kwargs):
            nonlocal calls
            if args[:2] == ("generate", "get"):
                calls += 1
                if calls == 1:
                    raise hf._error()
            return self.cli(*args, **kwargs)
        with patch.object(hf, "_cli", side_effect=once), patch.object(provider.stop, "wait", side_effect=[False, False, True]):
            self.original_watch(provider, self.pid, self.gid, provider.stop)
        self.assertEqual((calls, self.count("create")), (2, 1))
        self.assertEqual(self.ws()["generations"][0]["status"], "completed")

    def test_external_proposal_requires_fresh_approval_on_mac(self):
        ws = workspace.send_brief(self.store, self.pid, 2, "studio", "O imagine")
        ws = studio.propose(self.store, self.pid, ws["revision"], ws["stages"][0]["id"],
                            ws["messages"][-1]["id"], "frame", "Un nor", 7, [], aspect="16:9")
        gid = ws["generations"][0]["id"]
        self.route = f"/api/projects/{self.pid}/generations/{gid}"
        studio.decide(self.store, self.pid, ws["revision"], gid, "approve")
        job = self.post("quote")["generations"][0]
        self.assertEqual((job["connector"], job["status"], job["estimated_credits"]), ("higgsfield", "quoted", 3))
        self.assertNotIn("approval_revision", job)
        with self.assertRaises(ProjectError):
            studio._claim(self.store, self.pid, self.ws()["revision"], gid, 3)
        studio.decide(self.store, self.pid, self.ws()["revision"], gid, "decline")
        self.post("submit", 409, credits=3)
        self.assertEqual(self.count("create"), 0)

    def test_refusing_transfer_and_stale_price_never_send_data_or_spend(self):
        self.propose(references=[{"asset_id": self.asset("png"), "role": "style"}])
        studio.decide(self.store, self.pid, self.ws()["revision"], self.gid, "decline")
        self.post("quote", 409)
        self.assertFalse(self.uploaded)
        self.assertEqual(self.count("cost"), 0)
        self.propose()
        revision = self.post("quote")["revision"]
        workspace.send_brief(self.store, self.pid, revision, "studio", "Altă idee")
        self.post("submit", 422, revision=revision, credits=3)
        self.assertEqual(self.count("create"), 0)

    def test_video_uses_exact_approved_references_and_binds_one_variant(self):
        self.output, self.model = "mp4", "seedance_2_5"
        photo, video, audio = (self.asset(ext) for ext in ("png", "mp4", "wav"))
        refs = [{"asset_id": identifier, "role": role}
                for identifier, role in [(photo, "opening"), (video, "motion"), (audio, "sound"), (photo, "ending")]]
        self.propose("video", duration_s=5, references=refs, generate_audio=True)
        self.assertEqual(self.uploaded, [])
        self.post("submit", 409, credits=3)
        self.post("quote", 422, path="/tmp/other")
        self.assertEqual(self.uploaded, [])
        quoted = self.post("quote")
        self.assertEqual(len(self.uploaded), 3)
        self.assertFalse(any(identifier in str(quoted) for identifier in self.uploaded))
        self.post("quote", 422)
        self.post("submit", 422, credits=2)
        self.assertEqual(self.count("create"), 0)
        self.price = 6
        changed = self.post("submit", credits=3)["generations"][0]
        self.assertTrue(changed["price_changed"])
        self.assertEqual(self.count("create"), 0)
        running = self.post("submit", credits=6)
        self.assertEqual(running["generations"][0]["provider_job_id"], self.receipt)
        self.assertEqual(self.count("create"), 1)
        with self.assertRaises(ProjectError):
            studio.report(self.store, self.pid, running["revision"], self.gid, "failed", self.receipt)
        with self.assertRaises(ProjectError):
            studio.complete(self.store, self.pid, running["revision"], self.gid, self.receipt)
        self.post("submit", 409, credits=6)
        self.mac = self.client()
        self.status = "running"
        self.assertEqual(self.post("check"), running)
        self.status = "completed"
        ws = self.post("check")
        job = ws["generations"][0]
        asset = ws["assets"][-1]
        self.assertEqual((job["status"], job["confirmed_credits"]), ("completed", 6))
        self.assertEqual((asset["role"], asset["generation_id"], asset["ai_label"]), ("variant", self.gid, True))
        self.assertEqual(ws["stages"][0]["asset_ids"], [asset["id"]])
        self.assertIsNone(ws["stages"][0]["approved_asset_id"])
        self.assertIsNone(ws["primary_asset_id"])
        self.post("check", 409)
        self.assertEqual(self.count("create"), 1)
        calls = [args[2:] for args in self.calls if args[:2] in (("generate", "create"), ("generate", "cost"))]
        self.assertTrue(all(call == calls[0] for call in calls))
        self.assertEqual(calls[0][-8:], ("--start-image", self.uploaded[0], "--video-references", self.uploaded[1],
                                         "--audio-references", self.uploaded[2], "--end-image", self.uploaded[0]))
        self.assertIn("omni_reference", calls[0])
        self.assertIn("480p", calls[0])
        self.assertNotIn("temporary", (self.store.root / self.pid / "project.json").read_text())

    def test_voice_preset_and_no_model_supplied_identity(self):
        self.model, self.output = "elevenlabs_v4", "wav"
        self.propose("voice", voice_id="private")
        self.post("quote", 422, voice_id="private")
        self.post("quote", 422)
        self.assertEqual(self.mac.post("/api/higgsfield/voices").json(), [{"id": "test-preset", "name": "Test"}])
        ws = self.generate(voice_id="test-preset")
        asset = ws["assets"][-1]
        self.assertEqual((asset["role"], asset["kind"], asset["ai_label"]), ("reference", "audio", True))
        created = next(args for args in self.calls if args[:2] == ("generate", "create"))
        self.assertEqual(json.loads(created[-1]), [{"voice_id": "test-preset", "voice_type": "preset", "text": "Dimineață"}])

    def test_one_claim_for_two_concurrent_approvals(self):
        self.propose("portrait")
        self.model = "text2image_soul_v2"
        revision = self.post("quote")["revision"]
        barrier = Barrier(2)
        def price(_):
            barrier.wait(timeout=3)
            return 3
        with patch.object(hf, "_price", side_effect=price), ThreadPoolExecutor(max_workers=2) as pool:
            def send():
                return self.mac.post(self.route + "/higgsfield/submit", json={"revision": revision, "credits": 3})
            responses = [pool.submit(send) for _ in range(2)]
            self.assertEqual(sorted(r.result().status_code for r in responses), [200, 409])
        self.assertEqual(self.count("create"), 1)
        self.assertEqual(self.post("check")["assets"][0]["kind"], "image")

    def test_discard_wrong_model_wrong_media_and_superseded_job(self):
        self.propose()
        self.post("quote")
        self.scope = str(uuid4())
        self.post("submit", 503, credits=3)
        self.assertEqual(self.count("create"), 0)
        self.scope = self.original_scope
        self.post("submit", credits=3)
        self.model = "other"
        self.post("check", 503)
        self.download.assert_not_called()
        self.model, self.output = "nano_banana_3", "wav"
        self.post("check", 503)
        ws = self.ws()
        self.assertEqual(ws["assets"], [])
        workspace.stage_action(self.store, self.pid, ws["revision"], ws["stages"][0]["id"],
                               "revise", feedback="Altă idee")
        self.post("check", 409)
        self.assertEqual(self.ws()["generations"][0]["status"], "superseded")
        self.assertEqual(self.ws()["assets"], [])

    def test_failed_quote_does_not_create_or_repeat(self):
        self.propose()
        self.price = -1
        self.post("quote", 503)
        self.post("quote", 409)
        self.assertEqual(self.count("cost"), 1)
        self.assertEqual(self.count("create"), 0)
        self.assertEqual(self.ws()["generations"][0]["status"], "failed")

    def test_watcher_finishes_without_any_second_submission(self):
        self.propose()
        self.post("quote")
        self.post("submit", credits=3)
        provider = hf.Higgsfield(self.store)
        stop = Event()
        with patch.object(stop, "wait", return_value=False):
            self.original_watch(provider, self.pid, self.gid, stop)
        self.assertEqual(self.ws()["generations"][0]["status"], "completed")
        self.assertEqual(self.count("create"), 1)
        self.assertEqual(self.count("get"), 1)

    def test_result_download_rejects_non_https_and_local_hosts(self):
        with patch.object(hf.socket, "getaddrinfo", return_value=[(2, 1, 6, "", ("127.0.0.1", 443))]), \
                patch.object(hf.socket, "create_connection") as connect:
            for url in ("file:///etc/hosts", "http://example.invalid", "https://example.invalid:8000/",
                        "https://localhost/", "https://name@example.invalid/file"):
                with self.assertRaises(ProjectError):
                    self.original_download(url, self.store.root / "sample")
            connect.assert_not_called()
