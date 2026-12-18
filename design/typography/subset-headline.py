"""Regenerate the Chinese hero subset after editing web/features/home/home-copy.ts.

Requires fonttools[woff]. Pass the local path to the original WOFF2 from
@fontsource/fusion-pixel-12px-proportional-sc@5.3.1 (SIL OFL 1.1), under
package/files/fusion-pixel-12px-proportional-sc-latin-400-normal.woff2.
"""
from pathlib import Path
import argparse
import re

from fontTools import subset
from fontTools.ttLib import TTFont


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    web = Path(__file__).resolve().parents[2] / "web"
    copy = (web / "features/home/home-copy.ts").read_text(encoding="utf-8")
    pairs = re.findall(r'\btitle:\s*"([^"]+)",\s*titleAccent:\s*"([^"]+)"', copy)
    titles = [part for pair in pairs for part in pair]
    characters = sorted(set(re.findall(r"[\u4e00-\u9fff]", "".join(titles))))
    font = TTFont(args.source)
    missing = set(characters) - set(map(chr, font.getBestCmap()))
    if not characters or missing:
        raise ValueError(f"Check hero copy and font coverage. Missing characters: {missing}")
    subsetter = subset.Subsetter()
    subsetter.populate(text="".join(characters))
    subsetter.subset(font)
    # The upstream OFL reserves the original family name.
    for record in font["name"].names:
        if record.nameID in (1, 3, 4, 6, 16, 18, 21):
            name = "PFHeadlineSC-Regular" if record.nameID == 6 else "PF Headline SC"
            record.string = name.encode(record.getEncoding())
    font.flavor = "woff2"
    font.save(web / "public/fonts/pf-headline-sc.woff2")


if __name__ == "__main__":
    main()
