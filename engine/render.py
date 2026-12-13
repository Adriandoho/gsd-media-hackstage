"""Local renderer for the supported contract v1 fields and bound project media."""

import argparse
import json
import math
import subprocess
import textwrap
from collections.abc import Mapping
from dataclasses import dataclass
from fractions import Fraction
from functools import cached_property
from itertools import accumulate, groupby
from pathlib import Path
from tempfile import TemporaryDirectory

FPS = 60
RATE = 48_000
SAMPLES = RATE // FPS
MP4_INPUT = ["-protocol_whitelist", "file", "-f", "mov"]

# Force a local demuxer. File names never become path components or command options.
FORMATS = {
    ".mp4": ("video", "video/mp4", "mov"),
    ".jpg": ("image", "image/jpeg", "jpeg_pipe"),
    ".jpeg": ("image", "image/jpeg", "jpeg_pipe"),
    ".png": ("image", "image/png", "png_pipe"),
    ".webp": ("image", "image/webp", "webp_pipe"),
    ".wav": ("audio", "audio/wav", "wav"),
    ".mp3": ("audio", "audio/mpeg", "mp3"),
}


def local_input(path):
    return ["-protocol_whitelist", "file", "-f", FORMATS[path.suffix.lower()][2], "-i", str(path)]


# Burned into the source by the two local producers. Keep their reference
# lettering identical to the filters used to create those files.
PREVIS_LABEL = ("drawtext=font='Verdana\\:style=Bold':text='PREVIZ 3D  /  GENERAT CU AI':"
                "fontsize=12:fontcolor=white:x=12:y=12:box=1:boxborderw=5:boxcolor=black@0.60")
EXAMPLE_LABEL = "drawtext=font=Verdana:fontsize=14:text='GENERAT CU AI':fontcolor=white:x=14:y=14"
# Approximate the faint draft lettering only to locate it for replacement.
DRAFT_LABEL = "drawtext=font=Helvetica:fontsize=12:text='GENERAT CU AI':fontcolor=white:x=358:y=819"


@dataclass(frozen=True)
class Insert:
    src: str
    start: int
    end: int
    offset: int
    position: str
    still: bool


@dataclass(frozen=True)
class Music:
    src: str
    start: int
    end: int
    offset: int
    volume_db: float


@dataclass(frozen=True)
class Timeline:
    cuts: list[tuple[int, int]]
    zooms: list[tuple[int, int, float]]
    body: int
    tail: int
    lengths: list[int]
    effects: list[tuple[str, int, int]]
    broll: tuple[Insert, ...] = ()
    music: Music | None = None

    @property
    def frames(self):
        return self.body + self.tail


def _probe(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=start_time:stream", "-of", "json",
         *MP4_INPUT, str(path.resolve())],
        capture_output=True, check=True, timeout=15,
    )
    return json.loads(result.stdout)


def probe(path):
    return _probe(path)["streams"]


def source_info(path):
    """Measure the last video boundary from FFmpeg's common input time origin."""
    info = _probe(path)
    streams = info["streams"]
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    if not video or video.get("disposition", {}).get("attached_pic"):
        raise ValueError("Missing video")
    duration = number(float(video["duration"]))
    if not duration:
        raise ValueError("Empty video")
    origin = float(info["format"].get("start_time", 0))
    delay = float(video.get("start_time", origin)) - origin
    # fps=start_time=0 holds the first image until a delayed video track starts.
    return streams, number(round(duration + max(delay, 0), 6))


@dataclass(frozen=True)
class Picture:
    ratio: Fraction
    aspect: str
    legacy_vertical: bool

    def size(self, short_edge):
        # Bound both axes, including for anamorphic input. H.264 4:2:0 needs
        # even dimensions. The MP4 also carries the small rounding correction.
        stretch = max(self.ratio, 1 / self.ratio)
        long = 2 * round(short_edge * stretch / 2)
        short = short_edge
        if long > 4 * short_edge:
            long = 4 * short_edge
            short = 2 * round(long / stretch / 2)
        return (long, short) if self.ratio >= 1 else (short, long)


