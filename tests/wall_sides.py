"""Run with the wall solver environment: python tests/wall_sides.py."""

import ctypes
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

WALLS = Path(__file__).resolve().parents[1] / "pipeline/walls"
sys.path[:0] = [str(WALLS / "fit"), str(WALLS)]
from side_grade import (
    CARRY_M, COVER_M, carry, from_wall, lay, lowest_returns, side_grade, up_to_next, wall_position,
)
from solve import compile_library

FOOT, BANK = 2.0, 7.0
OFFSETS = np.arange(-18, 19) * 0.25  # The terrain grid's samples across a wall.
BINS = np.arange(-45, 46) * 0.1  # The bins of the survey's returns.


def side(height, count):
    """The rule for one station, on a grid that smears the step over 1.5 m."""
    grid = np.interp(OFFSETS, [-1.5, 1.5], [BANK, FOOT])
    sides, seen = side_grade(grid[None], OFFSETS, height[None], count[None])
    return sides[0].tolist(), seen[0].tolist()


def returns(step=0.0, seen=lambda v: v == v):
    """(height, number) of the ground returns by bin; the step is sharp."""
    count = np.where(seen(BINS), 5, 0)
    return np.where(count > 0, np.where(BINS < step, BANK, FOOT), np.nan), count


class SideGrade(unittest.TestCase):
    def test_the_returns_give_a_step_its_full_height(self):
        self.assertEqual(side(*returns()), ([BANK, FOOT], [True, True]))

    def test_without_returns_the_grid_serves_from_beyond_its_smear(self):
        seen = side(*returns(seen=lambda v: v > 0))
        self.assertEqual(seen, ([BANK, FOOT], [False, True]))

    def test_one_stray_bin_is_not_the_ground(self):
        height, count = returns(seen=lambda v: (v > 0) | np.isclose(v, -1))
        height[np.isclose(BINS, -1)] = BANK + 2
        self.assertEqual(side(height, count), ([BANK, FOOT], [False, True]))

    def test_a_line_a_little_off_the_wall_still_finds_both_levels(self):
        for step in (-1.25, 1.25):
            self.assertEqual(side(*returns(step)), ([BANK, FOOT], [True, True]))

    def test_every_processor_puts_a_return_in_the_same_bin(self):
        """1.25 m from the wall lies between two bins. A processor that
        multiplies and subtracts in one step would round it the other way."""
        with tempfile.TemporaryDirectory() as folder:
            source = Path(shutil.copy(WALLS / "kernels/swaths.cpp", folder))
            compile_library(source, source.with_suffix(".so"))
            scan = ctypes.CDLL(str(source.with_suffix(".so"))).scan
            points = np.array([[-875, 0, 0, 1]], "i")  # East and north in cm.
            cells = np.where(np.arange(22501) > 150 * 75 + 74, 1, 0).astype("i8")
            station = np.array([[-10.0, 0.0, 0.0, 1.0]])  # The wall runs north.
            out = np.zeros((1, 91, 9), "i")
            scan(points.ctypes.data_as(ctypes.c_void_p), cells.ctypes.data_as(ctypes.c_void_p),
                 station.ctypes.data_as(ctypes.c_void_p), 1, ctypes.c_double(0.5),
                 out.ctypes.data_as(ctypes.c_void_p))
        self.assertEqual(np.flatnonzero(out[0, :, 0]).tolist(), [45 + 13])


