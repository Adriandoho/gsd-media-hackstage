"""Contract checks and local FFmpeg integration tests. No network or provider."""

import json
import subprocess
import unittest
from array import array
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .example import EXAMPLES, MEDIA, examples
from .render import DRAFT_LABEL, EXAMPLE_LABEL, PREVIS_LABEL, picture, probe, render, validate


def fixture(name="edit.json"):
    return json.loads((EXAMPLES / name).read_text(encoding="utf-8"))


def ffmpeg(path, *args):
    return subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-i", path, *args])


def frame_hashes(path):
    lines = ffmpeg(path, "-an", "-f", "framemd5", "-").splitlines()
    return [line.split(b",")[-1] for line in lines if not line.startswith(b"#")]


def metadata(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "format_tags:stream=codec_type:stream_tags:chapter", "-of", "json", path,
    ]))


def bright_pixels(path, width, height, x, y):
    pixels = ffmpeg(path, "-an", "-vf", f"crop={width}:{height}:{x}:{y},format=gray",
                    "-f", "rawvideo", "-")
    size = width * height
    return [sum(p >= 190 for p in pixels[i:i+size]) for i in range(0, len(pixels), size)]


class ContractTests(unittest.TestCase):
    def test_vertical_tolerance_is_independent_of_source_resolution(self):
        for w, h, expected in [(2, 2, "1:1"), (4, 8, "1:2"), (64, 112, "4:7"),
                               (480, 854, "9:16"), (1080, 1918, "9:16")]:
            with self.subTest(width=w, height=h):
                result = picture([{"codec_type": "video", "width": w, "height": h}])
                self.assertEqual(result.aspect, expected)
                self.assertEqual(result.ratio, Fraction(w, h))

    def test_geometry_uses_display_pixels_and_rotation(self):
        source = {"codec_type": "video", "width": 720, "height": 576, "sample_aspect_ratio": "64:45"}
        for angle, label, size in [(0, "16:9", (960, 540)), (180, "16:9", (960, 540)),
                                   (90, "9:16", (540, 960)), (-90, "9:16", (540, 960))]:
            display = picture([source | {"side_data_list": [{"rotation": angle}]}])
            self.assertEqual((display.aspect, display.size(540)), (label, size))
        with self.assertRaises(ValueError):
            picture([source | {"side_data_list": [{"rotation": 45}]}])
        with self.assertRaises(ValueError):
            picture([source | {"sample_aspect_ratio": "65535:1"}])

    def test_exact_boundaries(self):
        plan = validate(fixture(), "asset_001", 8)
        self.assertEqual(plan.cuts, [(24, 186), (231, 432)])
        self.assertEqual(plan.zooms, [(72, 90, 1.15)])
        self.assertEqual((plan.body, plan.tail, plan.frames), (363, 90, 453))

    def test_reject_unsafe_or_unsupported_edits(self):
        for change in (
            {"ai_label": False}, {"aspect": "2.39:1"}, {"segments": []},
            {"music": {"src": "unbound"}}, {"broll": [{"src": "unbound"}]},
            {"zooms": [{"at": 6, "duration": 1, "scale": 1.2}]},
            {"zooms": fixture()["zooms"] * 2},
            {"end_card": {"text": "End", "duration": float("nan")}},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(fixture() | change, "asset_001", 8)
        with self.assertRaises(ValueError):
            validate(fixture(), "wrong_asset", 8)
        with self.assertRaises(ValueError):
            validate(fixture(), "asset_001", 7.1)


class DisclosureTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "source.mp4"
        self.output = Path(temp.name) / "preview.mp4"
        self.edit = fixture() | {
            "style": "original", "look": "original", "captions": [], "zooms": [], "end_card": None,
            "segments": [{"src": "asset_001", "in": 0, "out": 0.3}],
        }

    def make_source(self, filters, size="360x640", fps=60):
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i",
            f"color=c=0x0c222a:s={size}:r={fps}:d=0.5", "-vf", filters,
            "-c:v", "libx264", "-pix_fmt", "yuv420p", self.source,
        ], check=True)

    def test_faint_draft_is_relettered_only_on_matching_frames(self):
        # A low-contrast draft, one missing frame, a zoom and the final card.
        self.make_source(DRAFT_LABEL.replace("white", "white@0.35") + ":enable='not(eq(n,10))'",
                         "480x854")
        edit = self.edit | {
            "segments": [{"src": "asset_001", "in": 0.1, "out": 0.3},
                         {"src": "asset_001", "in": 0.4, "out": 0.5}],
            "zooms": [{"at": 0.1, "duration": 0.1, "scale": 1.5}],
            "end_card": {"text": "Test", "duration": 0.1},
        }
        for quality, k in (("preview", 1), ("final", 2)):
            with self.subTest(quality=quality):
                render(edit, self.source, self.output, quality=quality)
                height = probe(self.output)[0]["height"]
                bottom = bright_pixels(self.output, 134*k, 28*k, 384*k, height-48*k)
                top = bright_pixels(self.output, 140*k, 16*k, 24*k, 40*k)
                standard = {4, *range(6, 12), *range(18, 24)}
                self.assertEqual([n > 80 for n in top], [i in standard for i in range(24)])
                self.assertEqual([n > 80 for n in bottom], [i not in standard for i in range(24)])

    def test_unverified_draft_keeps_standard_label(self):
        for filters in ("null", DRAFT_LABEL.replace("CU AI", "CU A"),
                        "drawbox=x=358:y=816:w=96:h=16:c=white:t=fill"):
            with self.subTest(filters=filters):
                self.make_source(filters, "480x854")
                render(self.edit, self.source, self.output)
                self.assertGreater(min(bright_pixels(self.output, 140, 16, 24, 40)), 80)

    def test_draft_replacement_failure_falls_back_to_standard_label(self):
        self.make_source(DRAFT_LABEL, "480x854")
        with patch("engine.render._SourceLabel.matches", side_effect=[[True] * 18, None]) as check:
            render(self.edit, self.source, self.output)
            self.assertTrue(check.call_args.kwargs["rendered"])
        self.assertGreater(min(bright_pixels(self.output, 140, 16, 24, 40)), 80)

    def test_caption_positions_on_both_grids_and_preset_defaults(self):
        self.make_source("null", "480x854")
        captions = [{"start": i/15, "end": (i+1)/15, "text": "PUNCT", "emphasis": False, **extra}
                    for i, extra in enumerate(({"position": "top"}, {"position": "center"},
                                               {"position": "bottom"}, {}))]
        for look, default in (("original", "bottom"), ("warm-contrast", "center")):
            for quality, k in (("preview", 1), ("final", 2)):
                with self.subTest(look=look, quality=quality):
                    render(self.edit | {"look": look, "captions": captions},
                           self.source, self.output, quality=quality)
                    for position, y in (("top", 66), ("center", 448), ("bottom", 744)):
                        region = bright_pixels(self.output, 200*k, 64*k, 170*k, y*k)
                        expected = [c.get("position", default) == position for c in captions]
                        self.assertEqual([n > 100 for n in region],
                                         [on for on in expected for _ in range(4)] + [False] * 2)
                    self.assertGreater(min(bright_pixels(self.output, 140*k, 16*k, 24*k, 40*k)), 80)

    def test_previs_survives_without_a_second_box(self):
        for size, aspect in (("288x512", "9:16"), ("512x288", "16:9"), ("384x384", "1:1")):
            with self.subTest(size=size):
                self.make_source(PREVIS_LABEL, size, 24)
                render(self.edit | {"aspect": aspect}, self.source, self.output)
                video = probe(self.output)[0]
                # The whole top left should be the scaled study, including PREVIZ 3D.
                crop = "crop=390:72:0:0,format=yuv420p,extractplanes=y"
                scale = f"scale={video['width']}:{video['height']}"
                reference = ffmpeg(self.source, "-vf", f"{scale},{crop}", "-frames:v", "1",
                                   "-f", "rawvideo", "-")
                output = ffmpeg(self.output, "-an", "-vf", crop, "-f", "rawvideo", "-")
                self.assertEqual(len(output), len(reference) * 18)
                self.assertGreater(sum(y >= 180 for y in reference), 200)
                for i in range(0, len(output), len(reference)):
                    errors = (abs(a - b) for a, b in zip(output[i:i+len(reference)], reference))
                    self.assertLess(sum(error > 60 for error in errors), 10)

    def test_missing_frame_cut_zoom_and_card_on_both_grids(self):
        # Source frame 10 moves to output frame 4. Frame 2 is discarded entirely.
        self.make_source(EXAMPLE_LABEL + ":enable='not(eq(n,2)+eq(n,10))'")
        edit = self.edit | {
            "segments": [{"src": "asset_001", "in": 0.1, "out": 0.3},
                         {"src": "asset_001", "in": 0.4, "out": 0.5}],
            "zooms": [{"at": 0.1, "duration": 0.1, "scale": 1.5}],
            "end_card": {"text": "Test", "duration": 0.1},
        }
        for quality, k in (("preview", 1), ("final", 2)):
            with self.subTest(quality=quality):
                render(edit, self.source, self.output, quality=quality)
                original = bright_pixels(self.output, 180*k, 18*k, 16*k, 18*k)
                standard = bright_pixels(self.output, 140*k, 16*k, 24*k, 40*k)
                expected = {4, *range(6, 12), *range(18, 24)}
                self.assertEqual([n > 80 for n in standard], [i in expected for i in range(24)])
                self.assertEqual([n > 80 for n in original], [i not in expected for i in range(24)])

    def test_matching_size_and_partial_text_are_not_enough(self):
        for filters in ("null", EXAMPLE_LABEL.replace("CU AI", "CU A"),
                        EXAMPLE_LABEL.replace("fontcolor=white", "fontcolor=0x505050"),
                        "drawbox=x=12:y=12:w=116:h=14:c=white:t=fill"):
            with self.subTest(filters=filters):
                self.make_source(filters)
                render(self.edit, self.source, self.output)
                self.assertGreater(min(bright_pixels(self.output, 140, 16, 24, 40)), 80)

    def test_incomplete_template_cannot_vouch_for_the_source(self):
        wide = EXAMPLE_LABEL.replace("fontsize=14", "fontsize=16")
        self.make_source(wide)
        with patch("engine.render.EXAMPLE_LABEL", wide):
            render(self.edit, self.source, self.output)
        self.assertGreater(min(bright_pixels(self.output, 140, 16, 24, 40)), 80)

    def test_failed_output_check_keeps_the_standard_label(self):
        self.make_source(EXAMPLE_LABEL, fps=30)
        with patch("engine.render._SourceLabel.matches", side_effect=[[True] * 18, None]) as check:
            render(self.edit, self.source, self.output)
        self.assertEqual(check.call_count, 2)
        self.assertGreater(min(bright_pixels(self.output, 140, 16, 24, 40)), 80)


class PreviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        MEDIA.mkdir(parents=True, exist_ok=True)
        temp = TemporaryDirectory(dir=MEDIA)
        cls.addClassCleanup(temp.cleanup)
        cls.root = Path(temp.name)
        cls.v1, cls.v2 = examples(cls.root)
        cls.source = cls.root / "source.mp4"

    def test_streams_and_every_timestamp(self):
        for path in (self.v1, self.v2):
            streams = {s["codec_type"]: s for s in probe(path)}
            v, a = streams["video"], streams["audio"]
            self.assertEqual((v["width"], v["height"], v["nb_frames"]), (540, 960, "453"))
            self.assertEqual((v["codec_name"], v["pix_fmt"], v["avg_frame_rate"]),
                             ("h264", "yuv420p", "60/1"))
            self.assertEqual((a["codec_name"], a["sample_rate"], a["channels"]), ("aac", "48000", 2))
            self.assertEqual((float(v["duration"]), float(a["duration"])), (7.55, 7.55))
            pts = subprocess.check_output([
                "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                "packet=pts", "-of", "csv=p=0", path,
            ]).splitlines()
            tick = Fraction(v["time_base"])
            self.assertEqual(sorted(int(t) * tick for t in pts), [Fraction(i, 60) for i in range(453)])

    def test_only_zoom_frames_change(self):
        pairs = zip(frame_hashes(self.v1), frame_hashes(self.v2), strict=True)
        self.assertEqual([i for i, (a, b) in enumerate(pairs) if a != b], list(range(72, 90)))

    def test_preview_and_final_discard_source_tags_and_chapters(self):
        chapters = self.root / "chapters.txt"
        chapters.write_text(
            ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=8000\ntitle=Test chapter\n",
            encoding="utf-8",
        )
        tagged = self.root / "tagged.mp4"
        ffmpeg(self.source, "-i", chapters, "-map", "0:v:0", "-map", "0:a:0",
               "-map_chapters", "1", "-c", "copy", "-metadata", "location=+00.1234-000.5678/",
               "-metadata", "artist=Test artist", "-metadata", "comment=Test comment",
               "-metadata", "creation_time=2001-02-03T04:05:06Z",
               "-metadata:s:v:0", "handler_name=Test video",
               "-metadata:s:a:0", "handler_name=Test audio", tagged)
        original = tagged.read_bytes()
        before = metadata(tagged)
        private_tags = {"artist", "comment", "location", "creation_time"}
        self.assertTrue(private_tags <= before["format"]["tags"].keys())
        self.assertEqual(before["chapters"][0]["tags"]["title"], "Test chapter")
        self.assertEqual([s["tags"]["handler_name"] for s in before["streams"][:2]],
                         ["Test video", "Test audio"])

        output = self.root / "clean.mp4"
        render(fixture(), tagged, output)
        self.assertEqual(tagged.read_bytes(), original)
        after = metadata(output)
        self.assertTrue(private_tags.isdisjoint(after["format"]["tags"]))
        self.assertEqual(after["chapters"], [])
        self.assertEqual([s["codec_type"] for s in after["streams"]], ["video", "audio"])
        self.assertEqual(after, metadata(self.v1))
        self.assertEqual(frame_hashes(output), frame_hashes(self.v1))
        args = ("-vn", "-c:a", "copy", "-f", "adts", "-")
        self.assertEqual(ffmpeg(output, *args), ffmpeg(self.v1, *args))
        final = self.root / "final.mp4"
        render(fixture(), tagged, final, quality="final")
        self.assertEqual(metadata(final), after)
        self.assertEqual(ffmpeg(final, *args), ffmpeg(output, *args))
        self.assertEqual(tagged.read_bytes(), original)
        self.assertEqual(probe(final)[0]["nb_frames"], "453")

    def test_captions_card_and_disclosure(self):
        # Sample a strip below the hands on the synthetic dial. Only lettering
        # should add a wide bright region here. Verify the half-open boundaries.
        center = bright_pixels(self.v1, 180, 10, 180, 488)
        self.assertEqual([i for i, count in enumerate(center) if count > 70],
                         [*range(66), *range(162, 183), *range(363, 453)])
        for path in (self.v1, self.v2):
            self.assertGreater(min(bright_pixels(path, 160, 24, 26, 34)), 80)

    def test_audio_has_the_right_cut_and_a_silent_card(self):
        args = ("-vn", "-c:a", "copy", "-f", "adts", "-")
        self.assertEqual(ffmpeg(self.v1, *args), ffmpeg(self.v2, *args))
        samples = array("h", ffmpeg(self.v1, "-vn", "-ac", "1", "-f", "s16le", "-"))
        # Count positive crossings in 100 ms windows on both sides of the cut.
        for start, hz in [(2.59, 440), (2.71, 660), (5.94, 660)]:
            i = round(start * 48000)
            part = samples[i:i+4800]
            count = sum(x <= 0 < y for x, y in zip(part, part[1:]))
            self.assertAlmostEqual(count * 10, hz, delta=10)
        self.assertLess(max(map(abs, samples[round(6.10 * 48000):])), 5)

    def test_silent_asset_without_card_and_literal_text(self):
        silent = self.root / "silent input.mp4"
        ffmpeg(self.source, "-an", "-c:v", "copy", silent)
        edit = fixture()
        edit["segments"] = edit["segments"][:1]
        edit["captions"] = [dict(edit["captions"][0], text="100%: 'a', [b] %{n}")]
        edit["end_card"] = None
        out = self.root / "silent.mp4"
        render(edit, silent, out)
        self.assertEqual([float(s["duration"]) for s in probe(out)], [2.7, 2.7])
        self.assertFalse(any(ffmpeg(out, "-vn", "-f", "s16le", "-")))

    def test_bad_edit_preserves_the_last_preview_and_source(self):
        old = self.v1.read_bytes()
        with self.assertRaises(ValueError):
            render(fixture() | {"ai_label": False}, self.source, self.v1)
        self.assertEqual(self.v1.read_bytes(), old)
        with self.assertRaises(ValueError):
            render(fixture(), self.source, self.source)
        with self.assertRaises(ValueError):
            render(fixture() | {"aspect": "2.39:1", "look": "original"}, self.source, self.v1)
        self.assertEqual(self.v1.read_bytes(), old)

    def test_wide_symbols_and_multiline_title_stay_inside_frame(self):
        for size, aspect in [("180x320", "9:16"), ("320x180", "16:9"),
                             ("240x240", "1:1"), ("24x288", "1:12")]:
            with self.subTest(aspect=aspect):
                src, dst = self.root / f"{size}.mp4", self.root / f"card-{size}.mp4"
                subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                                f"color=black:s={size}:r=30:d=0.2", "-c:v", "libx264", src], check=True)
                edit = fixture() | {
                    "style": "original", "aspect": aspect, "look": "original", "zooms": [],
                    "segments": [{"src": "asset_001", "in": 0, "out": 0.2}],
                    "captions": [{"text": "@" * 22, "start": 0, "end": 0.2, "emphasis": False}],
                    "end_card": {"text": "Lungă " * 15, "duration": 0.2},
                }
                render(edit, src, dst)
                video = probe(dst)[0]
                w, h = video["width"], video["height"]
                frames = ffmpeg(dst, "-an", "-vf", "select='eq(n,5)+eq(n,17)'",
                                "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-f", "rawvideo", "-")
                self.assertEqual(len(frames), 2*w*h*3)
                # Ignore the top-left disclosure when measuring lettering.
                body = frames[3*w*(h//2):3*w*h:3]
                columns = [i % w for i, value in enumerate(body) if value > 180]
                self.assertGreater(min(columns), 8)
                self.assertLess(max(columns), w - 9)
                card = frames[3*w*(h+h//4):]
                white = [i // (3*w) for i in range(0, len(card), 3) if card[i+2] > 200]
                gold = [i // (3*w) for i in range(0, len(card), 3) if card[i] > 220 and card[i+2] < 170]
                self.assertGreater(min(gold), max(white) + 4)
