"""Contract checks and synthetic FFmpeg tests for project-bound visual and audio layers."""

import math
import subprocess
import unittest
from array import array
from pathlib import Path
from tempfile import TemporaryDirectory

from .render import EXAMPLE_LABEL, FPS, RATE, probe, render, validate


def edit(**changes):
    return {
        "ai_label": True, "look": "original", "aspect": "1:1",
        "segments": [{"src": "primary", "in": 0, "out": 0.6}],
        "captions": [], "zooms": [], "end_card": None, "broll": [], "music": None,
    } | changes


IMAGE = {"src": "image", "at": 0.1, "duration": 0.3}
VIDEO = {"src": "video", "at": 0.2, "duration": 0.2, "in": 0.1}
MUSIC = {"src": "audio", "volume_db": -6}
INFO = {
    "image": {"kind": "image", "duration_s": None},
    "video": {"kind": "video", "duration_s": 0.4},
    "audio": {"kind": "audio", "duration_s": 0.4},
}


class LayerValidationTests(unittest.TestCase):
    def test_intervals_use_the_edited_body_and_remaining_audio(self):
        plan = validate(edit(broll=[IMAGE, VIDEO], music=MUSIC | {"at": 0.2, "in": 0.1}),
                        "primary", 1, assets=INFO)
        self.assertEqual([(i.start, i.end, i.offset) for i in plan.broll], [(6, 24, 0), (12, 24, 6)])
        self.assertEqual((plan.music.start, plan.music.end, plan.music.offset), (12, 30, 6))
        plan = validate(edit(music=MUSIC | {"at": 0.5}, end_card={"text": "End", "duration": 0.2}),
                        "primary", 1, assets=INFO)
        self.assertEqual((plan.music.start, plan.music.end, plan.frames), (30, 36, 48))

    def test_unbound_or_wrong_media_never_become_inputs(self):
        for layer in ({"broll": [IMAGE]}, {"music": MUSIC}):
            for assets in (None, {}, {"image": "not metadata", "audio": {}}):
                with self.subTest(layer=layer, assets=assets), self.assertRaises(ValueError):
                    validate(edit(**layer), "primary", 1, assets=assets)
        for layer in ({"broll": [IMAGE | {"src": "audio"}]}, {"music": MUSIC | {"src": "video"}},
                      {"broll": [IMAGE | {"src": "../image.png"}]}, {"music": MUSIC | {"src": []}}):
            with self.subTest(layer=layer), self.assertRaises(ValueError):
                validate(edit(**layer), "primary", 1, assets=INFO)

    def test_invalid_visual_fields(self):
        for item in (None, "image", {}, {"src": "image", "at": 0}, IMAGE | {"duration": 0},
                     IMAGE | {"at": -1}, IMAGE | {"in": 1}, IMAGE | {"duration": 0.55},
                     IMAGE | {"position": "top;movie=test"}, IMAGE | {"position": ["top"]},
                     IMAGE | {"file": "x"}, IMAGE | {"at": True}, VIDEO | {"in": 0.25},
                     VIDEO | {"in": -0.1}, VIDEO | {"duration": float("inf")}):
            with self.subTest(item=item), self.assertRaises(ValueError):
                validate(edit(broll=[item]), "primary", 1, assets=INFO)

    def test_invalid_audio_fields(self):
        for item in ([], {"src": "audio"}, MUSIC | {"src": None}, MUSIC | {"extra": 0},
                     MUSIC | {"volume_db": "0dB"}, MUSIC | {"volume_db": float("nan")},
                     MUSIC | {"volume_db": False}, MUSIC | {"volume_db": -61},
                     MUSIC | {"volume_db": 0.01}, MUSIC | {"at": 0.6}, MUSIC | {"at": -1},
                     MUSIC | {"in": 0.4}, MUSIC | {"duration": None}, MUSIC | {"duration": 0},
                     MUSIC | {"duration": 0.5}, MUSIC | {"at": 0.5, "duration": 0.2}):
            with self.subTest(item=item), self.assertRaises(ValueError):
                validate(edit(music=item), "primary", 1, assets=INFO)


def ffmpeg(*args):
    return subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", *args], timeout=30)


