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
from side_grade import side_grade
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


if __name__ == "__main__":
    unittest.main()