class HiddenGround(unittest.TestCase):
    """A wall of stations one metre long. Left of it the bank, right the foot."""

    def carried(self, seen, foot, hidden=True, lowest=np.nan, **parts):
        n = len(seen)
        sides = np.column_stack((np.full(n, BANK), foot)).astype(float)
        saw = np.column_stack((np.ones(n, bool), np.array(seen, bool)))
        plan = {k: np.array(parts.get(k, [0] * n)) for k in ("way", "segment")}
        plan["length"] = np.array(parts.get("length", [1.0] * n))
        over = np.column_stack((np.broadcast_to(hidden, n).astype(bool),) * 2)
        low = np.column_stack((np.full(n, np.nan), np.broadcast_to(lowest, n)))
        sides, which, laid, rises = carry(plan, sides, saw, over, low)
        self.assertFalse(which[:, 0].any() or laid[:, 0].any() or rises[:, 0].any())
        self.rises = rises[:, 1].tolist()
        return sides[:, 1].tolist(), which[:, 1].tolist(), laid[:, 1].tolist()

    def test_the_foot_runs_straight_through_under_a_bridge(self):
        feet, which, laid = self.carried([1, 1, 0, 0, 0, 1], [2, 2, 6, 6, 6, 2.4])
        np.testing.assert_allclose(feet, [2, 2.0, 2.1, 2.2, 2.3, 2.4])
        self.assertEqual(which, [False, False, True, True, True, False])
        self.assertEqual(laid[1:], [1] * 5)
        self.assertTrue(0 < laid[0] < 1)
        self.assertFalse(any(self.rises))

    def test_behind_a_hedge_the_ground_runs_straight_through(self):
        """Round a corner too, with no bridge anywhere, and past a stray low return."""
        feet, which, laid = self.carried(
            [1, 0, 0, 0, 1, 1, 1, 1, 1], [6, 2, 2, 2, 6.4, 6, 6, 6, 6], hidden=False,
            lowest=[1, 6.3, 5.8, 6.5, 1, 1, 1, 1, 1], segment=[0, 0, 1, 1, 1, 1, 1, 1, 1],
        )
        np.testing.assert_allclose(feet[:5], [6, 6.1, 6.2, 6.3, 6.4])
        self.assertEqual(which, [False] + [True] * 3 + [False] * 5)
        self.assertEqual(laid[:5] + laid[7:], [1] * 5 + [0, 0])
        self.assertEqual(self.rises, [True] * 7 + [False] * 2)

    def test_under_a_bridge_nothing_rises(self):
        self.carried([1, 0, 0, 1], [6, 2, 2, 6], hidden=[0, 0, 1, 0], lowest=6.1)
        self.assertEqual(self.rises, [True, True, False, True])

    def test_returns_that_are_not_along_the_grade_say_nothing_of_the_ground(self):
        for name, lowest, end, n in (
            ("a roof or a tree", 9.0, 6, 3),
            ("the other level", 4.9, 6, 3),
            ("none", np.nan, 6, 3),
            ("a step between the ends", 6.2, 7.1, 3),
            ("too far apart", 6.1, 6, int(COVER_M) + 2),
        ):
            with self.subTest(name):
                foot = [6] + [2] * (n - 2) + [end]
                got = self.carried([1] + [0] * (n - 2) + [1], foot, hidden=False, lowest=lowest)
                self.assertEqual((got[0], any(got[1]), any(got[2])), (foot, False, False))

    def test_the_lowest_return_is_read_at_each_side_of_the_wall(self):
        profiles = np.zeros((2, 91, 9), int)
        profiles[0, :, 0] = 5
        profiles[0, :, 2] = np.where(BINS < 0, 700, 200) - 3000
        profiles[0, np.isclose(BINS, -1), 2] = 650 - 3000
        profiles[0, np.isclose(BINS, 3), 2] = -3000  # Too far out to count.
        profiles[1, np.isclose(BINS, 1), 0] = 5  # One bin can be a stray.
        np.testing.assert_allclose(lowest_returns(profiles), [[6.5, 2], [np.nan] * 2])

    def test_what_is_not_known_stays_as_it_was(self):
        far = [6] * int(CARRY_M)
        for name, (seen, foot, more) in {
            "no bridge over it": ([1, 0, 1], [2, 6, 2], {"hidden": False}),
            "a bridge over the end": ([1, 0, 0, 1], [2, 6, 6, 2], {"hidden": [1, 1, 0, 0]}),
            "two grades": ([1, 0, 1], [2, 6, 5], {}),
            "seen on one side only": ([1, 0, 0], [2, 6, 6], {}),
            "too far apart": ([1] + [0] * len(far) + [1], [2, *far, 2], {}),
            "another wall": ([1, 0, 1], [2, 6, 2], {"way": [0, 0, 1]}),
            "round a corner": ([1, 0, 1], [2, 6, 2], {"segment": [0, 1, 1]}),
        }.items():
            with self.subTest(name):
                feet, which, laid = self.carried(seen, foot, **more)
                self.assertEqual((feet, any(which), any(laid)), (foot, False, False))

    def test_a_wall_elsewhere_changes_nothing(self):
        """Fifteen stations of 0.6 m: exactly as far as the ground is carried."""
        n = 16
        wall = ([1] + [0] * (n - 2) + [1], [2] + [6] * (n - 2) + [2.1])
        alone = self.carried(*wall, length=[0.6] * n)
        self.assertTrue(any(alone[1]))
        for before in np.linspace(1 / 3, 500, 40):
            both = self.carried(
                [1, *wall[0]], [2, *wall[1]], way=[0] + [1] * n, length=[before] + [0.6] * n
            )
            self.assertEqual([part[1:] for part in both], list(alone))

    def laid(self, spots, z, **change):
        f = {
            "xy": np.array([[[0.0, 0], [0, 4]]]),
            "laid": np.array([[0.0, 1.0]]),
            "rises": np.array([[False, False]]),
            "ground": np.array([[[BANK, FOOT], [BANK, FOOT]]]),
            "active": np.array([True]),
            "elevated": np.array([False]),
            "beside": np.array([0.0]),
        }
        xy = np.array(spots, float)
        away = np.hypot(xy[:, 0], np.maximum(xy[:, 1] - 4, 0))
        z = np.full(len(xy), z)
        return lay(xy, z, np.zeros(len(xy), int), away, f | change).tolist()

    def test_the_mound_goes_at_the_foot_alone(self):
        z = self.laid([[-0.5, 2], [0.5, 2], [1, 2], [2, 2], [3.5, 2], [0.5, 4.5]], 6.0)
        self.assertEqual(z[:3] + z[4:], [6, FOOT, FOOT, 6, 6])
        self.assertTrue(FOOT < z[3] < 6)

    def test_behind_a_hedge_the_ground_comes_up_to_the_grade(self):
        spots = [[-0.5, 2], [0.5, 2], [2, 2], [3.5, 2], [5, 2]]
        z = self.laid(spots, 1.0, rises=np.array([[False, True]]))
        self.assertEqual(z[:3] + z[4:], [1, FOOT, FOOT, 1])
        self.assertTrue(1 < z[3] < FOOT)

    def test_round_the_outside_of_a_bend_the_wall_goes_on(self):
        """The point lies past the end of both parts, and nearest to the first."""
        corner = np.array([[[0.0, 0], [0, 4]], [[0, 4], [-4, 4]]])
        parts = {k: np.repeat(v, 2, 0) for k, v in {
            "laid": np.array([[0.0, 1]]), "rises": np.array([[False, True]]),
            "ground": np.array([[[BANK, FOOT]] * 2]), "active": np.array([True]),
            "elevated": np.array([False]), "beside": np.array([0.0])}.items()}
        self.assertEqual(self.laid([[0.5, 4.5]], 1.0, xy=corner, **parts), [FOOT])
        # What else a block holds, and in what order, says nothing of the corner.
        spur = np.array([[[0.0, -50], [4, -50]]])
        parts3 = {k: np.repeat(v[:1], 3, 0) for k, v in parts.items()}
        between = np.concatenate([corner[:1], spur, corner[1:]])
        self.assertEqual(self.laid([[0.5, 4.5]], 1.0, xy=between, **parts3), [FOOT])
        apart = corner + [[[0, 0]], [[0, 1]]]
        self.assertEqual(self.laid([[0.5, 4.5]], 1.0, xy=apart, **parts), [1])

    def test_ground_is_not_raised_and_a_wall_out_of_use_lays_none(self):
        self.assertEqual(self.laid([[0.5, 2]], 1.0), [1])
        self.assertEqual(self.laid([[0.5, 2]], 6.0, active=np.array([False])), [6])
        self.assertEqual(self.laid([[0.5, 2]], 6.0, elevated=np.array([True])), [6])

    def test_up_to_where_the_wall_stands_the_ground_is_its_top(self):
        """The wall stands 1.5 m up the bank from its line."""
        spots = [[-0.5, 2], [-1.5, 2], [-6, 2], [0.5, 2], [-0.5, 9]]
        none = {"laid": np.zeros((1, 2))}
        z = self.laid(spots, 4.0, beside=np.array([-1.5]), **none)
        self.assertEqual(z, [BANK, BANK, 4, 4, 4])
        self.assertEqual(self.laid(spots, 4.0, **none), [4] * 5)

    def test_past_where_the_wall_stands_what_is_laid_runs_on_evenly(self):
        """The grade is laid 3 m out, and the strip beside it ends before."""
        spots = [[-v, 2] for v in np.arange(0.5, 4, 0.1)]
        firm = {"laid": np.ones((1, 2)), "rises": np.array([[True, True]])}
        z = self.laid(spots, 4.0, beside=np.array([-0.5]), **firm)
        self.assertLess(abs(np.diff(z)).max(), 0.3)

    def test_where_the_wall_stands_under_a_bridge_nothing_rises(self):
        under = {"laid": np.ones((1, 2)), "beside": np.array([-1.5])}
        self.assertEqual(self.laid([[-0.5, 2]], 4.0, **under), [4])
        self.assertEqual(self.laid([[-0.5, 2]], 9.0, **under), [BANK])


