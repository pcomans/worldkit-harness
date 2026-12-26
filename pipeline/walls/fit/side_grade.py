"""The height of the ground at each side of a wall."""

import warnings

import numpy as np

BINS = np.arange(-45, 46) * 0.1  # Across the wall, as cross_sections.so samples it.
ENOUGH = 2  # Returns in a bin, and bins in a strip. One can be a car or a shrub.
STEP_M = 1.0  # More than this within one strip is the wall's own step.
CARRY_M = 9.0  # Seen ground hidden on trial for this far came back within 6 cm, 19 in 20.
CARRY_GRADE = 0.1  # The steepest line along a wall that counts as one grade.
LAY_M = 3.0  # How far from the wall a grade is laid under a bridge.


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


def ease(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def carry(plan, sides, seen, hidden):
    """(sides, which were carried, how firmly to lay each): the ground a bridge
    hides from the survey.

    Along a straight stretch of one wall, where a mapped span lies over most of
    a gap in the survey, the grade runs straight from the last station seen
    before to the first seen after. The two have to be near and at one grade:
    this is inferred ground. It is laid through the gap, and less and less over
    the seen ground beyond, which the span may still overlap.
    """
    sides, carried, laid = sides.copy(), np.zeros_like(seen), np.zeros(seen.shape)
    # Twice the middles in whole micrometres: a sum of fractions would depend on
    # the walls listed before, and those differ from block to block.
    length = np.rint(plan["length"] * 1.0e6).astype(np.int64)
    twice = 2 * np.cumsum(length) - length
    part = np.column_stack((plan["way"], plan["segment"]))
    for piece in np.unique(part, axis=0):
        k = np.flatnonzero((part == piece).all(1))
        for side in (0, 1):
            known = k[seen[k, side]]
            for a, b in zip(known[:-1], known[1:]):
                gap = np.arange(a + 1, b)
                at = (twice[k] - twice[a]) / 2.0e6
                run = at[k == b][0]
                rise = sides[b, side] - sides[a, side]
                if (
                    not len(gap)
                    or run > CARRY_M
                    or abs(rise) > CARRY_GRADE * run
                    or hidden[gap, side].mean() <= 0.5
                ):
                    continue
                inside = np.isin(k, gap)
                sides[gap, side] = sides[a, side] + rise * at[inside] / run
                carried[gap, side] = True
                beyond = np.maximum(-at, at - run)
                firm = ease(1 - beyond / LAY_M) * (seen[k, side] | inside)
                laid[k, side] = np.maximum(laid[k, side], firm)
    return sides, carried, laid


def lay(xy, z, station, distance, f):
    """The heights `z` lowered to the grade at the face of a wall, where it is
    to be laid.

    `station` and `distance`: the nearest part of a wall to each point. The
    ground solve keeps what lies under a span as it is given, so the mound the
    terrain grid has against the wall has to go before it. Past the end of a
    wall there is no side, and ground under a deck is never raised to it.
    """
    near = f["active"][station] & ~f["elevated"][station] & (distance < LAY_M)
    use = np.flatnonzero(near & f["laid"][station].any(1) & np.isfinite(z))
    k = station[use]
    start, end = f["xy"][k, 0], f["xy"][k, 1]
    way, out = end - start, xy[use] - start
    along = (way * out).sum(1) / (way * way).sum(1)
    side = (out[:, 0] * way[:, 1] - out[:, 1] * way[:, 0] >= 0).astype(int)
    ground = f["ground"][k, :, side]
    grade = ground[:, 0] * (1 - along) + ground[:, 1] * along
    beside = (along > -1.0e-6) & (along < 1 + 1.0e-6)
    firm = f["laid"][k, side] * ease((LAY_M - distance[use]) / (LAY_M - 1)) * beside
    z = z.copy()
    z[use] += np.minimum(grade - z[use], 0) * firm
    return z
