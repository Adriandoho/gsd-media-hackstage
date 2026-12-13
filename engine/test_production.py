"""Offline contract checks. Real CLI and Blender smoke tests are separate."""

import asyncio
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from .inbox import list_imports, stage_previs
from .production import _camera_frames, _run_local, production_status, quote_higgsfield
from .projects import ProjectError, ProjectStore


class ProductionTests(unittest.TestCase):
    def test_camera_path_and_intermediate_vertical_pose(self):
        controls = [{"position": [x, -2, 1], "target": [0, 0, 1]} for x in (-1, 0, 1)]
        frames = _camera_frames(controls, 2)
        self.assertEqual(len(frames), 48)
        self.assertEqual(frames[0][0], controls[0]["position"])
        self.assertEqual(frames[-1][0], controls[-1]["position"])
        # Both endpoints are valid. At frame 12 of 24 the camera crosses its aim.
        t = 11 / 23
        x = t * t * (3 - 2 * t)
        crossing = [{"position": [p, 0, 3], "target": [0, 0, 1]} for p in (-x, 1 - x)]
        with self.assertRaises(ProjectError) as error:
            _camera_frames(crossing, 1)
        self.assertEqual(error.exception.status, 422)

    def test_cancel_stops_local_process(self):
        async def cancel(root):
            command = [sys.executable, "-c", "import os,time,pathlib; "
                       "pathlib.Path('pid').write_text(str(os.getpid())); time.sleep(20)"]
            task = asyncio.create_task(_run_local(command, root, 5))
            for _ in range(200):
                if (root / "pid").exists() and (root / "pid").read_text():
                    break
                await asyncio.sleep(0.01)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            with self.assertRaises(ProcessLookupError):
                os.kill(int((root / "pid").read_text()), 0)

        with TemporaryDirectory() as tmp:
            asyncio.run(cancel(Path(tmp)))

    @patch.dict(os.environ, GSD_HIGGSFIELD_BIN=sys.executable, GSD_BLENDER_BIN=sys.executable)
    @patch("engine.production.subprocess.run")
    def test_only_safe_fields_from_provider(self, run):
        run.side_effect = [
            subprocess.CompletedProcess([], 0, stdout=b"Blender 5.1.2\n"),
            subprocess.CompletedProcess([], 0, stdout=b'{"credits":44,"email":"private"}'),
            subprocess.CompletedProcess([], 0, stdout=b'[{"job_type":"elevenlabs_v4"},{"job_type":"other"}]'),
        ]
        self.assertEqual(production_status(), {"blender": "5.1.2", "higgsfield": "connected",
                                               "elevenlabs_via_higgsfield": ["elevenlabs_v4"]})

    @patch("engine.production._higgsfield")
    def test_only_estimates_with_synthetic_inputs(self, cli):
        catalog = {"items": [{"voice_type": "element", "id": "private", "status": "completed"},
                             {"voice_type": "preset", "id": "standard", "status": "completed"}]}
        cli.side_effect = [{"credits": 2}, {"credits": 15}, catalog, {"credits": 0.3, "email": "private"}]
        self.assertEqual(quote_higgsfield("nano_banana_pro", "9:16")["resolution"], "2k")
        self.assertFalse(quote_higgsfield("seedance_2_5", "16:9", 5)["generate_audio"])
        voice = quote_higgsfield("elevenlabs_v4_turbo", characters=100)
        self.assertEqual(voice["estimated_credits"], 0.3)
        self.assertFalse(voice["submitted"])
        self.assertNotIn("private", str(voice) + str(cli.call_args_list))
        self.assertEqual([call.args[:2] for call in cli.call_args_list],
                         [("generate", "cost")] * 2 + [("voices", "list"), ("generate", "cost")])
        self.assertEqual(json.loads(cli.call_args.args[-1]),
                         [{"voice_id": "standard", "voice_type": "preset", "text": "a" * 100}])

    @patch("engine.production._higgsfield")
    def test_seedance_quote_matches_silent_480p_draft(self, cli):
        cli.return_value = {"credits": 12}
        result = quote_higgsfield("seedance_2_5", "9:16", 4)
        self.assertEqual(result, {"model": "seedance_2_5", "jobs": 1, "aspect": "9:16",
                                  "resolution": "480p", "draft": True, "duration_s": 4,
                                  "generate_audio": False, "estimated_credits": 12,
                                  "synthetic_inputs": True, "submitted": False})
        cli.assert_called_once()
        args = cli.call_args.args
        self.assertEqual(args[:3], ("generate", "cost", "seedance_2_5"))
        options = dict(zip(args[3::2], args[4::2], strict=True))
        self.assertEqual(options, {"--prompt": "A studio still life", "--aspect-ratio": "9:16",
                                   "--resolution": "480p", "--duration": "4", "--draft": "true",
                                   "--generate-audio": "false"})

    @patch("engine.production._higgsfield")
    def test_identity_quotes_use_model_specific_2k_parameters(self, cli):
        cli.return_value = {"credits": 0.75}
        for model, aspect, flag in [("nano_banana_3", "16:9", "--resolution"),
                                    ("nano_banana_3", "9:16", "--resolution"),
                                    ("text2image_soul_v2", "3:4", "--quality")]:
            with self.subTest(model=model, aspect=aspect):
                result = quote_higgsfield(model, aspect)
                self.assertEqual((result["resolution"], result["aspect"], result["jobs"]), ("2k", aspect, 1))
                self.assertTrue(result["synthetic_inputs"])
                self.assertFalse(result["submitted"])
                args = cli.call_args.args
                self.assertEqual(args[:3], ("generate", "cost", model))
                options = dict(zip(args[3::2], args[4::2]))
                self.assertEqual(options[flag], "2k")
                self.assertNotIn("--draft", options)
                self.assertNotIn("draft", result)
                self.assertEqual(options["--aspect-ratio"], aspect)
                self.assertNotIn("--image-references", options)
                if model == "nano_banana_3":
                    self.assertEqual(options["--batch-size"], "1")
                    self.assertEqual(options["--enable-web-search"], "false")
                    self.assertEqual(options["--enable-image-search"], "false")
                    self.assertEqual(options["--thinking-level"], "high")
                else:
                    self.assertNotIn("--resolution", options)
        self.assertEqual(cli.call_count, 3)

    @patch("engine.production._higgsfield")
    def test_character_quote_uses_4k_with_one_output_and_no_user_data(self, cli):
        fixture = Path(__file__).parents[1] / "contract/examples/brief-studio.json"
        cli.return_value = {"credits": 2}
        quote = quote_higgsfield(**json.loads(fixture.read_text())["sheet_quote"])
        self.assertEqual(quote["resolution"], "4k")
        args = cli.call_args.args
        self.assertEqual(args[args.index("--resolution") + 1], "4k")
        self.assertEqual(args[args.index("--batch-size") + 1], "1")
        for model in ["text2image_soul_v2", "seedance_2_5", "elevenlabs_v4"]:
            with self.assertRaises(ValueError):
                quote_higgsfield(model, "16:9", resolution="4k")
        cli.assert_called_once()

    @patch("engine.production._higgsfield")
    def test_invalid_identity_quotes_never_reach_cli(self, cli):
        for model in ("nano_banana_3", "text2image_soul_v2"):
            for args in ({}, {"aspect": "/tmp/file"}, {"aspect": "9:16", "duration_s": 5},
                         {"aspect": "1:1", "characters": 10}):
                with self.assertRaises(ValueError):
                    quote_higgsfield(model, **args)
        cli.assert_not_called()

    @patch("engine.production._higgsfield")
    def test_no_fallback_to_private_voice_or_zero_cost(self, cli):
        cli.return_value = {"items": [{"voice_type": "element", "status": "completed", "id": "private"}]}
        with self.assertRaises(ProjectError):
            quote_higgsfield("elevenlabs_v4", characters=12)
        self.assertEqual(cli.call_count, 1)
        for value in (None, {}, {"credits": -1}, {"credits": True}, {"credits": float("nan")}):
            cli.return_value = value
            with self.assertRaises(ProjectError):
                quote_higgsfield("nano_banana_pro", "1:1")

    @patch.dict(os.environ, GSD_HIGGSFIELD_BIN=sys.executable)
    @patch("engine.production.subprocess.run")
    def test_failed_cli_redacts_diagnostics(self, run):
        run.side_effect = subprocess.CalledProcessError(1, ["private"], stderr=b"private")
        with self.assertRaises(ProjectError) as error:
            quote_higgsfield("nano_banana_pro", "9:16")
        self.assertEqual(error.exception.status, 503)
        self.assertNotIn("private", str(error.exception.body))
        self.assertEqual(run.call_count, 1)

    def test_stage_once_no_following_inbox_link(self):
        with TemporaryDirectory() as tmp:
            store = ProjectStore(tmp)
            movie = store.root / "movie.mp4"
            movie.write_bytes(b"study")
            inbox = store.root / "inbox"
            inbox.symlink_to(store.root)
            with self.assertRaises(OSError):
                stage_previs(store, movie)
            inbox.unlink()
            identifier = stage_previs(store, movie)
            self.assertEqual(list_imports(store)["inputs"], [{"input_id": identifier, "size_bytes": 5}])
            self.assertFalse(any(store.root.glob("prj_*")))

    def test_stdio_limits_and_annotations(self):
        with TemporaryDirectory() as tmp:
            asyncio.run(self.exercise(tmp))

    async def exercise(self, tmp):
        params = StdioServerParameters(command=sys.executable,
                    args=["-B", "-m", "engine.mcp_server", "--projects", tmp],
                    env={"GSD_BLENDER_BIN": "", "GSD_HIGGSFIELD_BIN": ""})
        async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as client:
            await client.initialize()
            hints = {t.name: t.annotations for t in (await client.list_tools()).tools}
            self.assertEqual({name for name, a in hints.items() if a.openWorldHint},
                             {"production_status", "quote_higgsfield"})
            self.assertFalse(hints["blender_previs"].readOnlyHint)
            self.assertTrue(hints["quote_higgsfield"].readOnlyHint)
            status = await client.call_tool("production_status", {})
            self.assertEqual(status.structuredContent["higgsfield"], "unavailable")
            study = {"aspect": "9:16", "duration_s": 1, "lens_mm": 35,
                     "blocks": [{"shape": "box", "center": [0, 0, 1], "size": [1, 1, 2], "colour": [1, 0, 0]}],
                     "camera": [{"position": [x, -5, 2], "target": [0, 0, 1]} for x in (-1, 1)]}
            quote = {"model": "elevenlabs_v4", "characters": 10}
            for name, data, rejected in [
                ("quote_higgsfield", {"model": "seedance_2_5", "aspect": "9:16", "duration_s": 4},
                     [{"draft": False}, {"resolution": "720p"}, {"draft_job_id": "private"},
                      {"video_references": ["private"]}, {"duration_s": 3}, {"duration_s": 11}]),
                ("quote_higgsfield", {"model": "nano_banana_3", "aspect": "16:9"},
                     [{"image_references": ["private"]}, {"batch_size": 2}, {"prompt": "private"},
                      {"resolution": "8k"}, {"aspect": "auto"}]),
                ("quote_higgsfield", {"model": "text2image_soul_v2", "aspect": "3:4"},
                     [{"quality": "4k"}, {"duration_s": 4}, {"characters": 1}]),
                ("quote_higgsfield", quote, [{"prompt": "private"}, {"characters": 501},
                     {"characters": True}, {"aspect": "9:16"}, {"model": "seedance_2_5"}, {"model": "create"}]),
                ("blender_previs", study, [{"script": "private"}, {"duration_s": 5}, {"camera": []},
                     {"camera": [{"position": [0, 0, 3], "target": [0, 0, 1]}] * 2},
                     {"blocks": study["blocks"] * 25}, {"blocks": [study["blocks"][0] | {"size": [1, -1, 1]}]}]),
            ]:
                for bad in rejected:
                    error = await client.call_tool(name, data | bad)
                    self.assertEqual(error.structuredContent["status"], 422)
                self.assertEqual((await client.call_tool(name, data)).structuredContent["status"], 503)
            self.assertEqual(list(Path(tmp).iterdir()), [])
