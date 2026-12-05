"""Render one bounded PixelForge character slot with the SpriteKiln CPU renderer."""

import base64
import hashlib
import json
import os
import re
import sys
import tempfile
from importlib.metadata import version
from pathlib import Path

from spritekiln.anim import frames_of
from spritekiln.pipeline import get_spec, render_frame
from spritekiln.render import Camera
from spritekiln.spec import DIRECTIONS8


def scratch_root():
    root = str(Path.cwd())
    if os.name != "nt" or root.startswith("\\\\?\\"):
        return root
    if root.startswith("\\\\"):
        return "\\\\?\\UNC\\" + root[2:]
    return "\\\\?\\" + root


def render(request):
    if version("spritekiln") != "0.4.0":
        raise ValueError("Unexpected SpriteKiln version")
    action, direction, color = request["action"], request["direction"], request["color"]
    yaws = dict(DIRECTIONS8)
    if action not in ("idle", "walk") or direction not in yaws:
        raise ValueError("Unsupported animation slot")
    if not re.fullmatch(r"#[a-f0-9]{6}", color):
        raise ValueError("Invalid coat color")
    rgb = tuple(int(color[i:i + 2], 16) for i in (1, 3, 5))
    ramp = ["#" + "".join(f"{min(255, round(c * f + b)):02x}" for c in rgb)
            for f, b in ((0.30, 5), (0.54, 8), (0.82, 8), (1, 4), (0.85, 42))]
    model = {
        "extends": "humanoid",
        "name": "pixelforge-explorer",
        "size": 64,
        "remove": ["use.sword"],
        "mirror": False,
        "materials": {"cloth": {"ramp": ramp}},
        "parts": {"pack": {"material": "leather", "space": "pelvis", "prims": [
            {"ellipsoid": {"c": [0.05, 0.33, -0.19], "r": [0.16, 0.20, 0.13]}}
        ]}},
        "sockets": {"main_hand": {"bone": "wrist_R"}, "back": {"bone": "pelvis", "pos": [0.05, 0.33, -0.25]}},
    }
    yaw = yaws[direction]
    with tempfile.TemporaryDirectory(prefix="spritekiln-", dir=scratch_root()) as temp:
        path = Path(temp) / "explorer.yaml"
        path.write_text(json.dumps(model), encoding="utf-8")
        spec = get_spec(str(path), draft=True)
        poses = frames_of(spec, action, yaw)
        if not 2 <= len(poses) <= 8:
            raise ValueError("Unexpected frame count")
        pivot = [round(v) for v in Camera.from_spec(spec).project([0., 0., 0.])]
        frames = []
        for env, duration, events in poses:
            frame = render_frame(spec, env, yaw, force=True, maps=True)
            frames.append({
                "rgba": base64.b64encode(frame.img.tobytes()).decode("ascii"),
                "durationMs": duration, "events": events,
                "anchors": {name: [pivot[i] + round(point[i]) for i in range(2)]
                            for name, point in frame.sockets.items() if point is not None},
                "normalSha256": hashlib.sha256(frame.normal.tobytes()).hexdigest(),
            })
        return {"pivot": pivot, "yaw": yaw, "light": spec["light"], "frames": frames}


if __name__ == "__main__":
    if sys.argv[1:] == ["--probe"]:
        sys.exit(0 if version("spritekiln") == "0.4.0" else 1)
    data = sys.stdin.buffer.read(2049)
    if len(data) > 2048:
        raise ValueError("Input limit exceeded")
    print(json.dumps(render(json.loads(data)), allow_nan=False, separators=(",", ":")))
