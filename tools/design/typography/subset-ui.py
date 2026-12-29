"""Build the local Chinese UI font with fonttools[woff].

Pass the path to NotoSansSC[wght].ttf from google/fonts, ofl/notosanssc,
revision a85815a42757630ce188fdad368c2dfc444d4773. Keep its OFL notice
beside the subset. User-entered text outside this set uses the system font.
"""
import argparse
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    web = Path(__file__).resolve().parents[3] / "web"
    characters = set()
    for folder in ("app", "features", "shared"):
        for path in (web / folder).rglob("*"):
            if path.suffix in {".ts", ".tsx", ".json"}:
                characters.update(re.findall(r"[\u3000-\u303f\u3400-\u9fff\uff01-\uff60]",
                                             path.read_text(encoding="utf-8")))
    font = TTFont(args.source, recalcTimestamp=False)
    missing = characters - set(map(chr, font.getBestCmap()))
    if not characters or missing:
        raise ValueError(f"Check UI copy and font coverage. Missing characters: {missing}")
    subsetter = subset.Subsetter()
    subsetter.populate(text="".join(sorted(characters)))
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(web / "public/fonts/noto-sans-sc-ui.woff2")
    print(f"Included {len(characters)} UI characters")


if __name__ == "__main__":
    main()
