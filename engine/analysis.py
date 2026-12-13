"""Private source-clock evidence for the next editorial pass."""

import json
import subprocess
import wave
from itertools import groupby

import numpy as np

from .projects import ProjectError
from .render import FPS, MP4_INPUT, frame, picture, probe
from .transcribe import transcribe

SAMPLE_RATE = 16_000
MAX_SECONDS = 120


def _decode(source, *args):
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-xerror", *MP4_INPUT, "-i", str(source), *args],
        capture_output=True, check=True, timeout=120,
    ).stdout


def audio_samples(source, duration):
    # Use the same time origin as the renderer, including a late first audio packet.
    count = round(duration * SAMPLE_RATE)
    data = _decode(source, "-map", "0:a:0", "-af",
                   f"aresample={SAMPLE_RATE}:first_pts=0,apad=whole_len={count},atrim=end_sample={count}",
                   "-ac", "1", "-f", "f32le", "-")
    samples = np.frombuffer(data, dtype="<f4")
    if len(samples) != count or not np.isfinite(samples).all():
        raise ValueError("Invalid audio")
    return samples


def extract_frames(source, directory, numbers):
    """Sample requested ticks on the preview's 60 Hz source clock, before effects."""
    return _images(source, directory, numbers, "+".join(f"eq(n,{n})" for n in numbers))


def _images(source, directory, numbers, select):
    directory.mkdir()
    width, height = picture(probe(source)).size(360)
    _decode(source, "-map", "0:v:0", "-vf",
            f"fps={FPS}:start_time=0,select='{select}',scale={width}:{height},setsar=1",
            "-fps_mode", "passthrough", "-q:v", "3", "-frames:v", str(len(numbers)),
            "-map_metadata", "-1", "-start_number", "0", str(directory / "%04d.jpg"))
    images = sorted(directory.glob("*.jpg"))
    if len(images) != len(numbers):
        raise ValueError("Missing video samples")
    return images


def review_media(source, directory, duration, has_audio, spans):
    """Keep 10 Hz detail around each event and half a second on either side."""
    step = FPS // 10
    ticks = set()
    for start, end in spans:
        first = max(0, frame(start) - FPS // 2)
        stop = min(frame(duration), frame(end) + FPS // 2)
        ticks.update(range(first - first % step, stop, step))
    numbers = sorted(ticks)
    if not numbers:
        return [], None
    # Compress long overlapping windows to avoid a 1,200-term FFmpeg expression.
    ranges = []
    for _, group in groupby(enumerate(numbers), key=lambda pair: pair[1] - step * pair[0]):
        run = list(group)
        ranges.append(f"between(n,{run[0][1]},{run[-1][1]})")
    select = f"not(mod(n,{step}))*({'+'.join(ranges)})"
    images = _images(source, directory / "frames", numbers, select)
    frames = [{"tick": n, "time": n / FPS, "image": f"frames/{path.name}"}
              for n, path in zip(numbers, images, strict=True)]
    if not has_audio:
        return frames, None
    samples = audio_samples(source, duration)
    with wave.open(str(directory / "source.wav"), "wb") as track:
        track.setparams((1, 2, SAMPLE_RATE, 0, "NONE", ""))
        track.writeframes((np.clip(samples, -1, 1) * 32767).round().astype("<i2").tobytes())
    return frames, "source.wav"


def _levels(samples):
    # Linear RMS for each 20 ms window, including a possible short last window.
    width = SAMPLE_RATE // 50
    chunks = (samples[i:i+width] for i in range(0, len(samples), width))
    return [round(float(np.sqrt(np.mean(chunk ** 2))), 7) for chunk in chunks]


def align_word(word, levels):
    """Constrain long ASR overhangs in near silence, without retiming media."""
    start, end = word["start"], word["end"]
    active = [i for i in range(int(start * 50), min(len(levels), round(end * 50)))
              if levels[i] >= 0.001]
    if not active:
        return word
    # Keep a 40 ms margin near consonants. Leave short, uncertain edges alone.
    if active[0] / 50 - start >= 0.2:
        start = (active[0] - 2) / 50
    if end - (active[-1] + 1) / 50 >= 0.2:
        end = (active[-1] + 3) / 50
    return word | {"start": start, "end": end}


def analyze(source, duration, has_audio, recognize=transcribe):
    """Run inside the unpublished project directory. Only words enter contract v1."""
    total = frame(duration)
    if duration > MAX_SECONDS or not total:
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Alege un clip de până la 120 de secunde.")
    directory = source.parent / "analysis"
    directory.mkdir()
    try:
        # A denser opening, then a one-second overview and the last visible frame.
        numbers = sorted({*range(0, min(3 * FPS, total), FPS // 5),
                          *range(0, total, FPS), total - 1})
        images = extract_frames(source, directory / "frames", numbers)
        samples = audio_samples(source, duration) if has_audio else None
        levels = _levels(samples) if has_audio else []
        raw = recognize(samples, duration) if recognize is not None and any(levels) else []
        words = [align_word(word, levels) for word in raw]
    except (ValueError, subprocess.CalledProcessError) as error:
        raise ProjectError(415, "UNSUPPORTED_MEDIA", "Nu pot decoda imaginea sau sunetul.") from error

    windows = []
    for i, (n, image) in enumerate(zip(numbers, images, strict=True)):
        start = n / FPS
        next_frame = numbers[i + 1] if i + 1 < len(numbers) else None
        end = next_frame / FPS if next_frame is not None else duration
        # Round up in integer ticks. Float seconds can turn 2.2 s into bin 111 instead of 110.
        stop = (next_frame * 50 + FPS - 1) // FPS if next_frame is not None else len(levels)
        windows.append({
            "frame": n, "start": start, "end": end, "image": str(image.relative_to(directory)),
            "word_indices": [j for j, w in enumerate(words) if w["start"] < end and w["end"] > start],
            # Include partially overlapping 20 ms measurements, even for the last 60 Hz tick.
            "rms_range": [n * 50 // FPS, stop] if has_audio else None,
        })
    status = ("no_audio" if not has_audio else "not_requested" if recognize is None
              else "ready" if words else "no_words")
    evidence = {"duration_s": duration, "fps": FPS, "has_audio": has_audio, "transcript_status": status,
                "asr_times": [[w["start"], w["end"]] for w in raw],
                "rms_step_s": 0.02, "rms": levels, "windows": windows}
    (directory / "index.json").write_text(json.dumps(evidence, allow_nan=False), encoding="utf-8")
    return words
