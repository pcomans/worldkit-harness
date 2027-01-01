import json
import unittest
from pathlib import Path

import grid


class GridTests(unittest.TestCase):
    def test_the_grid_is_the_one_the_world_was_built_on(self):
        cases = json.loads((Path(__file__).parents[2] / "tests/fixtures/grid-cases.json").read_text())["tiles"]
        self.assertGreater(len(cases), 50)
        for c in cases:
            self.assertEqual(grid.bounds(c["level"], c["x"], c["y"]), (c["west"], c["south"], c["east"], c["north"]))
            self.assertEqual(grid.touching(c["level"], c["lon"], c["lat"], c["lon"], c["lat"]), [(c["x"], c["y"])])


if __name__ == "__main__":
    unittest.main()
