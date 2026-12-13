"""Map a creator's source selection onto a fresh edit clock at the renderer's rate."""

from .render import FPS, frame, interval, segment_length, validate


def _map(t, start, end, size):
    """Round shared boundaries once, including the two endpoints."""
    return ((t - start) * size * 2 + end - start) // (2 * (end - start))


def _intersections(plan, selected, lengths):
    """Map old to new edit ticks through their common source frames."""
    new = 0
    for (start, end), size in zip(selected, lengths, strict=True):
        old = 0
        for (a, b), old_size in zip(plan.cuts, plan.lengths, strict=True):
            left, right = max(a, start), min(b, end)
            if left < right:
                x, y = (old + _map(t, a, b, old_size) for t in (left, right))
                u, v = (new + _map(t, start, end, size) for t in (left, right))
                if x < y and u < v:
                    yield x, y, u, v
            old += old_size
        new += size


def _pieces(start, end, windows):
    for a, b, u, v in windows:
        left, right = max(a, start), min(b, end)
        if left < right:
            at, stop = (u + _map(t, a, b, v - u) for t in (left, right))
            if at < stop:
                yield left, right, at, stop


def _retime(items, windows, *, timed=False):
    output = []
    for item in items:
        start = item["at" if timed else "start"]
        end = start + item["duration"] if timed else item["end"]
        parts = list(_pieces(frame(start), frame(end), windows))
        if item.get("kind") == "dissolve" and parts:
            # A dissolve belongs to one particular cut. Never move it onto a different pair.
            if (len(parts) != 2 or parts[0][1] != parts[1][0] or parts[0][3] != parts[1][2]
                    or parts[0][1] != (frame(start) + frame(end)) // 2):
                raise ValueError("Specify transitions for this new cut")
            parts = [(parts[0][0], parts[1][1], parts[0][2], parts[1][3])]
        elif "kind" in item and len(parts) > 1:
            # Keep one continuous transition across retained adjacent clips.
            merged = []
            for left, right, at, stop in parts:
                if merged and merged[-1][1] == left and merged[-1][3] == at:
                    old, _, new, _ = merged.pop()
                    merged.append((old, right, new, stop))
                else:
                    merged.append((left, right, at, stop))
            parts = merged
        for _, _, at, stop in parts:
            output.append(item | ({"at": at / FPS, "duration": (stop - at) / FPS} if timed
                                  else {"start": at / FPS, "end": stop / FPS}))
    if items and "kind" in items[0]:
        return output  # Layer order matters.
    return sorted(output, key=lambda item: item["at" if timed else "start"])


def _retime_layers(plan, edit, windows):
    """Retain the same visible content when cuts trim, split or reorder an insert."""
    def parts(layer, original, still=False):
        for left, right, at, stop in _pieces(layer.start, layer.end, windows):
            item = original | {"at": at / FPS, "duration": (stop - at) / FPS}
            if not still:
                if right - left != stop - at:
                    raise ValueError("Specify a new interval for this independent layer")
                item["in"] = (layer.offset + left - layer.start) / FPS
            yield item

    visuals = [piece for layer, original in zip(plan.broll, edit["broll"], strict=True)
               for piece in parts(layer, original, layer.still)]
    audio = list(parts(plan.music, edit["music"])) if plan.music else []
    # The contract has a single continuous overlay track. Joining discontinuous
    # music silently would invent a new sound edit.
    if len(audio) > 1:
        merge = audio[0].copy()
        for item in audio[1:]:
            if (frame(merge["at"] + merge["duration"]) != frame(item["at"])
                    or frame(merge["in"] + merge["duration"]) != frame(item["in"])):
                raise ValueError("Provide the new music interval explicitly after this cut")
            merge["duration"] += item["duration"]
        audio = [merge]
    return {"broll": visuals, "music": audio[0] if audio else None}


def recut(edit, upload, keep, *, assets=None):
    """Use only the model's explicit ranges. Never infer a cut or change the source."""
    duration, asset = upload["duration_s"], upload["asset_id"]
    plan = validate(edit, asset, duration, assets=assets)
    if not 1 <= len(keep) <= 64:
        raise ValueError("Invalid selection size")
    selected, requested, segments, lengths = [], [], [], []
    for span in keep:
        start, end = span["start"], span["end"]
        a, b = interval(start, end, frame(duration))
        if (end > duration and end != frame(duration) / FPS) or any(
                start < right and end > left for left, right in requested):
            raise ValueError("Invalid or overlapping source ranges")
        speeds = {s.get("speed", 1) for s, (x, y) in zip(edit["segments"], plan.cuts, strict=True)
                  if a < y and x < b}
        if "speed" not in span and len(speeds) > 1:
            raise ValueError("Split different playback rates into separate segments")
        speed = span.get("speed", next(iter(speeds), 1))
        lengths.append(segment_length(a, b, speed))
        requested.append((start, end))
        selected.append((a, b))
        segment = {"src": asset, "in": a / FPS, "out": b / FPS}
        if speed != 1:
            segment["speed"] = speed
        segments.append(segment)
    if selected == plan.cuts and lengths == plan.lengths:
        raise ValueError("No timeline change")
    windows = list(_intersections(plan, selected, lengths))
    result = edit | _retime_layers(plan, edit, windows) | {
        "segments": segments, "captions": _retime(edit["captions"], windows),
        "zooms": _retime(edit["zooms"], windows, timed=True)}
    if "effects" in edit:
        result["effects"] = _retime(edit["effects"], windows, timed=True)
    return result
