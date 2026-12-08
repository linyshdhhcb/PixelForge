"""Rebuild pinned Pixelbolt asset archives using the Python standard library."""
import argparse
import csv
import fnmatch
import hashlib
import json
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath
from build_catalog import build_catalog

ROOT = Path(__file__).resolve().parent
SOURCES = json.loads((ROOT / "sources.json").read_text("utf8"))


def cached_tar(source, cache):
    sha = source["commit"]
    target = cache / (sha + ".tgz")
    if not target.exists():
        url = f"https://codeload.github.com/{source['repository']}/tar.gz/{sha}"
        with urllib.request.urlopen(url, timeout=120) as response, tempfile.NamedTemporaryFile(
            dir=cache, delete=False
        ) as temp:
            shutil.copyfileobj(response, temp)
        Path(temp.name).replace(target)
    return target


def describe(path, data):
    kind = PurePosixPath(path).suffix.lstrip(".") or "text"
    actions = []
    if kind == "json":
        try:
            doc = json.loads(data)
        except (ValueError, UnicodeError):
            return kind, ""
        if isinstance(doc, dict):
            kind = str(doc.get("format", kind))
            for field in ("animations", "poses", "effects"):
                if isinstance(doc.get(field), dict):
                    actions.extend(doc[field].keys())
    return kind, ",".join(dict.fromkeys(actions))


def build(sources, cache):
    hashes = {}
    indexes = {}
    summaries = {}
    for source in sources:
        folder = ROOT / ("local-only" if source["localOnly"] else "packs")
        folder.mkdir(exist_ok=True)
        key = source["id"]
        inventory = {}
        base = hashes.get(source.get("overlay"), {})
        dest = folder / (key + ".zip")
        pending = dest.with_suffix(".zip.tmp")
        records = []
        with tarfile.open(cached_tar(source, cache)) as tar, zipfile.ZipFile(pending, "w") as pack:
            for member in sorted(tar.getmembers(), key=lambda m: m.name):
                path = member.name.partition("/")[2]
                if not member.isfile() or not any(fnmatch.fnmatchcase(path, pat) for pat in source["include"]):
                    continue
                if PurePosixPath(path).is_absolute() or ".." in PurePosixPath(path).parts:
                    raise ValueError(path)
                data = tar.extractfile(member).read()
                digest = hashlib.sha256(data).hexdigest()
                inventory[path] = digest
                if base.get(path) == digest and path not in ("LICENSE", "README.md"):
                    continue
                item = zipfile.ZipInfo(path)
                item.compress_type = zipfile.ZIP_DEFLATED
                pack.writestr(item, data)
                kind, actions = describe(path, data)
                records.append((key, path, kind, actions, digest))
        if not records:
            raise ValueError(f"Empty collection: {key}")
        pending.replace(dest)
        if source.get("previews"):
            previews = ROOT / "previews" / key
            previews.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(dest) as pack:
                for path in source["previews"]:
                    (previews / PurePosixPath(path).name).write_bytes(pack.read(path))
        hashes[key] = inventory
        indexes.setdefault(folder, []).extend(records)
        summaries.setdefault(folder, []).append({
            "archive": dest.name, "files": len(records), "bytes": dest.stat().st_size,
            "sha256": hashlib.sha256(dest.read_bytes()).hexdigest(),
            **({"removedFromBase": sorted(base.keys() - inventory.keys())} if base else {}),
        })
    for folder, records in indexes.items():
        with (folder / "index.tsv").open("w", newline="", encoding="utf8") as out:
            writer = csv.writer(out, delimiter="\t", lineterminator="\n")
            writer.writerow(("collection", "upstream_path", "type", "actions", "sha256"))
            writer.writerows(records)
        (folder / "archives.json").write_text(json.dumps(summaries[folder], indent=2) + "\n", "utf8")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--local-only", action="store_true", help="also fetch publicly viewable sources with unclear redistribution terms")
    cli.add_argument("--cache", type=Path)
    args = cli.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        cache = args.cache or Path(tmp)
        cache.mkdir(parents=True, exist_ok=True)
        build([s for s in SOURCES if args.local_only or not s["localOnly"]], cache)
        build_catalog()
