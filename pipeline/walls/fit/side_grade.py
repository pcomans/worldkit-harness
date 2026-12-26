"""The height of the ground at each side of a wall."""

import warnings

import numpy as np

BINS = np.arange(-45, 46) * 0.1  # Across the wall, as cross_sections.so samples it.
ENOUGH = 2  # Returns in a bin, and bins in a strip. One can be a car or a shrub.
STEP_M = 1.0  # More than this within one strip is the wall's own step.


def ground_returns(profiles):
    """(height, number) of the survey's ground returns in each bin."""
    count, height = profiles[:, :, 1], profiles[:, :, 8]
    seen = (count > 0) & (height > -100000)
    return np.where(seen, height * 0.01 + 30, np.nan), np.where(seen, count, 0)


def one_level(z):
    """The median of each row, where enough of it is seen and shows no step."""
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="All-NaN")
        flat = np.nanmax(z, axis=1) - np.nanmin(z, axis=1) <= STEP_M
        middle = np.nanmedian(z, axis=1)
    return np.where(flat & (np.isfinite(z).sum(1) >= ENOUGH), middle, np.nan)


def side_grade(grid, offsets, height, count):
    """(height, seen by the survey) at the left and right of each station.

    A terrain grid smears a step over a metre or two at each side, so right
    beside a wall it gives the bank too low and the foot too high. The
    returns the survey took for ground stand clear of it. Where they show
    both levels the mapped line is a little off the wall, and the ones
    further out are on this side of it. Where there are none, the grid
    serves from beyond its own smear.
    """
    seen = np.where(count >= ENOUGH, height, np.nan)
    sides, by = [], []
    for side in (-1.0, 1.0):
        out = BINS * side
        z = one_level(seen[:, (out > 0.45) & (out < 2.05)])
        z = np.where(np.isfinite(z), z, one_level(seen[:, (out > 1.25) & (out < 2.05)]))
        by.append(np.isfinite(z))
        beyond = (offsets * side >= 1.5) & (offsets * side <= 2.5)
        sides.append(np.where(by[-1], z, np.median(grid[:, beyond], axis=1)))
    return np.column_stack(sides), np.column_stack(by)