def samples(path):
    return array("f", ffmpeg("-i", path, "-vn", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"))


def amplitude(sound, start, hz):
    # A window of 80 ms is an integral number of cycles for the test tones.
    offset = round(start * RATE)
    part = sound[offset:offset + round(0.08 * RATE)]
    return 2 * math.hypot(*(sum(value * f(2 * math.pi * hz * i / RATE) for i, value in enumerate(part))
                            for f in (math.sin, math.cos))) / len(part)


def colors(path, x, y):
    rgb = ffmpeg("-i", path, "-an", "-vf", f"crop=4:4:{x}:{y},format=rgb24", "-f", "rawvideo", "-")
    return [tuple(round(c / 255) for c in rgb[i:i+3]) for i in range(0, len(rgb), 48)]


def lettering(path, w, h, x, y):
    raw = ffmpeg("-i", path, "-an", "-vf", f"crop={w}:{h}:{x}:{y},format=gray", "-f", "rawvideo", "-")
    area = w * h
    return [sum(c > 190 for c in raw[i:i+area]) > 75 for i in range(0, len(raw), area)]


RED, BLUE, GREEN, WHITE, BLACK = (1, 0, 0), (0, 0, 1), (0, 1, 0), (1, 1, 1), (0, 0, 0)


class LayerRenderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.main = cls.root / "source.mp4"
        cls.silent = cls.root / "silent.mp4"
        cls.out = cls.root / "out.mp4"
        cls.assets = {
            "image": cls.root / "literal [a], 'b'.PNG",
            "video": cls.root / "cut.mp4",
            "audio": cls.root / "music.wav",
        }
        ffmpeg("-f", "lavfi", "-i", "color=red:s=160x160:r=60:d=0.6",
               "-f", "lavfi", "-i", "sine=f=450:r=48000:d=0.6",
               "-c:v", "libx264", "-c:a", "aac", cls.main)
        ffmpeg("-i", cls.main, "-c:v", "copy", "-an", cls.silent)
        ffmpeg("-f", "lavfi", "-i", "color=white:s=160x80", "-frames:v", "1", cls.assets["image"])
        ffmpeg("-f", "lavfi", "-i", "color=blue:s=80x80:r=30:d=0.4",
               "-f", "lavfi", "-i", "sine=f=1500:r=48000:d=0.4",
               "-vf", "drawbox=color=lime:t=fill:enable='gte(t,0.2)'",
               "-c:v", "libx264", "-c:a", "aac", cls.assets["video"])
        ffmpeg("-f", "lavfi", "-i",
               "aevalsrc='0.2*sin(2*PI*t*if(lt(t,0.2),600,1000))':s=48000:d=0.4", cls.assets["audio"])

    def draw(self, source=None, assets=None, quality="preview", **changes):
        render(edit(**changes), source or self.main, self.out, "primary", quality=quality,
               assets=self.assets if assets is None else assets)
        video, audio = probe(self.out)
        self.assertEqual(int(video["nb_frames"]), 36)
        self.assertAlmostEqual(float(audio["duration"]), 36 / FPS, delta=1 / FPS)

    def test_half_open_inserts_overlap_in_list_order_and_video_contributes_no_sound(self):
        self.draw(self.silent, broll=[IMAGE, VIDEO, IMAGE | {"at": 0.4, "duration": 0.1}])
        self.assertEqual(colors(self.out, 260, 260),
                         [RED]*6 + [WHITE]*6 + [BLUE]*6 + [GREEN]*6 + [WHITE]*6 + [RED]*6)
        self.assertEqual(colors(self.out, 260, 80),
                         [RED]*6 + [BLACK]*6 + [BLUE]*6 + [GREEN]*6 + [BLACK]*6 + [RED]*6)
        self.assertFalse(any(samples(self.out)))

    def test_all_inset_positions_and_scale(self):
        points = {"top-left": (100, 80), "top-right": (420, 80), "center": (260, 260),
                  "bottom-left": (100, 470), "bottom-right": (420, 470)}
        self.draw(broll=[IMAGE | {"at": i / 10, "duration": 0.1, "position": key}
                         for i, key in enumerate(points)])
        for i, (x, y) in enumerate(points.values()):
            with self.subTest(point=(x, y)):
                self.assertEqual(colors(self.out, x, y), [RED]*(6*i) + [WHITE]*6 + [RED]*(30-6*i))
        self.assertEqual(colors(self.out, 230, 80), [RED]*36)

    def test_captions_and_disclosure_cover_interrupted_native_mark_on_both_grids(self):
        marked = self.root / "labelled.mp4"
        ffmpeg("-f", "lavfi", "-i", "color=red:s=360x640:r=60:d=0.6",
               "-vf", EXAMPLE_LABEL, "-c:v", "libx264", marked)
        captions = [{"text": "TEST", "start": 0.2, "end": 0.3, "position": "center", "emphasis": False}]
        for quality, k in (("preview", 1), ("final", 2)):
            with self.subTest(quality=quality):
                self.draw(marked, aspect="9:16", broll=[VIDEO], captions=captions, quality=quality)
                native = lettering(self.out, 180*k, 18*k, 16*k, 18*k)
                standard = lettering(self.out, 140*k, 16*k, 24*k, 40*k)
                self.assertEqual(standard, [False]*12 + [True]*12 + [False]*12)
                self.assertEqual(native, [not on for on in standard])
                self.assertEqual(lettering(self.out, 200*k, 60*k, 170*k, 450*k),
                                 [False]*12 + [True]*6 + [False]*18)

    def test_audio_offset_gain_and_default_duration_mix_over_unmodified_source(self):
        self.draw(music=MUSIC | {"at": 0.2, "in": 0.2})
        sound = samples(self.out)
        original = amplitude(samples(self.assets["audio"]), 0.25, 1000)
        source = amplitude(sound, 0.05, 450)
        self.assertGreater(source, 0.05)
        for at in (0.05, 0.25, 0.45):
            self.assertAlmostEqual(amplitude(sound, at, 450), source, delta=0.008)
            self.assertLess(amplitude(sound, at, 600), 0.002)
            level = amplitude(sound, at, 1000)
            if at == 0.25:
                self.assertAlmostEqual(level, original * 10 ** (-6 / 20), delta=0.01)
            else:
                self.assertLess(level, 0.002)

    def test_mp3_with_explicit_duration_on_a_silent_source(self):
        mp3 = self.root / "music.mp3"
        ffmpeg("-i", self.assets["audio"], "-c:a", "libmp3lame", mp3)
        self.draw(self.silent, assets={"audio": mp3}, music=MUSIC | {"at": 0.1, "duration": 0.1})
        sound = samples(self.out)
        self.assertGreater(amplitude(sound, 0.11, 600), 0.04)
        self.assertLess(max(map(abs, sound[round(0.25 * RATE):])), 0.001)

    def test_render_reprobes_bindings_and_preserves_a_previous_output_on_error(self):
        self.out.write_bytes(b"old")
        for bound in ({}, {"video": self.assets["audio"]}, {"video": self.root / "missing.mp4"},
                      {"video": self.out}, {"video": self.assets["video"]}):
            with self.subTest(bound=bound), self.assertRaises(ValueError):
                self.draw(assets=bound, broll=[VIDEO | {"in": 0.3}])
        self.assertEqual(self.out.read_bytes(), b"old")
