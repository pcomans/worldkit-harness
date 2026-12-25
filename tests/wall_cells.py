"""Run with the wall solver environment: python tests/wall_cells.py."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls/transfer"))
from observe import automatic_groups, plan_grid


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


if __name__ == "__main__":
    unittest.main()
