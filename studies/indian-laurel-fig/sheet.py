"""Review sheets from rendered specimens (needs Pillow).

    python sheet.py grid  <out.jpg> <view> <dir-of-seed-folders> [--cols 5]
    python sheet.py strip <out.jpg> <view> <dir-of-seed-folders>

Seed folders are named s1, s2, ...; each holds <view>.jpg and tree.json.
'strip' joins lineup renders edge to edge, so every tree keeps one scale.
"""
import argparse
import json
import os
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def font(size):
    path = os.environ.get('WK_LABEL_FONT')
    if not path:
        sys.exit('set WK_LABEL_FONT to a .ttf for sheet labels (see README)')
    return ImageFont.truetype(path, size)


def specimens(root, view):
    out = []
    for d in sorted((p for p in Path(root).glob('s*') if p.name[1:].isdigit()), key=lambda p: int(p.name[1:])):
        if (d / f'{view}.jpg').exists():
            out.append((d, json.loads((d / 'tree.json').read_text())))
    return out


def label(st):
    return (f"seed {st['seed']}  ·  {st.get('habit', '')} {st['style']}  ·  DBH {st['dbh_in']:.0f} in  ·  "
            f"{st['height_m']:.1f} m tall  ·  crown {st['crown_width_m']:.1f} m")


def grid(out, view, root, cols):
    items = specimens(root, view)
    tiles = [Image.open(d / f'{view}.jpg') for d, _ in items]
    w, h = tiles[0].size
    bar = max(18, w // 26)
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * w + (cols + 1) * 4, rows * (h + bar) + (rows + 1) * 4), (24, 26, 28))
    draw = ImageDraw.Draw(sheet)
    f = font(int(bar * .62))
    for i, (img, (_, st)) in enumerate(zip(tiles, items)):
        x = 4 + (i % cols) * (w + 4)
        y = 4 + (i // cols) * (h + bar + 4)
        sheet.paste(img, (x, y + bar))
        draw.text((x + 6, y + bar * .15), label(st), fill=(225, 225, 220), font=f)
    sheet.save(out, quality=92)


def strip(out, view, root):
    items = specimens(root, view)
    tiles = [Image.open(d / f'{view}.jpg') for d, _ in items]
    w, h = tiles[0].size
    bar = max(18, w // 14)
    sheet = Image.new('RGB', (len(tiles) * w, h + bar), (24, 26, 28))
    draw = ImageDraw.Draw(sheet)
    f = font(int(bar * .45))
    for i, (img, (_, st)) in enumerate(zip(tiles, items)):
        sheet.paste(img, (i * w, bar))
        draw.text((i * w + 8, bar * .2), f"seed {st['seed']}", fill=(225, 225, 220), font=f)
    sheet.save(out, quality=92)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('kind', choices=['grid', 'strip'])
    ap.add_argument('out')
    ap.add_argument('view')
    ap.add_argument('root')
    ap.add_argument('--cols', type=int, default=5)
    a = ap.parse_args()
    grid(a.out, a.view, a.root, a.cols) if a.kind == 'grid' else strip(a.out, a.view, a.root)