def picture(streams):
    """Resolve the actual display geometry separately from its human-readable label."""
    video = next((s for s in streams if s["codec_type"] == "video"), None)
    if not video:
        raise ValueError("Missing video")
    sar = video.get("sample_aspect_ratio", "1:1")
    if not isinstance(sar, str):
        raise ValueError("Invalid pixel aspect")
    if sar in ("N/A", "0:1"):
        sar = "1:1"
    numerator, denominator = map(int, sar.split(":"))
    width, height = video.get("width"), video.get("height")
    if any(type(n) is not int or n <= 0 for n in (width, height, numerator, denominator)):
        raise ValueError("Invalid dimensions or pixel aspect")
    ratio = Fraction(width * numerator, height * denominator)
    # FFmpeg autorotates the decoded picture before applying our filters.
    side_data = video.get("side_data_list", [])
    if not isinstance(side_data, list) or not all(isinstance(s, dict) for s in side_data):
        raise ValueError("Invalid video side data")
    rotation = next((s["rotation"] for s in side_data if "rotation" in s), 0)
    if type(rotation) not in (int, float) or rotation % 90:
        raise ValueError("Invalid rotation")
    if rotation % 180 == 90:
        width, height = height, width
        ratio = 1 / ratio
    if not Fraction(1, 12) <= ratio <= 12:
        raise ValueError("Too little space for the AI disclosure")
    # One pixel at preview scale has the same meaning for every input size.
    if abs(ratio * 960 - 540) <= 1:
        aspect = "9:16"
    elif max(ratio.numerator, ratio.denominator) <= 100:
        aspect = f"{ratio.numerator}:{ratio.denominator}"
    else:
        aspect = f"{float(ratio):.2f}:1" if ratio >= 1 else f"1:{float(1 / ratio):.2f}"
    return Picture(ratio, aspect, legacy_vertical=abs(width * 16 - height * 9) <= 16)


def number(value):
    if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
        raise ValueError("Expected finite, non-negative numbers")
    return value


def frame(seconds):
    # Snap each boundary once. Adjacent ranges share the same exclusive endpoint.
    return math.floor(number(seconds) * FPS + 0.5)


def interval(start, end, limit):
    a, b = frame(start), frame(end)
    if a >= b or b > limit:
        raise ValueError(f"Invalid frame range [{a}, {b}) for {limit} frames")
    return a, b


def _layer_ids(edit):
    """Check the wire shapes before any media lookup. Order fixes the FFmpeg input indices."""
    visuals, music = edit.get("broll"), edit.get("music")
    if not isinstance(visuals, list) or "music" not in edit:
        raise ValueError("Invalid media layers")
    ids = {}

    def add(item, required, optional):
        if (not isinstance(item, dict) or not required <= item.keys() <= required | optional
                or not isinstance(item["src"], str) or not item["src"].strip()):
            raise ValueError("Invalid layer fields")
        ids.setdefault(item["src"], len(ids) + 1)

    for item in visuals:
        add(item, {"src", "at", "duration"}, {"in", "position"})
    if music is not None:
        add(music, {"src", "volume_db"}, {"at", "in", "duration"})
    return ids


def _bound(assets, src):
    if not isinstance(assets, Mapping) or src not in assets:
        raise ValueError("Layer refers to an unbound asset")
    return assets[src]


def validate_layers(edit, length_ticks, assets):
    """Resolve visual intervals and music to the same half-open 60 Hz clock as cuts."""
    for src in _layer_ids(edit):
        info = _bound(assets, src)
        if not isinstance(info, Mapping) or "duration_s" not in info:
            raise ValueError("Missing layer metadata")
    inserts = []
    for item in edit["broll"]:
        src = item["src"]
        info = assets[src]
        still = info.get("kind") == "image"
        if not still and info.get("kind") != "video":
            raise ValueError("Expected an image or video")
        position = item.get("position", "full")
        if position not in ("full", "center", "top-left", "top-right", "bottom-left", "bottom-right"):
            raise ValueError("Invalid insert position")
        at = number(item["at"])
        start, end = interval(at, at + number(item["duration"]), length_ticks)
        offset = number(item.get("in", 0))
        if still and (offset or info["duration_s"] is not None):
            raise ValueError("A still image has no source time")
        if not still and frame(offset) + end - start > frame(info["duration_s"]):
            raise ValueError("Insert exceeds its source")
        inserts.append(Insert(src, start, end, frame(offset), position, still))

    track = edit["music"]
    if track is None:
        return tuple(inserts), None
    src = track["src"]
    info = assets[src]
    volume = track["volume_db"]
    if (info.get("kind") != "audio" or type(volume) not in (int, float)
            or not -60 <= volume <= 0):
        raise ValueError("Expected an audio asset and gain from -60 to 0 dB")
    at = number(track.get("at", 0))
    offset = frame(track.get("in", 0))
    available = frame(info["duration_s"]) - offset
    start = frame(at)
    if "duration" in track:
        start, end = interval(at, at + number(track["duration"]), length_ticks)
    else:
        end = min(length_ticks, start + available)
    if end <= start or end - start > available:
        raise ValueError("Music exceeds its source or the edit")
    return tuple(inserts), Music(src, start, end, offset, volume)