class BesideItsLine(unittest.TestCase):
    """A wall of stations one metre long, mapped along the north axis."""

    def survey(self, steps, blind=0.0, tall=5.0):
        """The ground returns where the wall stands `steps` metres off its line."""
        height = np.where(BINS < np.reshape(steps, (-1, 1)), FOOT + tall, FOOT)
        count = np.where(abs(BINS - np.reshape(steps, (-1, 1))) < blind, 0, 5)
        return np.where(count > 0, height, np.nan), count

    def found(self, height, count, way=None, retaining=None, length=None, next_wall=0, sides=None):
        n = len(height)
        north = np.arange(n)
        raw = np.column_stack([0 * north, north, 0 * north, north + 1.0])
        way = np.array(way or [0] * n)
        if next_wall:  # A second wall, along the first one at that distance.
            raw = np.vstack([raw, raw + [next_wall, 0, next_wall, 0]])
            way, n = np.r_[way, way + 1], 2 * n
            height, count = np.vstack([height] * 2), np.vstack([count] * 2)
        plan = {"way": way, "length": np.array(length or [1.0] * n), "raw": raw}
        kind = np.ones(n, bool) if retaining is None else np.array(retaining)
        if sides is None:  # A step at the line, wherever the wall is.
            sides = [[FOOT, BANK]] * n
        return wall_position(plan, kind, np.array(sides, float), height, count) * 0.1

    def test_a_wall_that_drifts_from_its_line_is_found(self):
        """The survey sees nothing for 0.7 m on either side of the tall face."""
        steps = np.linspace(0.5, 2.0, 40)
        for tall in (2.0, 9.0):
            for sign in (-1, 1):
                got = self.found(*self.survey(sign * steps, 0.7, tall))
                self.assertLess(abs(got - sign * steps).max(), 0.35)
                self.assertLess(abs(np.diff(got)).max(), 0.25)

    def test_a_wall_well_askew_to_its_line_is_found(self):
        """Its step crosses 1.6 m in ten: no bin has it for more than 0.7 m."""
        steps = np.linspace(-2.4, 2.4, 31)
        got = self.found(*self.survey(steps))
        self.assertTrue(got[[2, 6, 24, 28]].all())
        self.assertLess(abs(got - steps)[4:-4].max(), 0.5)

    def test_its_neighbours_outvote_a_station_that_reads_something_else(self):
        steps = np.full(21, 1.5)
        steps[10] = -2.0
        height, count = self.survey(steps)
        count[14] = 0  # A shrub hides all of this one.
        np.testing.assert_allclose(self.found(height, count), 1.5, atol=0.11)

    def test_where_nothing_steps_a_wall_stays_on_its_line(self):
        self.assertFalse(self.found(*self.survey([1.5] * 20, tall=0.3)).any())
        self.assertFalse(self.found(*self.survey([1.5] * 20), retaining=[False] * 20).any())

    def test_a_step_that_is_barely_glimpsed_places_no_wall(self):
        """Two bins of returns on either side: they fit one position alone."""
        height, count = self.survey([1.0] * 20, tall=1.5)
        self.assertTrue(self.found(height, count).all())
        glimpsed = np.isin(BINS.round(1), (0.4, 0.5, 1.5, 1.6))
        self.assertFalse(self.found(np.where(glimpsed, height, np.nan), count * glimpsed).any())

    def test_what_lies_further_along_changes_nothing(self):
        """So two blocks that see different parts of a wall agree on it."""
        steps = 1.5 + 0.8 * np.sin(np.arange(60) / 4)
        whole = self.found(*self.survey(steps))
        part = self.found(*self.survey(steps[20:]))
        np.testing.assert_array_equal(part[10:], whole[30:])
        for before in (1 / 3, 77.7):
            height, count = self.survey([-1.0, *steps])
            both = self.found(height, count, way=[0] + [1] * 60, length=[before] + [1.0] * 60)
            np.testing.assert_array_equal(both[1:], whole)

    def test_the_ground_past_the_next_wall_is_not_this_one_s(self):
        """Three walls side by side, with shelves of 1 and 2 m."""
        raw = np.array([[0.0, 0, 0, 2], [1, 0, 1, 2], [-2, 0, -2, 2], [0, 2, 0, 4], [3, 2, 3, 4]])
        clear = up_to_next({"raw": raw, "way": np.array([0, 1, 2, 0, 0])})
        self.assertEqual(clear[0].tolist(), [2, 1])
        self.assertEqual(clear[1, 0], 1)
        self.assertTrue((clear[3] > 4.5).all())  # Its own line does not end it, bent back or not.

    def test_a_wall_with_the_next_one_close_behind_it_stays_on_its_line(self):
        """Past it there is no room to read a grade before the next wall."""
        height, count = self.survey([1.0] * 20)
        self.assertTrue(self.found(height, count, next_wall=4.0)[:20].all())
        self.assertFalse(self.found(height, count, next_wall=3.0)[:20].any())
        self.assertTrue(self.found(height, count, next_wall=-3.0)[:20].all())

    def test_a_taller_wall_behind_it_does_not_hide_it(self):
        height = np.tile(FOOT + 1.2 * (BINS > 1) + 5.0 * (BINS > 3.6), (20, 1))
        at = self.found(height, np.full(height.shape, 5), next_wall=3.6)[:20]
        self.assertTrue((abs(at - 1) <= 0.2).all(), at)

    def test_a_low_wall_is_not_the_taller_bank_behind_it(self):
        """Only where the ground at its line steps by a metre does it move."""
        bank = self.survey([2.0] * 40)
        sides = [[FOOT, FOOT + 0.8]] * 20 + [[FOOT, FOOT + 1.2]] * 20
        got = self.found(*bank, sides=sides)
        self.assertFalse(got[:18].any())
        self.assertTrue(got[22:].all())
        sides[30] = [FOOT, FOOT]  # One station alone does not decide it.
        np.testing.assert_array_equal(self.found(*bank, sides=sides), got)

    def test_a_wall_on_its_line_stays_there(self):
        self.assertFalse(self.found(*self.survey([0.2] * 20)).any())

    def test_the_samples_count_from_the_wall(self):
        """On the side it stands on. The other side counts from the line."""
        row, off = np.arange(7)[None], np.arange(-3, 4)
        self.assertEqual(from_wall(row, off, np.array([2])).tolist(), [[0, 1, 2, 3, 6, 6, 6]])
        self.assertEqual(from_wall(row, off, np.array([-1]), empty=-9).tolist(), [[-9, 0, 1, 3, 4, 5, 6]])


if __name__ == "__main__":
    unittest.main()
