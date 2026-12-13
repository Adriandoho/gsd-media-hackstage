"""Use synthetic media and scripted model replies. No paid calls or model weights."""

import hashlib
import json
import subprocess
import unittest
import wave
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .analysis import analyze
from .editing import first_edit
from .editorial import candidates, prepare, propose
from .projects import ProjectError, ProjectStore


def word(start, end, text):
    return {"start": start, "end": end, "text": text}


WORDS = [word(0, .4, "Așa"), word(.4, 1, "merge."), word(3, 3.4, "AŞA"),
         word(3.4, 4, "merge!"), word(6, 6.5, "Gata.")]


def finding(event, action, ticks, **changes):
    return {"id": event, "action": action, "ticks": ticks, "visual": "Ecran verde.",
            "audio": "Aceeași replică.", "reason": "Demonstrația urmează primei replici.",
            "doubt": "", **changes}


class CandidateTests(unittest.TestCase):
    def test_exact_gap_threshold(self):
        words = [word(0, .8, "Un"), word(1.4, 2, "ceas")]
        self.assertEqual(candidates(words, 2, [0] * 100)[0]["spans"], [[.8, 1.4]])
        words[1]["start"] = 1.399999
        self.assertEqual(candidates(words, 2, [0] * 100), [])

    def test_longest_repeat_and_edges_without_transcript_changes(self):
        levels = [0] * 325
        levels[143:154] = [.5] * 11  # Speech begins at 2.86, not the ASR estimate of 3.
        original = deepcopy(WORDS)
        repeat, gap, last = candidates(WORDS, 6.5, levels)
        self.assertEqual(repeat["spans"], [[0, 1], [2.82, 4]])
        self.assertEqual(gap["spans"], [[1, 2.82]])
        self.assertEqual(last["spans"], [[4, 6]])
        self.assertEqual(WORDS, original)

    def test_sound_in_a_gap_and_no_words(self):
        self.assertEqual(candidates([], 10, [0] * 500), [])
        self.assertEqual(candidates([], 10, []), [])
        _, gap, last = candidates(WORDS, 6.5, [.1] * 325)
        self.assertEqual(gap["choices"], ["keep", "ask"])
        self.assertIsNone(last["quiet"])
        levels = [0] * 325
        levels[100] = .2
        self.assertLessEqual(candidates(WORDS, 6.5, levels)[1]["quiet"][1], 2)

    def test_removing_a_take_cannot_swallow_a_separate_pause(self):
        words = [word(0, .3, "Așa"), word(1.2, 1.5, "merge."),
                 word(1.5, 1.7, "Așa"), word(1.7, 2, "merge.")]
        repeat, gap = candidates(words, 2, [0] * 100)
        self.assertEqual(gap["spans"], [[.3, 1.2]])
        self.assertEqual(repeat["choices"], ["keep", "remove_second", "ask"])

    def test_restart_filler_and_intentional_emphasis_have_no_default_action(self):
        words = [word(0, .2, "Po-"), word(.2, .5, "Pot"), word(.5, .9, "ăă,"),
                 word(.9, 1.2, "foarte,"), word(1.2, 1.6, "foarte!")]
        events = candidates(words, 1.6, [1] * 80)
        self.assertEqual([e["kind"] for e in events], ["hesitation", "hesitation", "repeat"])
        for event in events:
            self.assertNotIn("action", event)
            self.assertIn("keep", event["choices"])

    def test_text_modes(self):
        for mode, kind in (("literal", "literal"), ("editorial", "pitch")):
            items = candidates(WORDS, 6.5, [0] * 325, mode)
            phrases = [e for e in items if e["kind"] == kind]
            self.assertEqual([e["text"] for e in phrases], ["Așa merge.", "AŞA merge!", "Gata."])
        for mode, line in (("literal", (1, 2, "Text")), ("none", (1, 2, "Text")),
                           ("editorial", (1, 7, "Text")), ("editorial", (0, 1, "  ")),
                           ("editorial", (0, .001, "Text"))):
            with self.subTest(line=line, mode=mode), self.assertRaises(ValueError):
                candidates(WORDS, 6.5, [0] * 325, mode, [line])


class ReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.source = cls.root / "sample.mp4"
        # A visible flash in the first of two silent gaps. The second take starts
        # 140 ms earlier than its transcript. Test the real 20 ms measurements.
        subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=black:s=320x180:r=30:d=6.5",
            "-f", "lavfi", "-i",
            "aevalsrc='0.1*sin(880*PI*t)*(lt(t,1)+between(t,2.86,4)+gte(t,6))':s=16000:d=6.5",
            "-vf", "drawbox=color=white:t=fill:enable='between(t,1.9,2.4)'",
            "-c:v", "libx264", "-c:a", "aac", str(cls.source),
        ], check=True)

    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = ProjectStore(temp.name)
        self.create(self.source, WORDS)

    def create(self, source, words):
        with source.open("rb") as file:
            upload = self.store.import_file(file, analyze=lambda *a: analyze(
                *a, recognize=lambda *_: deepcopy(words)))
        self.pid = upload["project_id"]
        first_edit(self.store, self.pid, upload["asset_id"], "original")
        self.store.approve(self.pid, 1, True, "Test")
        self.directory = self.store.root / self.pid

    def fingerprint(self):
        return {p.name: hashlib.sha256(p.read_bytes()).digest()
                for p in (self.directory / "project.json", self.directory / "source.mp4",
                          self.directory / "analysis/index.json")}

    def packet(self, *args):
        self.request = prepare(self.store, self.pid, *args)
        self.packet_dir = self.request.parent
        data = json.loads(self.request.read_text())
        self.reply = {"review_id": data["review_id"], "findings": [
            finding(1, "remove_second", [30, 210]), finding(2, "keep", [120]),
            finding(3, "shorten", [300], trim=[4.3, 5.7])]}
        return data

    def proposal(self):
        path = propose(self.store, self.pid, self.reply)
        return json.loads(path.read_text())

    def test_timing_and_source_integrity(self):
        before = self.fingerprint()
        packet = self.packet()
        frames = packet["frames"]
        self.assertEqual([f["tick"] for f in frames], list(range(0, 390, 6)))
        with wave.open(str(self.packet_dir / packet["audio"])) as track:
            self.assertEqual(track.getframerate(), 16000)
            self.assertEqual(track.getnframes(), 104000)
        for i in (18, 19, 20, 25, 50):
            pixel = subprocess.check_output([
                "ffmpeg", "-v", "error", "-i", str(self.packet_dir / frames[i]["image"]),
                "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"])
            self.assertEqual(pixel[0] > 128, i in (19, 20))
        report = self.proposal()
        self.assertEqual(report["asset_id"], self.store.upload(self.pid)["asset_id"])
        self.assertEqual(report["status"], "needs_creator_review")
        self.assertTrue(report["ai_label"])
        self.assertEqual(report["base_version"], 1)
        self.assertEqual(report["findings"][0]["proposed_cut"], [2.82, 4])
        self.assertNotIn("proposed_cut", report["findings"][1])
        self.assertEqual(report["findings"][2]["proposed_cut"], [4.3, 5.7])
        self.assertEqual(self.fingerprint(), before)

    def test_no_images_means_ask(self):
        self.packet()
        self.reply["findings"] = [finding(i, "ask", [], visual="", doubt="Nu văd cadrul.")
                                  for i in range(1, 4)]
        self.assertTrue(all("proposed_cut" not in e for e in self.proposal()["findings"]))

    def test_reject_incomplete_invented_or_unsafe_decisions(self):
        before = self.fingerprint()
        self.packet()
        for i, patch_data in [
            (0, {"ticks": [30]}), (0, {"ticks": [31, 210]}), (0, {"visual": ""}),
            (0, {"audio": " "}), (0, {"doubt": "Posibil accent retoric"}),
            (0, {"action": "ask"}), (0, {"id": 2}), (0, {"approved": True}),
            (0, {"action": "shorten"}), (1, {"alternative": "Alt text"}),
            (1, {"trim": [1.8, 2.1]}), (2, {"trim": [4, 6]}), (2, {"trim": [5, 4.5]}),
            (2, {"trim": [4.2, 4.7]}), (2, {"trim": [4.8, float("nan")]}),
        ]:
            reply = deepcopy(self.reply)
            reply["findings"][i].update(patch_data)
            with self.subTest(change=patch_data), self.assertRaises(ValueError):
                propose(self.store, self.pid, reply)
        for reply in (self.reply | {"findings": []}, self.reply | {"review_id": "../outside"}):
            with self.assertRaises(ValueError):
                propose(self.store, self.pid, reply)
        self.assertEqual(list(self.packet_dir.glob("proposal-*")), [])
        self.assertEqual(self.fingerprint(), before)

    def test_conflict_and_editorial_suggestion_are_private(self):
        before = self.fingerprint()
        self.packet("editorial", [(1.8, 2.4, "Ecran albastru")])
        self.reply["findings"][-1]["id"] = 4
        self.reply["findings"].append(finding(3, "conflict", [120], visual="Ecran alb."))
        conflict = self.proposal()["findings"][2]
        self.assertEqual(conflict["text"], "Ecran albastru")
        self.assertNotIn("proposed_cut", conflict)
        packet = self.packet("editorial")
        self.reply["findings"] = [
            (finding(e["id"], "suggest", [12], alternative="Cum funcționează?")
             if e["kind"] == "pitch" and e["spans"][0][0] == 0
             else finding(e["id"], "ask", [], doubt="Verifică contextul."))
            for e in packet["events"]]
        self.assertIn("Cum funcționează?", str(self.proposal()))
        self.assertEqual(self.fingerprint(), before)

    def test_silent_video_and_missing_transcript(self):
        silent = self.root / "silent.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.source), "-an", "-c:v", "copy",
                        str(silent)], check=True)
        self.create(silent, [])
        empty = self.packet()
        self.assertEqual(empty["events"], [])
        self.assertIsNone(empty["audio"])
        self.assertEqual(empty["frames"], [])
        packet = self.packet("editorial", [(1.9, 2.4, "Alb")])
        self.assertIsNone(packet["audio"])
        self.reply["findings"] = [finding(1, "match", [120], audio="", visual="Alb.")]
        self.assertEqual(self.proposal()["findings"][0]["action"], "match")

    def test_missing_evidence_and_stale_review(self):
        packet = self.packet()
        (self.packet_dir / packet["frames"][0]["image"]).unlink()
        with self.assertRaises(ValueError):
            self.proposal()
        self.packet()
        self.store.revise(self.pid, 1, {"zooms": []})
        before = self.fingerprint()
        with self.assertRaises(ProjectError) as error:
            self.proposal()
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(self.fingerprint(), before)
        self.assertEqual(self.store.project(self.pid)["approved_version"], 1)
        self.assertEqual(list(self.packet_dir.glob("proposal-*")), [])

    def test_failed_or_superseded_preparation_leaves_no_packet(self):
        folder = self.directory / "analysis"
        before = self.fingerprint()
        entries = set(folder.iterdir())
        with patch("engine.editorial.review_media", side_effect=ValueError("decoder failed")):
            with self.assertRaises(ValueError):
                self.packet()
        self.assertEqual(self.fingerprint(), before)

        def revision(*args):
            self.store.revise(self.pid, 1, {"zooms": []})
            return [], None

        with patch("engine.editorial.review_media", side_effect=revision):
            with self.assertRaises(ProjectError) as error:
                self.packet()
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(set(folder.iterdir()), entries)