def _asset_info(path):
    """Probe the exact local file to be decoded, using only the allowed demuxer."""
    kind = FORMATS[path.suffix.lower()][0]
    if kind == "video":
        streams, duration = source_info(path)
        picture(streams)
    else:
        result = subprocess.run([
            "ffprobe", "-v", "error", *local_input(path), "-show_entries",
            "stream=codec_type,width,height:format=duration", "-of", "json",
        ], capture_output=True, check=True, timeout=15)
        info = json.loads(result.stdout)
        stream = info["streams"][0]
        if kind == "image":
            if stream["codec_type"] != "video" or not 0 < stream["width"] * stream["height"] <= 50_000_000:
                raise ValueError("Invalid still image")
            duration = None
        else:
            duration = number(float(info["format"]["duration"]))
            if stream["codec_type"] != "audio" or not duration:
                raise ValueError("Invalid audio")
    return {"kind": kind, "duration_s": duration}


def _layer_inputs(edit, assets, output):
    args, metadata = [], {}
    for src in _layer_ids(edit):
        path = _bound(assets, src)
        if (not isinstance(path, Path) or path.suffix.lower() not in FORMATS or path.is_symlink()
                or not path.is_file() or path.resolve() == output):
            raise ValueError("Expected a separate local media file")
        path = path.resolve()
        try:
            metadata[src] = _asset_info(path)
        except (KeyError, IndexError, OSError, subprocess.SubprocessError) as error:
            raise ValueError("Unreadable layer asset") from error
        args.extend(local_input(path))
    return args, metadata


_GRADE = {"brightness": (-0.3, 0.3), "contrast": (0.5, 1.5), "saturation": (0, 2), "warmth": (-0.5, 0.5)}
_MIN_FRAMES = {"blur": 1, "vignette": 1, "monochrome": 1, "fade-in": 2, "fade-out": 2,
               "dip-black": 3, "dip-white": 3, "dissolve": 4}


def _effects(edit, lengths):
    grade = edit.get("grade", {})
    if not isinstance(grade, dict) or grade.keys() - _GRADE.keys():
        raise ValueError("Invalid grade fields")
    for key, value in grade.items():
        low, high = _GRADE[key]
        if type(value) not in (int, float) or not low <= value <= high:
            raise ValueError("Invalid grade value")
    effects = edit.get("effects", [])
    if not isinstance(effects, list) or len(effects) > 64:
        raise ValueError("Invalid effects list")
    result = []
    edges = list(accumulate(lengths, initial=0))
    for item in effects:
        if not isinstance(item, dict) or item.keys() != {"kind", "at", "duration"}:
            raise ValueError("Invalid effect fields")
        kind, at = item["kind"], number(item["at"])
        start, end = interval(at, at + number(item["duration"]), edges[-1])
        if not isinstance(kind, str) or kind not in _MIN_FRAMES or end - start < _MIN_FRAMES[kind]:
            raise ValueError("Unknown or too short effect")
        if kind == "dissolve":
            mid = (start + end) // 2
            if mid not in edges[1:-1] or end - start > 2 * FPS:
                raise ValueError("Center the dissolve on a cut, up to 2 s")
            pos = edges.index(mid)
            if (start < edges[pos-1] or end > edges[pos+1]
                    or any(k == kind and a < end and start < b for k, a, b in result)):
                raise ValueError("Overlapping dissolve or insufficient footage")
        result.append((kind, start, end))
    return result


def segment_length(start, end, speed=1):
    if not 0.5 <= number(speed) <= 2:
        raise ValueError("Playback speed must be from 0.5 to 2")
    return max(1, math.floor((end - start) / speed + 0.5))


