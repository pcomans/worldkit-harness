"""Scratch-only review sheet: reference photos beside renders, one row per topic.

usage: python compare.py out.jpg "title|ref1,ref2|render1,render2" ...

Images are read from wherever the paths point; the sheet is written to out.jpg.
Reference photos are never copied into the repository: keep both the photos
and this sheet in scratch.
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont

H, PAD, HEAD = 380, 8, 34


def load(path):
    im = Image.open(path).convert('RGB')
    return im.resize((round(im.width * H / im.height), H), Image.LANCZOS)


def main(out, rows):
    path = os.environ.get('WK_LABEL_FONT')
    if not path:
        sys.exit('set WK_LABEL_FONT to a .ttf for sheet labels (see README)')
    font = ImageFont.truetype(path, 22)
    built = []
    for row in rows:
        title, refs, renders = row.split('|')
        built.append((title, [load(p) for p in refs.split(',') if p], [load(p) for p in renders.split(',') if p]))
    width = max(sum(i.width + PAD for i in a + b) + 3 * PAD for _, a, b in built)
    sheet = Image.new('RGB', (width, len(built) * (H + HEAD + PAD) + PAD), (24, 24, 24))
    draw = ImageDraw.Draw(sheet)
    y = PAD
    for title, refs, renders in built:
        draw.text((PAD, y + 4), f'{title}   (left: photos   right: renders)', fill=(235, 235, 235), font=font)
        x = PAD
        for i, im in enumerate(refs + renders):
            if i == len(refs):
                x += 2 * PAD
            sheet.paste(im, (x, y + HEAD))
            x += im.width + PAD
        y += H + HEAD + PAD
    sheet.save(out, quality=88)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2:])
