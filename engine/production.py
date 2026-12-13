"""Local production checks. No prompt, user media or paid submission crosses this boundary."""

import asyncio
import json
import math
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore

import numpy as np

from .analysis import extract_frames
from .inbox import stage_previs
from .projects import ProjectError
from .render import FPS, PREVIS_LABEL


_renders = BoundedSemaphore(1)


def _unavailable(message):
    return ProjectError(503, "PROVIDER_UNAVAILABLE", message)


def _binary(name):
    path = os.environ.get(f"GSD_{name}_BIN", "")
    if not os.path.isabs(path) or not os.path.isfile(path) or not os.access(path, os.X_OK):
        raise _unavailable(f"Configurează GSD_{name}_BIN în clientul MCP local.")
    return path


def _higgsfield(*args):
    binary = _binary("HIGGSFIELD")
    try:
        raw = subprocess.run([binary, *args, "--json"], check=True, capture_output=True,
                             stdin=subprocess.DEVNULL, timeout=20).stdout
        return json.loads(raw)
    except (OSError, ValueError, subprocess.SubprocessError):
        # Provider output may contain account identifiers or credentials.
        raise _unavailable("Verifică sesiunea, workspace-ul și opțiunile din CLI Higgsfield.") from None


def production_status():
    result = {"blender": "unavailable", "higgsfield": "unavailable", "elevenlabs_via_higgsfield": "unknown"}
    try:
        version = subprocess.run([_binary("BLENDER"), "--version"], capture_output=True, check=True,
                                 stdin=subprocess.DEVNULL, timeout=10).stdout
        match = re.match(rb"Blender (\d+\.\d+\.\d+)\b", version)
        if match:
            result["blender"] = match[1].decode()
    except (ProjectError, OSError, subprocess.SubprocessError):
        pass
    try:
        account = _higgsfield("account", "status")
        if isinstance(account, dict) and "credits" in account:
            result["higgsfield"] = "connected"
            models = _higgsfield("model", "list", "--audio")
            if isinstance(models, list):
                result["elevenlabs_via_higgsfield"] = [
                    m["job_type"] for m in models if isinstance(m, dict)
                    and m.get("job_type") in ("elevenlabs_v4", "elevenlabs_v4_turbo")]
    except ProjectError:
        pass
    return result