def validate(edit, asset_id, duration, *, assets=None):
    if edit["ai_label"] is not True:
        raise ValueError("Every preview requires ai_label: true")
    if edit["look"] != "original" and (edit["aspect"], edit["look"]) != ("9:16", "warm-contrast"):
        raise ValueError("Unsupported look or aspect")
    if not edit["segments"] or not isinstance(edit["segments"], list):
        raise ValueError("At least one segment is required")
    cuts, lengths = [], []
    for segment in edit["segments"]:
        if (not isinstance(segment, dict) or not {"src", "in", "out"} <= segment.keys()
                <= {"src", "in", "out", "speed"} or segment["src"] != asset_id):
            raise ValueError("Segment refers to an unbound asset")
        cuts.append(interval(segment["in"], segment["out"], frame(duration)))
        lengths.append(segment_length(*cuts[-1], segment.get("speed", 1)))
    length = sum(lengths)
    effects = _effects(edit, lengths)
    card = edit["end_card"]
    tail = 0 if card is None else frame(card["duration"])
    if card is not None and not tail:
        raise ValueError("End card must last at least one frame")
    if not isinstance(edit["captions"], list) or not isinstance(edit["zooms"], list):
        raise ValueError("Captions and zooms must be lists")
    for label in edit["captions"] + ([] if card is None else [card]):
        text = label["text"]
        if not isinstance(text, str) or not text.strip() or "\0" in text:
            raise ValueError("Invalid text")
    for caption in edit["captions"]:
        interval(caption["start"], caption["end"], length)
        if type(caption["emphasis"]) is not bool:
            raise ValueError("Invalid caption emphasis")
        if "position" in caption and caption["position"] not in ("top", "center", "bottom"):
            raise ValueError("Invalid caption position")
    zooms = []
    for zoom in edit["zooms"]:
        at = number(zoom["at"])
        start, end = interval(at, at + number(zoom["duration"]), length)
        scale = number(zoom["scale"])
        if not 1 <= scale <= 10 or any(a < end and b > start for a, b, _ in zooms):
            raise ValueError("Invalid scale or overlapping zooms")
        zooms.append((start, end, scale))
    broll, music = validate_layers(edit, length, assets)
    return Timeline(cuts, zooms, length, tail, lengths, effects, broll, music)


def _fit_text(text, width, size):
    """Keep short labels on one line and prefer whole words on longer ones."""
    # Estimate advances in em for the preview font. Only the drawn copy wraps.
    # Keep a generous inset for the caption box and the edges of the player.
    def advance(line):
        return sum(0.72 if (c.islower() and c not in "mw") or c.isdecimal() or c == " "
                   else 1.15 for c in line)

    available = width - 72
    size = max(14, size)
    if advance(text) * size <= available and len(text.splitlines()) <= 2:
        return text, size
    text = " ".join(text.split())
    # Split near the middle so a short last word does not occupy a line alone.
    spaces = [i for i, c in enumerate(text) if c == " "]
    if spaces:
        split = min(spaces, key=lambda i: abs(2*i - len(text)))
        text = text[:split] + "\n" + text[split+1:]
    size = min(size, int(available / max(map(advance, text.splitlines()))))
    if size >= 14:
        return text, size
    return textwrap.fill(text, max(1, int(available / (14 * 1.15)))), 14


@dataclass(frozen=True)
class _SourceLabel:
    width: int
    height: int
    lettering: str
    # Native pixel rectangle enclosing all letters and a narrow dark margin.
    crop: tuple[int, int, int, int]

    @staticmethod
    def _pixels(inputs, filters, count):
        pixels = subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-xerror", *inputs, "-map", "0:v:0",
            "-vf", f"{filters},format=yuv420p,extractplanes=y",
            "-frames:v", str(count), "-fps_mode", "passthrough", "-f", "rawvideo", "-",
        ], check=True, capture_output=True, timeout=60).stdout
        return pixels

    @cached_property
    def template(self):
        # A substitute font can extend beyond our crop. Check the entire
        # reference once so even the last letter must fit before we trust it.
        full = self._pixels(["-f", "lavfi", "-i", f"color=black:s={self.width}x{self.height}"],
                            self.lettering, 1)
        w, h, x, y = self.crop
        region = b"".join(full[i:i+w] for i in range(y*self.width+x, (y+h)*self.width+x, self.width))
        if len(full) != self.width * self.height or sum(v > 24 for v in full) != sum(v > 24 for v in region):
            raise ValueError("Incomplete disclosure template")
        return region

    def checker(self):
        # Ignore antialiased edges. Match strokes and spaces independently.
        region = self.template
        ink = [i for i, v in enumerate(region) if v >= 200]
        background = [i for i, v in enumerate(region) if v <= 24]
        if len(ink) < 100 or not background:
            raise ValueError("Unreadable disclosure template")

        def visible(strip):
            strokes = [strip[i] for i in ink]
            spaces = [strip[i] for i in background]
            light = sum(strokes) / len(strokes)
            dark = sum(spaces) / len(spaces)
            # Blender's translucent box varies with the scene. Require high
            # contrast and every sampled pixel on its own side of the midpoint.
            return light - dark >= 90 and max(spaces) < (light + dark) / 2 < min(strokes)

        return visible

    def matches(self, path, count, *, rendered=False):
        """Check the strokes and negative space of every letter on the 60 Hz grid."""
        w, h, x, y = self.crop
        size = w * h
        try:
            visible = self.checker()
            filters = f"scale={self.width}:{self.height}" if rendered else f"fps={FPS}:start_time=0"
            pixels = self._pixels([*MP4_INPUT, "-i", str(path)], f"{filters},crop={w}:{h}:{x}:{y}", count)
            if len(pixels) != count * size:
                return None
        except (OSError, ValueError, subprocess.SubprocessError):
            return None

        return [visible(pixels[i:i+size]) for i in range(0, len(pixels), size)]


