"""Review sheets from a folder of rendered specimens (needs ImageMagick).

    python sheet.py RUNS OUT --seeds 1 2 ... 10

RUNS holds one folder per seed as written by render.py. Writes
OUT-front.jpg (a 5-wide grid of the front views, in seed order),
OUT-lineup.jpg (every ortho view at one scale, each with its 1.75 m figure)
and OUT-closeups.jpg (bark, trunk, foliage and cone views where present).
"""
import argparse
import os
import subprocess
from pathlib import Path

# ImageMagick needs a font file for labels: WK_LABEL_FONT (see README).
FONT = os.environ.get('WK_LABEL_FONT')


def magick(*args):
    args = list(map(str, args))
    if '-annotate' in args:
        if not FONT or not Path(FONT).is_file():
            raise SystemExit(f'sheet.py: WK_LABEL_FONT must name a font file (got {FONT!r})')
        at = 1 if args[0] == 'montage' else 0
        args[at:at] = ['-font', FONT]
    subprocess.run(['magick', *args], check=True)


def label(img, text, out, size=34):
    magick(img, '-gravity', 'northwest', '-fill', 'white', '-undercolor', '#00000088',
           '-pointsize', size, '-annotate', '+14+10', f' {text} ', out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('runs', type=Path)
    ap.add_argument('out')
    ap.add_argument('--seeds', type=int, nargs='+', default=list(range(1, 11)))
    ap.add_argument('--cols', type=int, default=5)
    a = ap.parse_args()
    tmp = Path(a.out + '-parts')
    tmp.mkdir(parents=True, exist_ok=True)
    for view in ('front', 'side', 'back'):
        tiles = []
        for s in a.seeds:
            src = a.runs / str(s) / f'{view}.jpg'
            if src.exists():
                dst = tmp / f'{view}-{s}.jpg'
                label(src, f'seed {s}', dst)
                tiles.append(dst)
        if tiles:
            magick('montage', *tiles, '-tile', f'{a.cols}x', '-geometry', '+4+4', '-background', '#202020',
                   f'{a.out}-{view}.jpg')
    # Lineup at one scale: crop only empty columns so heights stay comparable.
    parts = []
    for s in a.seeds:
        src = a.runs / str(s) / 'ortho.png'
        if src.exists():
            dst = tmp / f'ortho-{s}.png'
            # Trim only empty columns, then a ground band carrying the seed.
            magick(src, '-define', 'trim:edges=east,west', '-trim', '+repage',
                   '-bordercolor', 'none', '-border', '30x0', '-background', '#7d6c55',
                   '-gravity', 'south', '-splice', '0x44', '-fill', 'white', '-pointsize', 30,
                   '-annotate', '+0+6', str(s), dst)
            parts.append(dst)
    if parts:
        # Crop the empty sky above the tallest tree, keeping a margin.
        magick(*parts, '+append', '+repage', '-background', '#dfe6ea', '-flatten',
               '-define', 'trim:edges=north', '-fuzz', '2%', '-trim', '+repage',
               '-gravity', 'north', '-splice', '0x90', '-fill', '#222', '-pointsize', 28, '-gravity', 'northwest', '-annotate', '+20+14',
               'Seeds in order, one scale; grey figure 1.75 m', f'{a.out}-lineup.jpg')
    close = []
    for s in a.seeds:
        for view in ('bark', 'trunk', 'foliage', 'cones'):
            src = a.runs / str(s) / f'{view}.jpg'
            if src.exists():
                dst = tmp / f'{view}-{s}.jpg'
                label(src, f'seed {s} {view}', dst)
                close.append(dst)
    if close:
        magick('montage', *close, '-tile', '4x', '-geometry', '+4+4', '-background', '#202020',
               f'{a.out}-closeups.jpg')


if __name__ == '__main__':
    main()
