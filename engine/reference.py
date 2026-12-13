"""Read-only, project-scoped visual evidence. A measured cut is a candidate, never an edit."""

import math
import subprocess

import numpy as np

from . import workspace
from .projects import ProjectError, _require
from .render import FPS, local_input

HZ = 15
WIDTH, HEIGHT = 48, 32


def _samples(path, duration):
    # Decimate the renderer's clock after normalization. A single clip is at most
    # 1,800 small RGB frames (~8 MiB). A still has no time or motion evidence.
    limit = 1
    filters = []
    if duration is not None:
        _require(0 < duration <= 120)
        limit = math.ceil(duration * HZ)
        filters = [f"fps={FPS}:start_time=0", f"select='not(mod(n,{FPS // HZ}))'"]
    filters += [f"scale={WIDTH}:{HEIGHT}:flags=area", "format=rgb24"]
    raw = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-xerror", *local_input(path), "-map", "0:v:0",
         "-vf", ",".join(filters), "-fps_mode", "passthrough", "-frames:v", str(limit),
         "-f", "rawvideo", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        check=True, timeout=60,
    ).stdout
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, WIDTH * HEIGHT, 3)
    if not len(frames) or len(frames) < limit - 1:
        raise ValueError("Incomplete samples")
    return frames


def _color(frames):
    # Use spatial contrast within each sample, so cutting from black to white
    # does not look like a shot with high contrast. Keep scratch arrays small.
    stats = []
    for i in range(0, len(frames), 64):
        pixels = frames[i:i + 64].astype(np.float32) / 255
        luma = pixels @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
        stats.append(np.column_stack((pixels.mean(axis=1), luma.mean(axis=1),
                                     luma.std(axis=1), np.ptp(pixels, axis=2).mean(axis=1))))
    r, g, b, y, contrast, saturation = np.concatenate(stats).mean(axis=0).tolist()
    return {"mean_rgb": [round(c, 4) for c in (r, g, b)], "luma": round(y, 4),
            "contrast": round(contrast, 4), "saturation": round(saturation, 4),
            "warmth": round(r - b, 4)}


def _grade(source, target):
    """Estimate a starting point, not an exact match between different subjects."""
    def clamp(value, low, high):
        return round(max(low, min(high, value)), 4)

    def gain(field, low, high):
        if source[field] < 0.02:  # no useful texture or chroma to amplify
            return 1.0
        return clamp(target[field] / source[field], low, high)

    contrast = gain("contrast", 0.5, 1.5)
    delta = target["luma"] - (0.5 + (source["luma"] - 0.5) * contrast)
    return {"brightness": clamp(delta, -0.3, 0.3), "contrast": contrast,
            "saturation": gain("saturation", 0, 2),
            "warmth": clamp((target["warmth"] - source["warmth"]) / 2, -0.5, 0.5)}


def _displacement(previous, current):
    """Estimate a dominant image translation at a peak. Ambiguous texture yields no vector."""
    if previous.shape != (WIDTH * HEIGHT, 3):
        return None
    before, after = [pixels.mean(axis=1).reshape(HEIGHT, WIDTH) for pixels in (previous, current)]
    if min(before.std(), after.std()) < 4:
        return None
    spectrum = np.fft.rfft2(after - after.mean()) * np.fft.rfft2(before - before.mean()).conj()
    phase = np.fft.irfft2(spectrum / np.maximum(np.abs(spectrum), 1e-8))
    y, x = np.unravel_index(phase.argmax(), phase.shape)
    if phase[y, x] < 0.18 or phase[y, x] < 6 * phase.std():
        return None
    dx, dy = int(x if x <= WIDTH // 2 else x - WIDTH), int(y if y <= HEIGHT // 2 else y - HEIGHT)
    if (not dx and not dy) or abs(dx) > WIDTH // 4 or abs(dy) > HEIGHT // 4:
        return None
    return {"dx_fraction": round(dx / WIDTH, 4), "dy_fraction": round(dy / HEIGHT, 4)}


def _timing(frames, duration):
    # Mean RGB change captures chromatic cuts even at equal luminance.
    # Require a spike above local motion, avoiding repeated cuts during a pan.
    def difference(left, right):
        return float(np.abs(left.astype(np.int16) - right).mean()) / 255

    changes = [0.0] + [difference(a, b) for a, b in zip(frames, frames[1:])]
    candidates = set()
    for i, change in enumerate(changes):
        if change < 0.12:
            continue
        neighborhood = changes[max(1, i - 4):i] + changes[i + 1:i + 5]
        if change > 2.5 * (np.median(neighborhood) if len(neighborhood) >= 3 else 0):
            candidates.add(i)
    for i in sorted(candidates):
        if i + 1 in candidates and difference(frames[i - 1], frames[i + 1]) < 0.05:
            # A one-sample flash with a return to the same picture.
            candidates.difference_update((i, i + 1))
            changes[i] = changes[i + 1] = 0

    cuts = [i / HZ for i in sorted(candidates)]
    times = [0, *cuts, duration]
    movement = [i for i in range(1, len(frames)) if i not in candidates]
    peaks = []
    for i in sorted(movement, key=changes.__getitem__, reverse=True):
        if changes[i] < 0.01 or len(peaks) >= 8:
            break
        if all(abs(i - j) >= HZ / 3 for j in peaks):
            peaks.append(i)
    shifts = [{"at": round(i / HZ, 6), **shift} for i in sorted(peaks)
              if (shift := _displacement(frames[i - 1], frames[i]))]
    return {"sample_hz": HZ, "cut_times_s": [round(t, 6) for t in cuts],
            "shot_lengths_s": [round(b - a, 6) for a, b in zip(times, times[1:])],
            "avg_shot_s": round(duration / (len(cuts) + 1), 6),
            "motion": {"mean_change": round(sum(changes[i] for i in movement) / len(movement), 5)
                       if movement else None, "peaks_s": [round(i / HZ, 6) for i in sorted(peaks)],
                       "translations": shifts}}


def _profile(asset, path, source=None):
    duration = asset["duration_s"]
    try:
        frames = _samples(path, duration)
    except (ValueError, subprocess.CalledProcessError):
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Nu pot analiza materialul vizual.") from None
    color = _color(frames)
    result = {"asset_id": asset["id"], "alias": asset["alias"], "kind": asset["kind"],
              "duration_s": duration, "color": color,
              "suggested_grade": _grade(source["color"], color) if source else None}
    if duration is not None:
        result.update(_timing(frames, duration))
    return result


def analyze_references(store, project_id, asset_ids: list[str]) -> dict:
    """Compare each named visual independently against the unedited primary if available."""
    _require(isinstance(asset_ids, list) and asset_ids and all(isinstance(s, str) for s in asset_ids)
             and len(set(asset_ids)) == len(asset_ids))
    ws = workspace.get_brief(store, project_id)
    requested = [workspace.asset_path(store, project_id, item) for item in asset_ids]
    _require(all(asset["kind"] in ("image", "video") and asset["role"] != "source"
                 for asset, _ in requested))
    primary = ws["primary_asset_id"]
    source = _profile(*workspace.asset_path(store, project_id, primary)) if primary else None
    return {"project_id": project_id, "revision": ws["revision"], "source": source,
            "references": [_profile(asset, path, source) for asset, path in requested]}