class _DraftLabel(_SourceLabel):
    """Locate a faint 480p inscription. A match always requires fresh lettering."""

    def checker(self):
        # Native column boundaries of the eleven letters in GENERAT CU AI.
        # A partial mark or a bright rectangle must not select this corner.
        columns = (0, 10, 18, 26, 34, 43, 50, 59, 69, 79, 89, 96)
        glyphs = []
        region = self.template
        for left, right in zip(columns, columns[1:]):
            area = [i for i in range(len(region)) if left <= i % self.crop[0] < right]
            ink = [i for i in area if region[i] >= 100]
            gaps = [i for i in area if region[i] < 32]
            if not ink or not gaps:
                raise ValueError("Incomplete draft lettering")
            glyphs.append((ink, gaps))

        def visible(strip):
            # Location threshold only. The output must still pass the 90-level check.
            return all(sum(strip[i] for i in ink) / len(ink) - sum(strip[i] for i in gaps) / len(gaps)
                       >= 14 for ink, gaps in glyphs)

        return visible

    @staticmethod
    def replacement(width, height, scale):
        # Opaque backing covers the faint strokes. Verify the new text on the
        # actual output grid, using the same contrast test as every reused mark.
        lettering = (f"drawtext=font='Verdana\\:style=Bold':text='GENERAT CU AI':fontcolor=white:"
                     f"fontsize={14*scale}:x=w-tw-{32*scale}:y=h-th-{28*scale}:"
                     f"box=1:boxcolor=black:boxborderw={9*scale}|{12*scale}")
        return _SourceLabel(width, height, lettering,
                            (118*scale, 18*scale, width-150*scale, height-42*scale))


def _existing_label(streams, source, plan):
    """Map recognized labels to the output frames where they can stay in place."""
    video = next(s for s in streams if s["codec_type"] == "video")
    size = video["width"], video["height"]
    last = max(end for _, end in plan.cuts)
    if (max(last, plan.frames) > 120 * FPS or video.get("sample_aspect_ratio", "1:1") != "1:1"
            or any(side.get("rotation") for side in video.get("side_data_list", []))):
        return None, []
    if size == (360, 640):
        label = _SourceLabel(*size, EXAMPLE_LABEL, (116, 14, 12, 12))
    elif size in ((288, 512), (512, 288), (384, 384)):
        label = _SourceLabel(*size, PREVIS_LABEL, (188, 14, 10, 10))
    elif size == (480, 854):
        label = _DraftLabel(*size, DRAFT_LABEL, (96, 16, 358, 816))
    else:
        return None, []
    matches = label.matches(source, last)
    if not matches:
        return None, []
    # For retimed segments reuse the native mark only if it exists throughout.
    # The final contrast check still covers every retained output frame.
    keep = []
    for (a, b), size in zip(plan.cuts, plan.lengths, strict=True):
        keep.extend(matches[a:b] if size == b - a else [all(matches[a:b])] * size)
    for _, a, b in plan.effects:
        keep[a:b] = [False] * (b - a)
    for a, b, scale in plan.zooms:
        if scale > 1:
            keep[a:b] = [False] * (b - a)
    # A full insert or an upper inset can hide a native mark. Burn fresh
    # lettering after those layers. The usual output check still covers all reused marks.
    for insert in plan.broll:
        if insert.position in ("full", "top-left", "top-right"):
            keep[insert.start:insert.end] = [False] * (insert.end - insert.start)
    return label, keep + [False] * plan.tail


def _label_timing(keep):
    """Default to the standard label. Bound the expression for flickering inputs."""
    if not any(keep):
        return ""
    ranges = []
    start = 0
    for covered, group in groupby(keep):
        end = start + sum(1 for _ in group)
        if not covered:
            ranges.append(f"between(n,{start},{end-1})")
            if len(ranges) > 64:
                return ""
        start = end
    return "+".join(ranges) or "0"


