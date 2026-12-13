"""Synthetic motion, transition, grade and pitch checks, independent of production media."""

import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from .render import FPS, RATE, probe, render, segment_length, validate


def effect(kind, at, duration):
    return {"kind": kind, "at": at, "duration": duration}


EDIT = {
    "ai_label": True, "look": "original", "aspect": "1:1",
    "segments": [{"src": "x", "in": 0, "out": 1, "speed": 2},
                 {"src": "x", "in": 1, "out": 1.5, "speed": 0.5},
                 {"src": "x", "in": 1.5, "out": 2.5, "speed": 1.2}],
    "captions": [], "zooms": [], "end_card": None, "broll": [], "music": None,
}


class EffectTests(unittest.TestCase):
    def test_edit_clock_and_invalid_parameters(self):
        plan = validate(EDIT, "x", 2.5)
        self.assertEqual(plan.cuts, [(0, 60), (60, 90), (90, 150)])
        self.assertEqual((plan.lengths, plan.frames), ([30, 60, 50], 140))
        self.assertEqual(segment_length(13, 14, 2), 1)
        for speed in [0, False, 0.49, 2.1, "1", float("nan")]:
            with self.subTest(speed=speed), self.assertRaises(ValueError):
                segment_length(0, 60, speed)
        for grade in [None, [], {"saturation": -1}, {"brightness": float("inf")}, {"contrast": True},
                      {"contrast": 1.6}, {"warmth": -1}, {"other": 1}]:
            with self.subTest(grade=grade), self.assertRaises(ValueError):
                validate(EDIT | {"grade": grade}, "x", 2.5)
        for entry in [None, effect("blur", 2.2, 0.2), effect("x", 0, 1),
                      effect("dip-black", 0, 1/FPS), effect("dissolve", 0, 0.2),
                      effect("fade-out", 0, 0.3) | {"extra": True}]:
            with self.subTest(effect=entry), self.assertRaises(ValueError):
                validate(EDIT | {"effects": [entry]}, "x", 2.5)

    def test_speed_dissolves_grade_and_pitch(self):
        with TemporaryDirectory() as tmp:
            src, dst = Path(tmp) / "in.mp4", Path(tmp) / "out.mp4"
            subprocess.run([
                "ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                "color=red:s=240x240:r=60:d=1[r];color=blue:s=240x240:r=60:d=0.5[b];"
                "color=yellow:s=240x240:r=60:d=1[y];[r][b][y]concat=n=3:v=1:a=0",
                "-f", "lavfi", "-i", f"sine=f=430:r={RATE}:d=2.5", "-c:a", "aac",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", str(FPS), src,
            ], check=True)
            edit = EDIT | {
                "effects": [effect("dissolve", 0.4, 0.2), effect("dissolve", 1.4, 0.2),
                            effect("dip-black", 0, 0.3), effect("dip-white", 0.7, 0.3),
                            effect("fade-in", 1.7, 0.2), effect("fade-out", 2, 0.2),
                            effect("monochrome", 1.1, 0.2), effect("blur", 0.2, 0.1),
                            effect("vignette", 1.4, 0.2)],
                "grade": {"brightness": 0.07, "contrast": 0.95, "saturation": 0.85, "warmth": 0.03},
            }
            render(edit, src, dst, "x")
            streams = {s["codec_type"]: s for s in probe(dst)}
            self.assertEqual(int(streams["video"]["nb_frames"]), 140)
            self.assertAlmostEqual(float(streams["audio"]["duration"]), 140/FPS, delta=0.002)
            raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", dst, "-an", "-vf",
                                           "crop=2:2:268:268", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"])
            frames = np.frombuffer(raw, dtype=np.uint8).reshape((140, 6))
            y, u = frames[:, 0], frames[:, 4]
            self.assertGreater(y[20], 90)  # Brighter than ungraded red (81).
            self.assertTrue(y[23] > y[30] > y[36])
            self.assertTrue(y[83] < y[90] < y[96])
            self.assertGreater(y[51], 230)
            for tick in (9, 102, 131):
                self.assertLess(y[tick], 21)
            self.assertGreater(y[132], 190)
            self.assertTrue(u[65] > 170 and u[78] > 170)
            self.assertAlmostEqual(int(u[66]), 128, delta=3)
            pcm = subprocess.check_output(["ffmpeg", "-v", "error", "-i", dst, "-vn", "-ac", "1",
                                           "-ar", str(RATE), "-f", "f32le", "-"])
            audio = np.frombuffer(pcm, dtype="<f4")
            for start in [0.1, 0.8, 1.8]:
                pos = round(start * RATE)
                spectrum = np.abs(np.fft.rfft(audio[pos:pos + RATE // 5]))
                self.assertAlmostEqual(np.argmax(spectrum) * 5, 430, delta=5)
