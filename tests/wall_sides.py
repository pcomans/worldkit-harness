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
from side_grade import CARRY_M, COVER_M, carry, lay, lowest_returns, side_grade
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
            "elevated": np.array([False])}.items()}
        self.assertEqual(self.laid([[0.5, 4.5]], 1.0, xy=corner, **parts), [FOOT])
        apart = corner + [[[0, 0]], [[0, 1]]]
        self.assertEqual(self.laid([[0.5, 4.5]], 1.0, xy=apart, **parts), [1])

    def test_ground_is_not_raised_and_a_wall_out_of_use_lays_none(self):
        self.assertEqual(self.laid([[0.5, 2]], 1.0), [1])
        self.assertEqual(self.laid([[0.5, 2]], 6.0, active=np.array([False])), [6])
        self.assertEqual(self.laid([[0.5, 2]], 6.0, elevated=np.array([True])), [6])


if __name__ == "__main__":
    unittest.main()
