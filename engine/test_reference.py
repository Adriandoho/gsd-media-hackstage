"""Synthetic reference clips and in-memory project data only."""

import json
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from . import workspace
from .projects import ProjectError, ProjectStore
from .reference import HEIGHT, HZ, WIDTH, _displacement, _timing, analyze_references


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = ProjectStore(self.root / "projects")
        self.ws = workspace.create_workspace(self.store)
        self.pid = self.ws["project_id"]

    def add(self, name, expression, role="reference"):
        path = self.root / name
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", expression,
                        "-frames:v", "1" if name.endswith(".png") else "120", path], check=True)
        with path.open("rb") as stream:
            self.ws = workspace.add_asset(self.store, self.pid, self.ws["revision"], role, stream,
                                           path.stat().st_size, name)
        return self.ws["assets"][-1]["id"]

    def test_multiple_visuals_compare_against_the_original_without_project_changes(self):
        still = self.add("private.png", "color=red:s=64x64", "reference")
        before = analyze_references(self.store, self.pid, [still])
        self.assertIsNone(before["source"])
        self.assertIsNone(before["references"][0]["suggested_grade"])
        self.assertNotIn("cut_times_s", before["references"][0])
        clip = self.add("private.mp4", "color=red:s=64x64:r=30:d=0.4[a];"
                        "color=blue:s=64x64:r=30:d=0.8[b];[a][b]concat=n=2:v=1:a=0")
        source = self.add("master.mp4", "color=blue:s=64x64:r=30:d=1.2", "source")
        snapshot = self.store.root / self.pid / "project.json"
        original = snapshot.read_bytes()
        result = analyze_references(self.store, self.pid, [clip, still])
        self.assertEqual(snapshot.read_bytes(), original)
        self.assertNotIn("private", json.dumps(result, allow_nan=False))
        self.assertEqual(result["source"]["asset_id"], source)
        self.assertEqual(result["source"]["cut_times_s"], [])
        video, photo = result["references"]
        self.assertEqual([video["alias"], photo["alias"]], ["@Video1", "@Image1"])
        self.assertEqual(video["cut_times_s"], [0.4])
        self.assertEqual(video["shot_lengths_s"], [0.4, 0.8])
        self.assertEqual(video["avg_shot_s"], 0.6)
        self.assertEqual(video["motion"]["peaks_s"], [])
        self.assertEqual(photo["suggested_grade"]["warmth"], 0.5)
        self.assertEqual(photo["suggested_grade"]["contrast"], 1.0)

    def test_movement_and_one_sample_flash_are_not_edits(self):
        frames = np.zeros((HZ, 80, 3), dtype=np.uint8)
        frames[3] = 255
        frames[8:, :6] = 255
        timing = _timing(frames, 1)
        self.assertEqual(timing["cut_times_s"], [])
        self.assertEqual(timing["motion"]["peaks_s"], [round(8 / HZ, 6)])

    def test_motion_direction_requires_visible_structure(self):
        pattern = np.random.default_rng(42).integers(0, 256, (HEIGHT, WIDTH, 3), dtype=np.uint8)
        shifted = np.roll(pattern, (-2, 3), axis=(0, 1))
        self.assertEqual(_displacement(pattern.reshape(-1, 3), shifted.reshape(-1, 3)),
                         {"dx_fraction": .0625, "dy_fraction": -.0625})
        flat = np.zeros_like(pattern).reshape(-1, 3)
        self.assertIsNone(_displacement(flat, flat))

    def test_rejects_nonvisual_or_unbound_references(self):
        audio = self.add("sound.wav", "sine=d=0.25")
        source = self.add("source.mp4", "color=black:s=64x64:d=0.2", "source")
        for ids in ([], [source], [audio], [audio, audio], ["../other.mp4"]):
            with self.subTest(ids=ids), self.assertRaises(ProjectError):
                analyze_references(self.store, self.pid, ids)
