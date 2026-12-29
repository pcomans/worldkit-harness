"""Run with the wall solver environment: python tests/wall_plan.py."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
import shapely as sh
import tifffile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls"))
from fit_cache import solve_key
from transfer.observe import census, centers, plan, planned, read_grid, unmapped, wall_heights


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

    def test_the_fit_stands_on_the_ground_the_build_corrected(self):
        with tempfile.TemporaryDirectory() as here:
            frame = {"left": -1, "top": 2, "dx": 0.5, "dy": 0.5, "width": 32, "height": 16}
            for name, layout in {"plain": {}, "tiled": {"tile": (16, 16)}}.items():
                file = Path(here) / f"{name}.tif"
                tifffile.imwrite(file, np.full((16, 32), 7, "f"), **layout)
                expected = np.full((16, 32), 7, "f")
                expected[1, 30], expected[2, 0] = 6, 4
                grid, _ = read_grid(file, frame, {**frame, "pixels": [30, 1, 5.5, 0, 2, 4, 30, 1, 6]})
                self.assertEqual(grid.tolist(), expected.tolist(), name)
                self.assertEqual(float(tifffile.imread(file).min()), 7, "the survey itself is left alone")
                self.assertEqual(float(read_grid(file, frame, {**frame, "pixels": []})[0].min()), 7)
                with self.assertRaisesRegex(ValueError, "of another raster"):
                    read_grid(file, frame, {**frame, "left": 0, "pixels": []})

    def test_a_saved_fit_is_bound_to_the_pixels_the_build_corrected(self):
        def key(*pixels):
            with tempfile.TemporaryDirectory() as here:
                with mock.patch("transfer.observe.sp.run"):  # What it takes from the map.
                    files = plan(Path("place.json"), Path(here), {}, [{"pixels": pixels}])
                return solve_key({}, files, "code")

        self.assertEqual(key(1, 2, 3.5), key(1, 2, 3.5))
        self.assertNotEqual(key(1, 2, 3.5), key(1, 2, 4))

    def test_a_block_fits_the_surveyed_walls_near_the_cells_it_holds(self):
        lines = {
            "inside": [[10, 10], [40, 10]],
            "across": [[90, 50], [130, 50]],
            "joined": [[130, 50], [300, 50]],  # 30 m past the cells
            "past": [[300, 50], [500, 50]],  # joined to "joined"
            "unsurveyed": [[10, 60], [10, 1200]],
        }
        source = {k: (np.array(line, float), {"barrier": "wall"}, [f"{p}" for p in line]) for k, line in lines.items()}
        zones = {"place": sh.box(20, 0, 1000, 1000)}

        def walls(cells):
            return set(census(source, zones, {"buildings": []}, cells))

        near = {"inside", "across", "joined"}
        self.assertEqual(walls([[0, 0, 60, 100], [60, 0, 100, 100]]), near)
        self.assertEqual(walls([[600, 0, 700, 100]]), set())
        self.assertEqual(walls(None), near | {"past"})

    def test_a_wall_is_joined_only_to_walls_that_are_fitted(self):
        zones = {"place": sh.box(0, 0, 100, 100)}
        lines = [[10, 10], [100, 10]], [[100, 10], [110, 10]]  # the second lies outside
        for names in (("a", "b"), ("b", "a")):
            source = {k: (np.array(line, float), {"barrier": "wall"}, [f"{p}" for p in line]) for k, line in zip(names, lines)}
            for cells in (None, [[0, 0, 100, 100]]):
                rows = census(source, zones, {"buildings": []}, cells)
                self.assertEqual({k: (r["network"], r["members"]) for k, r in rows.items()}, {names[0]: (names[0], [names[0]])})

    def test_the_walls_the_map_lacks_are_fitted_with_its_own_and_joined_where_they_share_a_point(self):
        source = {"w1": (np.array([[10.0, 10.0], [40.0, 10.0]]), {"barrier": "wall"}, ["7", "8"])}
        source |= unmapped({"w-1": [[50.125, 20], [60, 20]], "w-2": [[60, 20], [70, 25.5]]})
        rows = census(source, {"place": sh.box(0, 0, 100, 100)}, {"buildings": []})
        self.assertEqual({k: (r["kind"], sorted(r["members"])) for k, r in rows.items()},
                         {"w1": ("wall", ["w1"]), "w-1": ("retaining_wall", ["w-1", "w-2"]), "w-2": ("retaining_wall", ["w-1", "w-2"])})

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