def _overlay(steps, base, index, input_id, insert, width, height, pixel):
    """Composite in list order after the source look and before all lettering."""
    full = insert.position == "full"
    w, h = (width, height) if full else (width * 2 // 5, height * 2 // 5)
    # Respect autorotation and the decoded display aspect, including non-square
    # pixels. The compositor operates on an even 4:2:0 grid.
    ratio = f"(dar*{pixel.denominator}/{pixel.numerator})"
    resize = (f"scale=w='max(2,trunc(min({w},{h}*{ratio})/2)*2)':"
              f"h='max(2,trunc(min({h},{w}/{ratio})/2)*2)'")
    trim = ("trim=end_frame=1" if insert.still else
            f"fps={FPS}:start_time=0,trim=start_frame={insert.offset}:"
            f"end_frame={insert.offset + insert.end - insert.start}")
    steps.append(f"[{input_id}:v:0]{trim},settb=1/{FPS},setpts=N+{insert.start},"
                 f"{resize},setsar=1,format=yuva420p[layer{index}]")
    enable = f"enable='between(n,{insert.start},{insert.end-1})'"
    if full:
        steps.append(f"{base}drawbox=color=black:t=fill:{enable}[black{index}]")
        base = f"[black{index}]"
    if full or insert.position == "center":
        x, y = "(W-w)/2", "(H-h)/2"
    else:
        x = "W-w" if insert.position.endswith("right") else "0"
        y = "H-h" if insert.position.startswith("bottom") else "0"
    # The main track owns EOF. Hold a still until its exclusive end frame.
    result = f"[composite{index}]"
    steps.append(f"{base}[layer{index}]overlay=x={x}:y={y}:repeatlast=1:{enable}{result}")
    return result


def _join_video(steps, plan):
    # Hold the last outgoing and first incoming frames as transition handles.
    # The crossfade consumes exactly that padding. Neither speech nor edit times move.
    cuts = {(a + b) // 2: (a, b) for kind, a, b in plan.effects if kind == "dissolve"}
    groups = []
    total = 0
    for i, size in enumerate(plan.lengths):
        start = total
        total += size
        if start not in cuts:
            groups.append((f"[v{i}]", start))
            continue
        a, b = cuts[start]
        left, offset = groups.pop()
        steps.append(f"{left}tpad=stop_mode=clone:stop={b-start},settb=1/{FPS},setpts=N,fps={FPS}[left{i}]")
        steps.append(f"[v{i}]tpad=start_mode=clone:start={start-a},settb=1/{FPS},setpts=N,fps={FPS}[right{i}]")
        steps.append(f"[left{i}][right{i}]xfade=transition=fade:duration={(b-a)/FPS:.8f}:"
                     f"offset={(a-offset)/FPS:.8f},settb=1/{FPS},setpts=N,format=yuv420p[join{i}]")
        groups.append((f"[join{i}]", offset))
    return "".join(track for track, _ in groups), f"concat=n={len(groups)}:v=1:a=0"


def _source_effects(grade, timed, short_edge):
    if any(key in grade for key in ("brightness", "contrast", "saturation")):
        yield (f"eq=brightness={grade.get('brightness', 0)}:contrast={grade.get('contrast', 1)}:"
               f"saturation={grade.get('saturation', 1)}")
    if warmth := grade.get("warmth"):
        yield f"colorbalance=rm={warmth}:bm={-warmth}"
    filters = {"blur": f"gblur=sigma={short_edge / 90}", "vignette": "vignette=angle=PI/4",
               "monochrome": "hue=s=0"}
    for kind, a, b in timed:
        enable = f"enable='between(n,{a},{b-1})'"
        if kind in filters:
            yield f"{filters[kind]}:{enable}"
        elif kind.startswith("fade-"):
            yield f"fade=t={kind[5:]}:s={a}:n={b-a-1}:{enable}"
        elif kind.startswith("dip-"):
            mid = (a + b) // 2
            yield f"fade=t=out:s={a}:n={mid-a}:c={kind[4:]}:enable='between(n,{a},{mid-1})'"
            yield f"fade=t=in:s={mid}:n={b-mid}:c={kind[4:]}:enable='between(n,{mid},{b-1})'"


def graph(edit, plan, work, has_audio, display, short_edge, label_timing="", replacement=""):
    width, height = display.size(short_edge)
    steps = []
    # Trim video and audio on the same grid, then concatenate each track independently.
    for i, (start, end) in enumerate(plan.cuts):
        size = plan.lengths[i]
        samples = size * SAMPLES
        speed = edit["segments"][i].get("speed", 1)
        retime, tempo = "", ""
        if speed != 1:
            # Give fps one spare frame and flush atempo's overlap window before
            # trimming both tracks to the exact same number of 60 Hz ticks.
            retime = (f"tpad=stop_mode=clone:stop=1,settb=1/60000,setpts=(PTS-STARTPTS)/{speed},"
                      f"fps={FPS}:start_time=0,trim=end_frame={size},")
            tempo = (f"apad=pad_len=4096,atempo={speed},apad=whole_len={samples},"
                     f"atrim=end_sample={samples},asetpts=N/SR/TB,")
        steps.append(
            f"[0:v:0]fps={FPS}:start_time=0,trim=start_frame={start}:end_frame={end},"
            f"{retime}setpts=PTS-STARTPTS,scale={width}:{height},setsar=1,format=yuv420p[v{i}]"
        )
        if has_audio:
            # Five milliseconds on each edge guards against a click at the join.
            fade = RATE // 200
            steps.append(
                f"[0:a:0]aresample={RATE}:first_pts=0,aformat=channel_layouts=stereo,"
                f"apad=whole_len={end*SAMPLES},atrim=start_sample={start*SAMPLES}:"
                f"end_sample={end*SAMPLES},asetpts=PTS-STARTPTS,{tempo}afade=in:ns={fade},"
                f"afade=out:ss={samples-fade}:ns={fade}[a{i}]"
            )
    count = len(plan.cuts)
    video, join = _join_video(steps, plan)
    audio = "".join(f"[a{i}]" for i in range(count))
    total_samples = plan.frames * SAMPLES
    inputs = _layer_ids(edit)
    mix = plan.music
    main = "[original]" if mix else "[audio]"
    if has_audio:
        steps.append(f"{audio}concat=n={count}:v=0:a=1,apad=whole_len={total_samples}{main}")
    else:
        steps.append(f"anullsrc=r={RATE}:cl=stereo,atrim=end_sample={total_samples}{main}")
    if mix:
        start = mix.offset * SAMPLES
        end = start + (mix.end - mix.start) * SAMPLES
        steps.append(
            f"[{inputs[mix.src]}:a:0]aresample={RATE}:first_pts=0,aformat=channel_layouts=stereo,"
            f"atrim=start_sample={start}:end_sample={end},asetpts=PTS-STARTPTS,"
            f"volume={mix.volume_db}dB,adelay={mix.start*SAMPLES}S:all=1[music]"
        )
        steps.append("[original][music]amix=inputs=2:duration=first:normalize=0[audio]")

    # Output-time effects. Zoom precedes all lettering, including the persistent label.
    factor = "1"
    for a, b, scale in plan.zooms:
        factor = f"if(between(on,{a},{b-1}),{scale},{factor})"
    effects = [join]
    if plan.zooms:
        effects.append(f"zoompan=z='{factor}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':"
                       f"d=1:s={width}x{height}:fps={FPS}")
    if edit["look"] == "warm-contrast":
        effects.extend(["eq=contrast=1.05:saturation=1.04", "colorbalance=rm=0.035:bm=-0.035"])
    effects.extend(_source_effects(edit.get("grade", {}), plan.effects, short_edge))
    if plan.tail:
        effects.append(f"tpad=stop={plan.tail}:color=0x101A20")
    # concat signals EOF in microseconds. After zoompan, tpad can carry that
    # value into a 1/FPS time base. Rebuild continuous presentation timestamps.
    pixel = display.ratio * Fraction(height, width)
    effects.extend([f"settb=1/{FPS}", "setpts=N", f"setsar={pixel.numerator}/{pixel.denominator}:max=65535"])

    if plan.broll:
        steps.append(video + ",".join(effects) + "[base]")
        video = "[base]"
        for index, insert in enumerate(plan.broll):
            video = _overlay(steps, video, index, inputs[insert.src], insert, width, height, pixel)
        effects = []

    def lettering(text, size, color, position, options):
        # Only generated names enter the graph. Keep quotes, percent signs and
        # filter syntax in user text literal, including FFmpeg expansion tokens.
        name = f"label{len(effects)}.txt"
        (work / name).write_text(text, encoding="utf-8")
        effects.append(
            f"drawtext=font='Verdana\\:style=Bold':textfile={name}:expansion=none:"
            f"fontsize={size}:fontcolor={color}:{position}:{options}"
        )

    # Break lines once in preview coordinates. Render the same layout directly
    # at output resolution, even when the two encodes round odd sizes differently.
    layout_width, layout_height = display.size(540)
    unit = min(layout_width / 540, layout_height / 420)
    scale = short_edge // 540

    label_y = max(14, round(layout_height/24))
    label_size = max(12, round(14*unit))
    # Keep the top caption box below the disclosure even on wide frames.
    top = (label_y + label_size + 8 + 12 + 8) * scale
    positions = {"top": f"max({top}\\,(h-th)*0.09)", "center": "(h-th)/2", "bottom": "(h-th)*0.82"}
    default_position = "bottom" if edit["look"] == "original" else "center"

    def centered(text, size, color, options, *, position="center"):
        text, size = _fit_text(text, layout_width, round(size * unit))
        y = positions[position]
        lettering(text, size * scale, color, f"x=(w-tw)/2:y={y}", "text_align=C:" + options)
        return len(text.splitlines()) * size

    for caption in edit["captions"]:
        a, b = frame(caption["start"]), frame(caption["end"])
        color = "0xFFE28B" if caption["emphasis"] else "white"
        centered(caption["text"], 38, color,
                 f"box=1:boxcolor=0x091318@0.91:boxborderw={12*scale}|{16*scale}:"
                 f"enable='between(n,{a},{b-1})'",
                 position=caption.get("position", default_position))
    if plan.tail:
        title = centered(edit["end_card"]["text"], 48, "white", f"enable='gte(n,{plan.body})'")
        # Leave space for the lower half of a multi-line title and line leading.
        offset = max(round(66 * unit), math.ceil(0.75 * title) + 8)
        effects.append(f"drawbox=x=(iw-{56*scale})/2:y=ih/2+{offset*scale}:w={56*scale}:h={4*scale}:"
                       f"c=0xFFE28B:t=fill:enable='gte(n,{plan.body})'")
    if replacement and label_timing:
        effects.append(f"{replacement}:enable='not({label_timing})'")
    enable = f":enable='{label_timing}'" if label_timing else ""
    lettering("GENERAT CU AI", label_size*scale, "white",
              f"x={max(14, round(32*unit))*scale}:y={label_y*scale}",
              f"box=1:boxcolor=0x091318@0.84:boxborderw={8*scale}|{10*scale}{enable}")
    steps.append(video + ",".join(effects) + "[video]")
    return ";\n".join(steps)


def render(edit, source, output, asset_id="asset_001", *, quality="preview", assets=None):
    if quality not in ("preview", "final"):
        raise ValueError("Invalid render quality")
    short_edge = 1080 if quality == "final" else 540
    source, output = source.resolve(), output.resolve()
    if not source.is_file() or source == output or output.suffix.lower() != ".mp4":
        raise ValueError("Supply a local source and a separate .mp4 output")
    streams, duration = source_info(source)
    display = picture(streams)
    # Previously saved UGC edits used a one-pixel tolerance on coded dimensions.
    legacy = display.legacy_vertical and edit["look"] == "warm-contrast" and edit["aspect"] == "9:16"
    if edit["aspect"] != display.aspect and not legacy:
        raise ValueError("Edit aspect does not match the displayed source")
    inputs, metadata = _layer_inputs(edit, assets, output)
    plan = validate(edit, asset_id, duration, assets=metadata)
    has_audio = any(s["codec_type"] == "audio" for s in streams)

    def encode(work, target, timing, replacement=""):
        filters = graph(edit, plan, work, has_audio, display, short_edge, timing, replacement)
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", *MP4_INPUT, "-i", str(source), *inputs,
            "-filter_complex", filters, "-map", "[video]", "-map", "[audio]",
            # FFmpeg can copy source tags and chapters even with explicit stream maps.
            "-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1",
            "-r", str(FPS), "-fps_mode", "cfr",
            "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
            "-qp", "16", "-g", "30", "-sc_threshold", "0", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(target),
        ], cwd=work, check=True, stderr=subprocess.PIPE, timeout=300)
        result = {s["codec_type"]: s for s in probe(target)}
        if ((result["video"]["width"], result["video"]["height"]) != display.size(short_edge)
                or abs(picture([result["video"]]).ratio - display.ratio) > 0.0001):
            raise ValueError("Render does not match the source geometry")
        if (int(result["video"]["nb_frames"]) != plan.frames
                or abs(float(result["video"]["duration"]) - plan.frames / FPS) > 0.00001
                or abs(float(result["audio"]["duration"]) - plan.frames / FPS) > 1 / FPS):
            raise ValueError("Render does not match the requested duration")

    # Only publish after checking the actual encoded frames. Captions, colour
    # changes or an interrupted check can invalidate the source evidence.
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        work = Path(tmp)
        label, keep = _existing_label(streams, source, plan)
        timing = _label_timing(keep)
        replacement = ""
        if timing and isinstance(label, _DraftLabel):
            label = label.replacement(*display.size(short_edge), short_edge // 540)
            replacement = label.lettering
        target = work / "render.mp4"
        encode(work, target, timing, replacement)
        if timing:
            visible = label.matches(target, plan.frames, rendered=True)
            if visible is None or any(required and not ok for required, ok in zip(keep, visible, strict=True)):
                target = work / "fully-labelled.mp4"
                encode(work, target, "")
        target.replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("edit", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--asset-id", default="asset_001")
    args = parser.parse_args()
    try:
        render(json.loads(args.edit.read_text(encoding="utf-8")), args.source, args.output, args.asset_id)
    except (OSError, KeyError, TypeError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Cannot render preview: {error}\n")
