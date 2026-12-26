"""Run with the wall solver environment: python tests/wall_cells.py."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls/transfer"))
import numpy as np
from footprint import solid
from observe import NEAR_M, automatic_groups, near_walls, plan_grid


def wall(network, owner, line):
    return {"network": network, "owner": owner, "line": line}


def cells(inventory):
    grid = plan_grid(inventory, automatic_groups(inventory), building=True)
    return {tuple(center) for center in grid.values()}


class WallCells(unittest.TestCase):
    near = {"a": wall(1, "one", [[100, 100], [900, 300]])}

    def test_a_wall_reads_the_same_cells_whatever_walls_are_elsewhere(self):
        alone = cells(self.near)
        self.assertEqual(alone, {(600, 600)})
        for line in ([[-3000, -700], [-2500, -650]], [[1300, 200], [2700, 350]]):
            more = cells({**self.near, "b": wall(2, "two", line)})
            self.assertLess(alone, more)

    def test_a_wall_across_a_cell_line_reads_both_cells(self):
        self.assertEqual(cells({"a": wall(1, "one", [[1000, 100], [1400, 100]])}), {(600, 600), (1800, 600)})

    def test_a_block_fits_the_near_part_of_a_wall_whatever_the_wall_joins(self):
        def way(*points):
            return np.array(points, float), {}, [str(p) for p in points]

        block = [[0, 0, 300, 300]]
        long = way((-2000, 10), (-400, 10), (-100, 10), (100, 10), (200, 10))
        near = near_walls({"long": long}, block)
        self.assertEqual(near["long"][0].tolist(), [[-100, 10], [100, 10], [200, 10]])
        self.assertEqual(near["long"][2], long[2][2:])
        joined = {"long": long, "far": way((-2000, 10), (-3000, 10)), "past": way((300 + NEAR_M + 1, 0), (900, 0))}
        self.assertEqual(list(near_walls(joined, block)), ["long"])

    def test_an_outlined_wall_is_one_body_only_with_a_mapped_height(self):
        outlined = {"kind": "wall", "roles": {"area": "yes"}}
        self.assertTrue(solid({**outlined, "height_m": 2.0}))
        self.assertFalse(solid(outlined))
        self.assertFalse(solid({"kind": "wall", "roles": {}, "height_m": 2.0}))
        self.assertFalse(solid({**outlined, "kind": "fence", "height_m": 2.0}))

    def test_a_wall_mapped_as_an_area_is_never_cut(self):
        ring = np.array([[360, 10], [340, 10], [340, 0], [360, 0], [360, 10]], float)
        source = {"seat": (ring, {"area": "yes"}, list("abcda")), "yard": (ring, {}, list("abcda"))}
        near = near_walls(source, [[0, 0, 300, 300]])
        self.assertEqual(near["seat"][0].tolist(), ring.tolist())
        self.assertEqual(len(near["yard"][0]), 4)


if __name__ == "__main__":
    unittest.main()
