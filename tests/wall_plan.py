"""Run with the wall solver environment: python tests/wall_plan.py."""

import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import shapely as sh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls"))
from fit_cache import solve_key
from transfer.observe import census, centers, planned, wall_heights


class WallPlan(unittest.TestCase):
    def test_a_saved_fit_is_bound_to_what_it_takes_from_the_map(self):
        with tempfile.TemporaryDirectory() as here:
            field = Path(here) / "field"
            field.mkdir()

            def key(**files):
                for name, text in files.items():
                    (field / f"{name}.json").write_text(text)
                return solve_key({"osm": "a"}, planned(Path(here)), "code")

            first = key(context="[1]", heights="{}")
            self.assertEqual(key(context="[1]"), first)
            self.assertNotEqual(key(heights='{"w1": 2}'), first)
            self.assertNotEqual(key(heights="{}", more="[]"), first)

    def test_a_block_fits_the_walls_that_reach_it_and_all_that_shape_their_ground(self):
        lines = {
            "inside": [[10, 10], [40, 10]],
            "across": [[90, 50], [130, 50]],
            "joined": [[130, 50], [300, 50]],
            "square": [[350, 190], [390, 190]],  # in the square of the far half of "joined"
            "next": [[380, 410], [390, 410]],  # shapes the square north of it, as "square" does
            "beyond": [[350, 630], [390, 630]],  # 30 m past the last square "next" shapes
            "unsurveyed": [[10, 60], [10, 1200]],
        }
        source = {k: (np.array(line, float), {"barrier": "wall"}, [f"{p}" for p in line]) for k, line in lines.items()}
        zones = {"place": sh.box(20, 0, 1000, 1000)}

        def walls(cells):
            return set(census(source, zones, {"buildings": []}, cells))

        reached = {"inside", "across", "joined", "square", "next"}
        self.assertEqual(walls([[0, 0, 60, 100], [60, 0, 100, 100]]), reached)
        self.assertEqual(walls([[300, 620, 400, 700]]), {"beyond"})
        self.assertEqual(walls([[600, 0, 700, 100]]), set())
        self.assertEqual(walls(None), reached | {"beyond"})

    def test_a_wall_reads_every_survey_cell_its_ground_reaches(self):
        # Cells of 1,200 m. The ground between two is blended 15 m past their side.
        self.assertEqual([k for k, _ in centers(sh.LineString([[600, 600], [1160, 600]]))], ["0_0"])
        self.assertEqual([k for k, _ in centers(sh.LineString([[600, 600], [1165, 600]]))], ["0_0", "1_0"])

    def test_a_wall_height_is_its_top_above_its_mapped_foot(self):
        def tagged(**tags):
            return {"w1": {"tags": tags}}

        parsed = {"height": {"w1": 3.0}, "min_height": {"w1": 1.0}}
        self.assertEqual(wall_heights(tagged(height="3", min_height="1"), parsed), {"w1": 2.0})
        self.assertEqual(wall_heights(tagged(height="tall"), {"height": {}, "min_height": {}}), {})
        # A run of a wall the survey's edge cuts has the whole wall's height.
        run = {"w1.1": {"tags": {"height": "3", "min_height": "1"}, "source": "w1"}}
        self.assertEqual(wall_heights(run, parsed), {"w1.1": 2.0})
        with self.assertRaisesRegex(ValueError, "w1: inconsistent or unparseable min_height"):
            wall_heights(tagged(height="3", min_height="low"), {"height": {"w1": 3.0}, "min_height": {}})


if __name__ == "__main__":
    unittest.main()
