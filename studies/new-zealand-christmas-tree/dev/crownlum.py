"""Median linear luminance of the crown in front renders, beside the same
measure on photos: the crown is taken as the non-sky pixels in the upper
part of the frame. ImageMagick converts; NumPy measures.
    python dev/crownlum.py IMAGE [IMAGE...]"""
import subprocess
import sys
import numpy as np


def load(path):
    raw = subprocess.run(['magick', path, '-strip', '-resize', '480x', 'ppm:-'], capture_output=True, check=True).stdout
    parts = raw.split(maxsplit=4)
    w, h = int(parts[1]), int(parts[2])
    a = np.frombuffer(parts[4][-w*h*3:], np.uint8).reshape(h, w, 3)/255.
    return np.where(a <= .04045, a/12.92, ((a + .055)/1.055)**2.4)


for p in sys.argv[1:]:
    a = load(p)
    top = a[:int(a.shape[0]*.55)]
    r, g, b = top[..., 0], top[..., 1], top[..., 2]
    lum = .2126*r + .7152*g + .0722*b
    sky = (b > r*1.25) & (b > g*1.02) & (lum > .2)
    crown = ~sky & (lum < .6)
    print(f'{np.median(lum[crown]):.3f}  {crown.mean():.2f}  {p}')
