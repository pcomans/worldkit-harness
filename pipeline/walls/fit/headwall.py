"""Account for a supported step whose upper side runs all the way to a mapped wall."""

import numpy as np
from smooth import ease


def pressure(
    peaks,
    ground,
    ret,
    *,
    boost=1.6,
    other=0.25,
    penalty=1.8,
    height=0.82,
    tol=0.62,
    distance=0.37,
    width=0.23,
):
    # Which way does a high flat surface end? A narrow curb at the foot can
    # otherwise dominate a nearly coplanar wall cap that continues into the bank.
    h = peaks[:, :, 0]
    off = peaks[:, :, 3]
    wide = peaks[:, :, 2]
    high = ground.max(1)[:, None]
    low = ground.min(1)[:, None]
    side = np.argmin(ground, 1)
    sign = (2.0 * side - 1.0)[:, None]
    span = ease((high - low - 0.22) / height)
    outer = off + sign * 0.5 * wide
    drop = peaks[np.arange(len(peaks)), :, 14 + side]
    step = ease((drop - 0.18) / 0.53) * ease((tol - abs(h - high)) / (tol * 0.70))
    step *= ease((distance - abs(outer)) / (distance * 0.65)) * ease(
        (wide - width) / 0.28
    )
    step *= 0.50 + 0.50 * ease((peaks[:, :, 9] - 0.36) / 0.61)
    step = np.nan_to_num(step)
    best = step.max(1)[:, None]
    evidence = span * np.where(ret[:, None], 1.0, other)
    # This term is zero when an ordinary wall lies on a smooth ground plane.
    return evidence * (
        boost * step
        - penalty * best * ease((high - np.nan_to_num(h, nan=np.inf) - 0.27) / 0.53)
    )
