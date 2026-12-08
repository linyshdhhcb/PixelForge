"""Build a frozen model-searchable snapshot from redistributable local ZIPs."""
import hashlib
import io
import json
import re
import sys
import zipfile
from collections import Counter
from pathlib import Path

from PIL import Image, UnidentifiedImageError

ROOT = Path(__file__).resolve().parent


def names(value):
    if isinstance(value, dict):
        return list(value)
    if isinstance(value, list):
        return [item["name"] for item in value if isinstance(item, dict) and isinstance(item.get("name"), str)]
    return []


def identifiers(values, limit):
    return list(dict.fromkeys(v for v in values if isinstance(v, str)
                              and re.fullmatch(r"[\w .-]{1,48}", v)))[:limit]


def recipe(data):
    obj = json.loads(data)
    if not isinstance(obj, dict):
        return
    kind = obj.get("format", "")
    frames = obj.get("frames", [])
    if not isinstance(frames, list):
        frames = []
    if not (isinstance(kind, str) and kind.startswith(("pixelforge-", "pixelbolt-"))):
        if not any(isinstance(f, dict) and ("ops" in f or "layers" in f or "from" in f) for f in frames):
            return
        kind = "sprite"
    actions = identifiers([a for field in ("animations", "motions", "poses", "effects")
                           for a in names(obj.get(field))], 32)
    parts = [s for field in ("parts", "sockets", "decals", "symbols", "assets", "looks")
             for s in names(obj.get(field))]
    for frame in frames[:4]:
        if isinstance(frame, dict):
            parts.extend(names(frame.get("layers")))
    facts = {}
    if isinstance(obj.get("width"), int) and isinstance(obj.get("height"), int):
        facts["canvas"] = [obj["width"], obj["height"]]
    parts = identifiers(parts, 12)
    if parts:
        facts["elements"] = parts
    if isinstance(obj.get("parts"), dict):
        attached = {part: settings["socket"] for part, settings in obj["parts"].items()
                    if isinstance(settings, dict) and isinstance(settings.get("socket"), str)}
        if attached:
            facts["attachedTo"] = dict(list(attached.items())[:5])
    poses = identifiers(names(frames), 8)
    if poses:
        facts["frameNames"] = poses
    if frames:
        facts["frames"] = len(frames)
    for field in ("animations", "effects"):
        clips = obj.get(field)
        if not isinstance(clips, dict):
            continue
        for key, entry in list(clips.items())[:1]:
            if isinstance(entry, dict):
                count = entry.get("frames")
                if isinstance(count, (list, int)):
                    facts["clip"] = [str(key)[:40], len(count) if isinstance(count, list) else count]
    palette = obj.get("palette")
    if isinstance(palette, dict):
        colors = [v for v in palette.values() if isinstance(v, str) and re.fullmatch("#[0-9a-fA-F]{6}", v)]
        if colors:
            facts["paletteSample"] = colors[:5]
    title = identifiers([obj.get("name")], 1)
    return kind, title, actions, facts


def preview(data):
    with Image.open(io.BytesIO(data)) as im:
        facts = {"imageSize": list(im.size)}
        if getattr(im, "n_frames", 1) > 1:
            facts["frames"] = im.n_frames
        frame = im.convert("RGBA")
        frame.thumbnail((96, 96), Image.Resampling.NEAREST)
        colors = Counter((r, g, b) for r, g, b, a in frame.getdata() if a >= 128)
        facts["visibleColorSample"] = ["#%02x%02x%02x" % rgb for rgb, _ in colors.most_common(5)]
        frame.thumbnail((10, 10), Image.Resampling.BOX)
        grid = []
        for y in range(frame.height):
            row = ""
            for x in range(frame.width):
                r, g, b, a = frame.getpixel((x, y))
                row += "." if a < 80 else str(round((0.299*r + 0.587*g + 0.114*b) / 255 * 4))
            grid.append(row)
        facts["firstImageValues"] = grid
        return "preview", [], [], facts


def build_catalog():
    dest = ROOT / "catalog"
    dest.mkdir(exist_ok=True)
    rows = []
    seen = set()
    for source in json.loads((ROOT / "sources.json").read_text("utf8")):
        if source["localOnly"]:
            continue
        with zipfile.ZipFile(ROOT / "packs" / (source["id"] + ".zip")) as archive:
            for path in sorted(archive.namelist()):
                ext = Path(path).suffix.lower()
                if ext not in (".png", ".gif", ".webp", ".json"):
                    continue
                data = archive.read(path)
                digest = hashlib.sha256(data).digest()
                if digest in seen:
                    continue
                try:
                    item = recipe(data) if ext == ".json" else preview(data)
                except (json.JSONDecodeError, UnicodeError, UnidentifiedImageError) as error:
                    print(f"Skipping {source['id']}:{path} ({type(error).__name__})", file=sys.stderr)
                    continue
                if item:
                    kind, title, actions, facts = item
                    rows.append(dict(source=source["id"] + ":" + path, kind=kind,
                                     title=" ".join(title), actions=actions, facts=facts))
                    seen.add(digest)
    if not rows:
        raise ValueError("No usable artwork found in packs")
    lines = [json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows]
    payload = ("[\n" + ",\n".join(lines) + "\n]\n").encode()
    digest = hashlib.sha256(payload).hexdigest()
    snapshot = dest / (digest + ".json")
    temp = snapshot.with_suffix(".tmp")
    temp.write_bytes(payload)
    temp.replace(snapshot)
    pointer = dest / "current.tmp"
    pointer.write_text(json.dumps({"digest": digest, "entries": len(rows)}) + "\n", "utf8")
    pointer.replace(dest / "current.json")
    print(f"Indexed {len(rows)} distinct sources: {digest}")


if __name__ == "__main__":
    build_catalog()
