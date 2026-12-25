"""Run with the wall solver environment: python tests/wall_plan.py."""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls"))
from fit_cache import solve_key
from transfer.observe import planned, wall_heights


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
