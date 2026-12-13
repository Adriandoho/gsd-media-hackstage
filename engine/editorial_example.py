"""Private Mac calibration material. Never use these synthetic clips as submissions."""

import hashlib
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp
from uuid import uuid4

from .analysis import SAMPLE_RATE, audio_samples
from .render import EXAMPLE_LABEL


def _speech(path, text):
    subprocess.run(["say", "-v", "Ioana", "-r", "165", "-o", str(path), text], check=True)
    return subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(SAMPLE_RATE),
        "-f", "s16le", "-",
    ])


def _picture(start, stop):
    # An irrelevant moving dot is present in both gaps. Only the screen changes.
    active = f"enable='between(t,{start},{stop})'"
    return ",".join([
        EXAMPLE_LABEL,
        "drawtext=font=Verdana:fontsize=32:text='●':fontcolor=orange:x='150+120*sin(t*5)':y=80",
        "drawbox=x=122:y=132:w=116:h=376:color=0x284854:t=fill",
        "drawbox=x=285:y=289:w=14:h=38:color=0xe6b674:t=fill",
        "drawbox=x=70:y=218:w=220:h=204:color=0xcad4d9:t=fill",
        "drawbox=x=77:y=225:w=206:h=190:color=0x090f16:t=fill",
        f"drawbox=x=77:y=225:w=206:h=190:color=0x45ef8c:t=fill:{active}",
        f"drawtext=font=Menlo:fontsize=50:text='12.45':fontcolor=0x082b21:x=(w-tw)/2:y=292:{active}",
    ])


def make_pair(directory):
    """Return a private answer key, separate from the randomised reviewer inputs."""
    directory.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory() as tmp:
        phrase = _speech(Path(tmp) / "one.aiff", "Așa se aprinde ecranul.")
        ending = _speech(Path(tmp) / "end.aiff", "Și asta e tot.")
    take = phrase + bytes(2 * SAMPLE_RATE * 2)
    pcm = take * 2 + ending
    hashes = set()
    key = {}
    for i in range(2):
        start = round((i * len(take) + len(phrase)) / (2 * SAMPLE_RATE) + 0.35, 3)
        stop = start + 0.9
        path = directory / f"{uuid4().hex[:8]}.mp4"
        subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=0x0c222a:s=360x640:r=30",
            "-f", "s16le", "-ar", str(SAMPLE_RATE), "-ac", "1", "-i", "-",
            "-vf", _picture(start, stop), "-c:v", "libx264", "-preset", "veryfast",
            "-c:a", "aac", "-shortest", "-map_metadata", "-1", str(path),
        ], input=pcm, check=True)
        digest = hashlib.sha256(audio_samples(path, len(pcm) / (2 * SAMPLE_RATE))).hexdigest()
        hashes.add(digest)
        key[path.name] = [start, round(stop, 3)]
    if len(hashes) != 1:
        raise ValueError("The two decoded audio tracks differ")
    return {"audio_sha256": hashes.pop(), "events": key}


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1] / "media"
    root.mkdir(exist_ok=True)
    target = Path(mkdtemp(dir=root, prefix="blind-"))
    print(target)
    print(json.dumps(make_pair(target)))
