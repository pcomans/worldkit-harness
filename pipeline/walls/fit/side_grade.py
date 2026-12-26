"""The height of the ground at each side of a wall."""

import warnings

import numpy as np
import shapely as sh

BINS = np.arange(-45, 46) * 0.1  # Across the wall, as cross_sections.so samples it.
ENOUGH = 2  # Returns in a bin, and bins in a strip. One can be a car or a shrub.
STEP_M = 1.0  # More than this within one strip is the wall's own step.
CARRY_M = 9.0  # Seen ground hidden on trial for this far came back within 6 cm, 19 in 20.
CARRY_GRADE = 0.1  # The steepest line along a wall that counts as one grade.
LAY_M = 3.0  # How far from the wall a grade is laid under a bridge.
COVER_M = 12.0  # The same trial where other returns support the grade: 43 cm.
COVER_HIGH_M = 0.5  # How near above the grade half of the lowest returns have to be.
BANK_M = 4.5  # How far from the wall the terrain grid may still smear a step.
OFF_LINE = np.arange(-27, 28)  # Where a wall is looked for beside its line, in bins.
BESIDE_M = 2.5  # How far past a wall its grade is laid from its line, with the smear.
ITSELF_M = 0.3  # Nearer its line than this, a wall stands on it with its own width.
AGREE_M = 5.0  # How far along a wall its stations agree on where it stands,
AGREE = 0.4  # and how much of that stretch has to show it.


def ground_returns(profiles):
    """(height, number) of the survey's ground returns in each bin."""
    count, height = profiles[:, :, 1], profiles[:, :, 8]
    seen = (count > 0) & (height > -100000)
    return np.where(seen, height * 0.01 + 30, np.nan), np.where(seen, count, 0)


def lowest_returns(profiles):
    """The lowest return of any kind beside each station, left and right."""
    z = np.where(profiles[:, :, 0] >= ENOUGH, profiles[:, :, 2] * 0.01 + 30, np.inf)
    beside = [z[:, (BINS * side > 0.45) & (BINS * side < 2.05)] for side in (-1.0, 1.0)]
    low = np.column_stack([strip.min(1) for strip in beside])
    enough = np.column_stack([np.isfinite(strip).sum(1) >= ENOUGH for strip in beside])
    return np.where(enough, low, np.nan)


def one_level(z):
    """The median of each row, where enough of it is seen and shows no step."""
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="All-NaN")
        flat = np.nanmax(z, axis=1) - np.nanmin(z, axis=1) <= STEP_M
        middle = np.nanmedian(z, axis=1)
    return np.where(flat & (np.isfinite(z).sum(1) >= ENOUGH), middle, np.nan)


def up_to_next(plan):
    """How far the next mapped wall is on either side of each station. The
    ground past that one is not this wall's."""
    start, stop = plan["raw"][:, :2], plan["raw"][:, 2:]
    middle, along = (start + stop) / 2, stop - start
    out = np.column_stack([along[:, 1], -along[:, 0]])
    out /= np.linalg.norm(out, axis=1)[:, None]
    far = BINS[-1] + 1
    tree = sh.STRtree(sh.linestrings(plan["raw"].reshape(-1, 2, 2)))
    clear = np.full((len(middle), 2), far)
    for side, sign in enumerate((-1.0, 1.0)):
        ray = np.stack([middle, middle + sign * far * out], axis=1)
        i, j = tree.query(sh.linestrings(ray), predicate="intersects")
        other = plan["way"][i] != plan["way"][j]
        i, j = i[other], j[other]
        turn = cross(sign * out[i], along[j])
        i, j, turn = (a[abs(turn) > 1.0e-9] for a in (i, j, turn))
        np.minimum.at(clear[:, side], i, cross(start[j] - middle[i], along[j]) / turn)
    return clear


def cross(a, b):
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]


