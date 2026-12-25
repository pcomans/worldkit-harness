"""Run with the wall solver environment: python tests/wall_ties.py."""

import ast
import ctypes as ct
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import triangle

WALLS = Path(__file__).resolve().parents[1] / "pipeline/walls"
sys.path.insert(0, str(WALLS))
from solve import compile_library

# The solver's modules open a fit's folder when they are read: take the one function.
source = (WALLS / "fit/surface.py").read_text()
found = [node for node in ast.parse(source).body if isinstance(node, ast.FunctionDef) and node.name == "settle"]
exec(compile(ast.Module(found, []), "surface.py", "exec"), {"np": np}, scope := {})
settle = scope["settle"]

UNIT = 25000  # a quarter metre in hundredths of a millimetre


def lattice(slope, start):
    """Ground points beside a slanted wall, closer together near it, and the wall's own."""
    y, x = np.mgrid[0:81, 0:81]
    d = abs(y - x * slope - start)
    keep = ((x % 4 == 0) & (y % 4 == 0)) | ((x % 2 == 0) & (y % 2 == 0) & (d < 18)) | (d < 5)
    wall = [a * np.array([12000, 9000]) + b * np.array([-9000, 12000]) for a in range(12) for b in range(3)]
    return np.unique(np.r_[np.c_[x[keep], y[keep]] * UNIT, np.array(wall) + [700123, 900077]], axis=0)


def mesh(points, rule):
    tri = triangle.triangulate({"vertices": points * 1.0e-5}, "Q")["triangles"]
    tri = settle(tri, points) if rule else tri
    return tri, {tuple(map(tuple, points[t].tolist())) for t in tri if points[t, 0].max() < 70 * UNIT}


def doubled_area(points, tri):
    a, b, c = points[tri].transpose(1, 0, 2)
    return (b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]


class WallTies(unittest.TestCase):
    def test_points_far_away_change_no_triangle(self):
        rng = np.random.default_rng(1)
        moved = 0
        for _ in range(6):
            points = lattice(rng.uniform(-1, 1), rng.uniform(10, 60))
            far = np.c_[rng.integers(100, 160, 40), rng.integers(0, 80, 40)] * UNIT
            more = rng.permutation(np.unique(np.r_[points, far], axis=0))
            moved += len(mesh(points, False)[1] ^ mesh(more, False)[1])
            plain, (tri, near) = mesh(points, False)[0], mesh(points, True)
            self.assertEqual(near, mesh(more, True)[1])
            self.assertGreater(doubled_area(points, tri).min(), 0)
            self.assertEqual(doubled_area(points, tri).sum(), doubled_area(points, plain).sum())
        self.assertGreater(moved, 0, "the triangulator alone no longer depends on far points")

    def test_an_edge_that_must_stay_stays(self):
        square = np.array([[0, 0], [UNIT, 0], [0, UNIT], [UNIT, UNIT]])
        for edge in ([0, 3], [1, 2]):
            tri = triangle.triangulate({"vertices": square * 1.0e-5, "segments": [edge]}, "pcQ")["triangles"]
            edges = {tuple(sorted(map(int, e))) for t in settle(tri, square, [edge]) for e in (t[:2], t[1:], t[::2])}
            self.assertIn(tuple(edge), edges)

    def test_trust_in_the_survey_ends_16_m_from_the_point_that_earned_it(self):
        with tempfile.TemporaryDirectory() as here:
            source, library = Path(here) / "propagate.cpp", Path(here) / "graphfit.so"
            shutil.copyfile(WALLS / "kernels/propagate.cpp", source)
            compile_library(source, library)
            points = np.zeros((101, 9), "f")
            points[:, 0] = np.arange(101) * 0.5
            points[:, 6] = points[:, 8] = 1  # good survey everywhere, one point trusted
            points[0, 7] = 1
            pair = np.c_[np.arange(100), np.arange(1, 101)].astype("i")
            options = np.array([0.8, 0.65, 0.18, 0.17, 1, 1, 1, 15], "f")
            out = np.zeros((101, 3), "f")
            relax = ct.CDLL(str(library)).relax
            at = [np.ctypeslib.as_ctypes(a.ravel()) for a in (points, pair, options, out)]
            self.assertEqual(relax(at[0], 101, at[1], 100, at[2], at[3]), 0)
            trusted = np.ctypeslib.as_array(at[3]).reshape(-1, 3)[:, 1] > 0
            self.assertEqual(points[trusted, 0].tolist(), np.arange(0, 16.5, 0.5).tolist())


if __name__ == "__main__":
    unittest.main()
