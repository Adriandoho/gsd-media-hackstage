"""Reproduce the two contract previews using only synthetic picture and sound."""

import json
import math
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from .render import FPS, RATE, render

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "contract" / "examples"
MEDIA = ROOT / "media" / "a01"


def dial():
    """A rotating test dial makes scale, motion, and discontinuities visible."""
    events = [
        "[Script Info]", "ScriptType: v4.00+", "PlayResX: 540", "PlayResY: 960",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, Bold, BorderStyle, Outline, Shadow, Alignment",
        "Style: Default,Verdana,16,&H00FFFFFF,0,1,0,0,7",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    def mark(body, rgb, tags=""):
        bgr = rgb[4:] + rgb[2:4] + rgb[:2]
        events.append(r"Dialogue: 0,0:00:00.00,0:00:08.00,Default,,0,0,0,,"
                      + r"{\c&H" + bgr + "&" + tags + "}" + body)

    def disk(radius, color):
        points = [f"{round(270+radius*math.cos(i*math.pi/90))} "
                  f"{round(480+radius*math.sin(i*math.pi/90))}" for i in range(180)]
        mark("m " + points[0] + " l " + " ".join(points[1:]), color, r"\pos(0,0)\p1")

    sea, gold, paper = "0C222A", "E6BE75", "F2F1DF"
    for radius, color in [(209, gold), (207, sea), (198, "496067"), (197, sea),
                          (154, "2B454C"), (153, sea)]:
        disk(radius, color)
    for i in range(60):
        major = i % 5 == 0
        x, y = (3, 319) if major else (1, 305)
        mark(f"m {270-x} 294 l {270+x} 294 {270+x} {y} {270-x} {y}",
             gold if major else "91B4B5", rf"\pos(0,0)\org(270,480)\frz{i*6}\p1")
    mark("G S D", paper, r"\an5\pos(270,406)\b1\fs18")
    mark("60 FPS", "91B4B5", r"\an5\pos(270,569)\fs13")
    mark("m 265 480 l 201 439 199 428 211 429 275 471 375 404 386 404 381 415 275 485",
         paper, r"\pos(0,0)\p1")
    mark("m 268 306 l 272 306 272 516 268 516", "FF734B",
         r"\pos(0,0)\org(270,480)\frz0\t(0,8000,\frz-360)\p1")
    disk(10, gold)
    disk(4, sea)
    mark("SEMNAL DE TEST", paper, r"\an5\pos(270,190)\fs16\fsp3")
    mark("CADRU SURSĂ", paper, r"\an5\pos(270,728)\fs14\fsp2")
    return "\n".join(events) + "\n"


def make_source(output):
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as tmp:
        (Path(tmp) / "dial.ass").write_text(dial(), encoding="utf-8")
        # A distinct 880 Hz marker fills exactly the discarded gap between takes.
        pitch = "if(lt(t,3.10),440,if(lt(t,3.85),880,660))"
        tone = f"aevalsrc='0.08*sin(2*PI*t*{pitch})':s={RATE}:d=8"
        background = (f"gradients=s=540x960:r={FPS}:d=8:c0=0x29535A:c1=0x09131F:"
                      "x0=0:y0=0:x1=539:y1=959:speed=0:seed=1")
        counter = (r"ass=dial.ass,drawtext=font=Menlo:fontsize=34:fontcolor=0xFFE28B:"
                   r"text='%{eif\:n\:d\:3}':x=(w-tw)/2:y=757")
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", background,
            "-f", "lavfi", "-i", tone, "-vf", counter, "-pix_fmt", "yuv420p",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "13", "-c:a", "aac",
            "-b:a", "160k", "source.mp4",
        ], cwd=tmp, check=True)
        (Path(tmp) / "source.mp4").replace(output)


def examples(directory):
    source = directory / "source.mp4"
    make_source(source)
    upload = json.loads((EXAMPLES / "upload.json").read_text(encoding="utf-8"))
    outputs = []
    for name in ("edit.json", "edit-v2.json"):
        edit = json.loads((EXAMPLES / name).read_text(encoding="utf-8"))
        output = directory / f"preview_v{edit['version']}.mp4"
        render(edit, source, output, asset_id=upload["asset_id"])
        outputs.append(output)
    return outputs


if __name__ == "__main__":
    for path in examples(MEDIA):
        print(path)