def wall_position(plan, retaining, sides, height, count):
    """How many bins to the right of its mapped line each retaining wall stands.

    A mapped line can run a few metres beside its wall, on the bank or out in
    front of it. The survey's ground lies at one level up to the wall and at
    another past it. The stations nearby agree on where that step is, since
    one can read a shrub or a parked car. Zero where they find none, where
    another wall stands in the ground that would be read past this one, or
    where the ground at the line (`sides`) shows no step: a low wall can run
    along the foot of a taller bank, and is not that bank.
    """
    clear = up_to_next(plan)
    seen = np.where(count >= ENOUGH, height, np.nan)
    bins = np.arange(-45, 46)
    rise = np.zeros((len(seen), len(OFF_LINE)), np.int64)
    for k, at in enumerate(OFF_LINE):
        # The survey sees no ground on a tall face and close behind its top.
        left = one_level(seen[:, (bins < at - 4) & (bins > at - 21)])
        right = one_level(seen[:, (bins > at + 4) & (bins < at + 21)])
        step = np.nan_to_num(right - left)
        # A tall step says no more of where the wall is than one of two metres.
        step = np.where(abs(step) >= STEP_M, np.clip(step, -2 * STEP_M, 2 * STEP_M), 0)
        rise[:, k] = np.rint(step * 100)
    # Whole numbers: the votes come to the same sum whatever else is fitted.
    length = np.rint(plan["length"] * 1.0e3).astype(np.int64)
    middle = np.cumsum(length) - length // 2
    found = np.zeros(len(seen), bool)
    first, position = np.zeros((2, len(seen)), np.int64)
    for way in np.unique(plan["way"][retaining]):
        k = np.flatnonzero(plan["way"] == way)
        beside = [k[abs(middle[k] - middle[i]) <= AGREE_M * 1000] for i in k]
        for i, near in zip(k, beside):
            votes = length[near] @ rise[near]
            # A step seen from one position alone is a glimpse of something else.
            votes = abs(np.convolve(votes, np.ones(5, np.int64), "same"))
            best = (votes * (60 - abs(OFF_LINE))).argmax()  # The nearer of two.
            enough = AGREE * 5 * 100 * STEP_M * length[near].sum()
            # It is somewhere between the two levels: halfway.
            less = np.flatnonzero(10 * votes < 9 * votes[best])
            low = max(less[less < best], default=-1) + 1
            high = min(less[less > best], default=len(votes)) - 1
            found[i], first[i] = votes[best] >= enough, OFF_LINE[(low + high) // 2]
        # It stands on evenly through what hides it, and does not jump about.
        for i, near in zip(k, beside):
            known = near[found[near]]
            at_line = np.median(abs(np.diff(sides[near], axis=1)))
            if at_line < STEP_M or length[known].sum() < AGREE * length[near].sum():
                continue
            order = known[np.argsort(first[known], kind="stable")]
            half = np.searchsorted(2 * np.cumsum(length[order]), length[order].sum())
            known = known[abs(first[known] - first[order[half]]) <= 10]
            weight = length[known] * (AGREE_M * 1000 + 1 - abs(middle[known] - middle[i])).astype(np.int64)
            position[i] = np.rint((weight * first[known]).sum() / weight.sum())
    room = np.where(position < 0, *clear.T) - abs(position) * 0.1
    return np.where((abs(position) * 0.1 > ITSELF_M) & (room > BESIDE_M), position, 0)


def from_wall(samples, offsets, bins, empty=None):
    """The samples across each station, with those of the side its wall stands
    on moved so that they count from the wall. The other side begins at the
    mapped line.

    `bins`: how many samples to the right of that line the wall stands. What
    lies past the last sample is `empty`, or else as the last one."""
    n = samples.shape[1]
    at = np.arange(n) + np.where(offsets * bins[:, None] > 0, bins[:, None], 0)
    moved = samples[np.arange(len(samples))[:, None], np.clip(at, 0, n - 1)]
    if empty is not None:
        moved[(at < 0) | (at >= n)] = empty
    return moved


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


def supported(line, lowest):
    """Whether the lowest returns along a gap lie where the line says the
    ground is: none a step below it, and half of them close above."""
    over = lowest[np.isfinite(lowest)] - line[np.isfinite(lowest)]
    return (
        2 * len(over) > len(line)
        and over.min() > -STEP_M
        and np.median(over) < COVER_HIGH_M
    )


def carry(plan, sides, seen, hidden, lowest):
    """(sides, which were carried, how firmly to lay each, which may rise): the
    ground the survey did not see beside a wall.

    The grade runs straight from the last station seen before a gap to the
    first seen after. The two have to be near: this is inferred ground. It
    takes one of two things to infer it.

    A mapped span lies over most of the gap, on a straight stretch at one
    grade.

    Or the survey's returns there are a hedge or a planter: none is ground, but
    the lowest lie along the grade, less than a step off it. The terrain grid
    knows nothing of them and falls towards the foot of the wall. One low return
    can be a stray, so together they bear the grade out and none of them sets it.

    The grade is laid through the gap, and less and less over the seen ground
    beyond, where the span or the grid's fall may still reach.
    """
    sides, carried, laid = sides.copy(), np.zeros_like(seen), np.zeros(seen.shape)
    rises = np.zeros_like(seen)
    # Twice the middles in whole micrometres: a sum of fractions would depend on
    # the walls listed before, and those differ from block to block.
    length = np.rint(plan["length"] * 1.0e6).astype(np.int64)
    twice = 2 * np.cumsum(length) - length
    for way in np.unique(plan["way"]):
        k = np.flatnonzero(plan["way"] == way)
        for side in (0, 1):
            known = k[seen[k, side]]
            for a, b in zip(known[:-1], known[1:]):
                gap = np.arange(a + 1, b)
                run = (twice[b] - twice[a]) / 2.0e6
                rise = sides[b, side] - sides[a, side]
                if not len(gap) or run > COVER_M:
                    continue
                line = sides[a, side] + rise * ((twice[gap] - twice[a]) / 2.0e6) / run
                piece = k[plan["segment"][k] == plan["segment"][a]]
                straight = b in piece and abs(rise) <= CARRY_GRADE * run
                under = straight and run <= CARRY_M and hidden[gap, side].mean() > 0.5
                if not under and (abs(rise) >= STEP_M or not supported(line, lowest[gap, side])):
                    continue
                part = piece if under else k
                sides[gap, side] = line
                carried[gap, side] = True
                at = (twice[part] - twice[a]) / 2.0e6
                beyond = np.maximum(-at, at - run)
                firm = ease(1 - beyond / LAY_M) * (seen[part, side] | np.isin(part, gap))
                laid[part, side] = np.maximum(laid[part, side], firm)
                rises[part, side] |= (firm > 0) & ~hidden[part, side] & (not under)
    return sides, carried, laid, rises


def lay(xy, z, station, distance, f):
    """The heights `z` brought to the grade at the face of a wall, where it is
    to be laid.

    `station` and `distance`: the nearest part of a wall to each point. The
    ground solve keeps what lies under a span as it is given, so the mound the
    terrain grid has against the wall has to go before it. Past the end of a
    wall there is no side, and ground under a deck is never raised to it.

    Behind a wall that a hedge hides, the terrain grid falls towards the foot
    instead, further out than that mound, and the ground has to rise.
    """
    reach = np.maximum(BANK_M, abs(f["beside"][station]) + BESIDE_M)
    near = f["active"][station] & ~f["elevated"][station] & (distance < reach)
    laid = f["laid"][station].any(1) | (f["beside"][station] != 0)
    use = np.flatnonzero(near & laid & np.isfinite(z))
    k = station[use]
    start = f["xy"][k, 0]
    way, out = f["xy"][k, 1] - start, xy[use] - start
    along = (way * out).sum(1) / (way * way).sum(1)
    side = (out[:, 0] * way[:, 1] - out[:, 1] * way[:, 0] >= 0).astype(int)
    # Round the outside of a bend a point lies past both its parts.
    ends = np.rint(f["xy"].reshape(-1, 2) * 1.0e3).astype(np.int64)
    _, point, times = np.unique(ends, axis=0, return_inverse=True, return_counts=True)
    joined = (times[point.ravel()] > 1).reshape(-1, 2)
    beside = (joined[k, 0] | (along > -1.0e-6)) & (joined[k, 1] | (along < 1 + 1.0e-6))
    along = np.clip(along, 0, 1)
    ground = f["ground"][k, :, side]
    grade = ground[:, 0] * (1 - along) + ground[:, 1] * along
    away, off = distance[use], grade - z[use]
    down = np.minimum(off, 0) * ease((LAY_M - away) / (LAY_M - 1))
    up = np.maximum(off, 0) * ease((BANK_M - away) / (BANK_M - 2)) * f["rises"][k, side]
    change = (down + up) * f["laid"][k, side]
    # Between its line and where the wall stands the ground is the wall's own
    # step. It goes to the one side or the other, as the wall stands.
    past = f["beside"][k] * np.where(side == 1, 1, -1)
    strip = ease((past + BESIDE_M - away) / 1.5) * ease((past - ITSELF_M) / 0.5)
    lowers = (f["laid"][k, side] > 0) & ~f["rises"][k, side]  # Under a span.
    change += strip * (np.where(lowers, np.minimum(off, 0), off) - change)
    z = z.copy()
    z[use] += change * beside
    return z