def _voice_args(characters):
    catalog = _higgsfield("voices", "list", "--size", "100")
    items = catalog.get("items") if isinstance(catalog, dict) else None
    for item in items if isinstance(items, list) else ():
        if (isinstance(item, dict) and item.get("voice_type") == "preset"
                and item.get("status") == "completed" and isinstance(item.get("id"), str)
                and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", item["id"])):
            dialogue = [{"text": "a" * characters, "voice_id": item["id"], "voice_type": "preset"}]
            return ["--dialogue", json.dumps(dialogue)]
    raise _unavailable("Nu am găsit o voce presetată disponibilă pentru estimare.")


def quote_higgsfield(model, aspect=None, duration_s=None, characters=None, resolution=None):
    """One indicative quote using only synthetic text and a provider preset."""
    spec = {"model": model, "jobs": 1, "submitted": False, "synthetic_inputs": True}
    if resolution is not None and (model != "nano_banana_3" or resolution not in ("2k", "4k")):
        raise ValueError("Only Nano Banana 3 accepts an explicit still resolution")
    if model in ("elevenlabs_v4", "elevenlabs_v4_turbo"):
        if characters is None or aspect is not None or duration_s is not None:
            raise ValueError("Voice needs only the length")
        args = _voice_args(characters)
        spec["characters"] = characters
    elif model in ("nano_banana_3", "text2image_soul_v2", "nano_banana_pro", "seedance_2_5"):
        video = model == "seedance_2_5"
        if aspect not in ("9:16", "16:9", "1:1", "3:4") or characters is not None or video != (duration_s is not None):
            raise ValueError("Invalid visual quote")
        resolution = "480p" if video else resolution or "2k"
        # Soul exposes its output resolution as quality in the CLI.
        soul = model == "text2image_soul_v2"
        prompt = "Studio portrait of a fictional adult" if soul else "A studio still life"
        args = ["--prompt", prompt, "--aspect-ratio", aspect, "--quality" if soul else "--resolution", resolution]
        spec.update(aspect=aspect, resolution=resolution)
        if model == "nano_banana_3":
            args.extend(["--thinking-level", "high", "--batch-size", "1", "--output-format", "png",
                         "--enable-image-search", "false", "--enable-web-search", "false"])
            spec.update(thinking_level="high", output_format="png")
        if video:
            args.extend(["--duration", str(duration_s), "--draft", "true", "--generate-audio", "false"])
            spec.update(duration_s=duration_s, draft=True, generate_audio=False)
    else:
        raise ValueError("Unknown quote model")
    response = _higgsfield("generate", "cost", model, *args)
    credits = response.get("credits") if isinstance(response, dict) else None
    if type(credits) not in (int, float) or not math.isfinite(credits) or credits < 0:
        raise _unavailable("Estimare indisponibilă. Nu presupune că operațiunea este gratuită.")
    return spec | {"estimated_credits": credits}


def _camera_frames(camera, duration_s):
    """Evaluate the eased Bézier once and validate every pose before launching Blender."""
    controls = np.array([[p["position"], p["target"]] for p in camera])
    t = np.linspace(0, 1, duration_s * 24).reshape(-1, 1, 1, 1)
    u = t * t * (3 - 2 * t)
    path = controls[None, ...]
    while path.shape[1] > 1:
        path = (1 - u) * path[:, :-1] + u * path[:, 1:]
    xy = path[:, 0, 0, :2] - path[:, 0, 1, :2]
    if np.any(np.linalg.norm(xy, axis=1) < 0.01):
        raise ProjectError(422, "INVALID_INPUT", "Camera trebuie să privească oblic pe tot traseul.")
    return path[:, 0].tolist()


async def _run_local(command, cwd, timeout):
    process = await asyncio.create_subprocess_exec(*command, cwd=cwd, stdin=subprocess.DEVNULL,
                                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if await asyncio.wait_for(process.wait(), timeout):
            raise _unavailable("Verifică randarea locală Blender și FFmpeg.")
    finally:
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await asyncio.shield(process.wait())


async def blender_previs(store, **scene):
    scene["camera"] = _camera_frames(scene["camera"], scene["duration_s"])
    binary = _binary("BLENDER")
    if not _renders.acquire(blocking=False):
        raise _unavailable("O probă Blender este deja în curs.")
    try:
        store.root.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=store.root) as tmp:
            folder = Path(tmp)
            (folder / "scene.json").write_text(json.dumps(scene))
            script = Path(__file__).with_name("blender_scene.py").resolve()
            await _run_local([binary, "--background", "--factory-startup", "--disable-autoexec",
                              "--python-exit-code", "1", "--python", str(script)], tmp, 150)
            movie = folder / "previs.mp4"
            await _run_local(["ffmpeg", "-nostdin", "-v", "error", "-framerate", "24", "-i", "%04d.png",
                              "-vf", PREVIS_LABEL, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17",
                              "-movflags", "+faststart", str(movie)], tmp, 30)
            end = scene["duration_s"] * FPS
            ticks = [0, end // 4, end // 2, 3 * end // 4, end - 1]
            samples = await asyncio.to_thread(extract_frames, movie, folder / "frames", ticks)
            images = [p.read_bytes() for p in samples]
            return {"input_id": stage_previs(store, movie), "aspect": scene["aspect"], "fps": 24,
                    "duration_s": scene["duration_s"], "has_audio": False,
                    "image_times": [n / FPS for n in ticks]}, images
    finally:
        _renders.release()
