"""Run with the wall solver environment: python tests/wall_shores.py."""

import sys
import unittest
from pathlib import Path

import numpy as np
import shapely as sh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls/transfer"))
from patch import Surface

BANK, SEA, FITTED = 3.0, 1.0, 5.0


def part(index, node, key, corners, triangles):
    """corners: [east, height, north]. A tile stores z, south positive."""
    positions = [v for x, h, y in corners for v in (x, h, -y)]
    return {"part": index, "node": node, "key": key, "positions": positions,
            "indices": np.ravel(triangles).tolist()}


def quad(index, node, key, x, y, h):
    (a, b), (c, d) = x, y
    return part(index, node, key, [[a, h, c], [b, h, c], [b, h, d], [a, h, d]],
                [[0, 2, 1], [0, 3, 2]])


def face(index, x, y):
    """The upright face of a shore: two heights at one plan point."""
    a, b = x
    return part(index, "ground", "skirt",
                [[a, BANK, y], [b, SEA, y], [b, BANK, y], [a, SEA, y]],
                [[0, 1, 2], [0, 3, 1]])


# The shore runs along the side both tiles share, at north 0. The sea lies in
# the south tile alone, whose own land begins where the sea ends, at east 4.
NORTH = [quad(0, "ground", "bank", (0, 4), (0, 1), BANK),
         quad(1, "ground", "bank", (4, 8), (0, 1), BANK), face(2, (0, 4), 0)]
SOUTH = [quad(0, "water", "sea:outside", (0, 4), (-1, 0), SEA),
         quad(1, "ground", "bank", (4, 8), (-1, 0), BANK)]


def fitted(tile, rect, neighbours):
    """The tile's heights by part once a wall beside it lifts the bank."""
    surface = Surface.__new__(Surface)
    surface.lines = sh.STRtree(sh.linestrings([[[0, 0.5], [8, 0.5]]]))
    surface.openings = sh.STRtree([])
    surface.stats = dict.fromkeys(
        ("tiles", "vertices", "changed", "added", "noSupport", "waterPinned",
         "gradePinned", "peak"), 0) | {"missingByTile": {}}
    lift = [[[-9, -9, FITTED], [30, -9, FITTED], [-9, 30, FITTED]]]
    surface.zone = lambda rect: np.array(lift, float)
    surface.protect_edges(iter(neighbours), [])
    record = {"id": "17/0/0", "L": 17, "rect": (np.array(rect) * 1000).tolist()}
    edits = {e["part"]: e["positions"] for e in surface.tile(record, tile)}
    return {p["part"]: np.reshape(edits.get(p["part"], p["positions"]), (-1, 3))
            for p in tile}


def height(points, x, y):
    return points[(points[:, 0] == x) & (points[:, 2] == -y), 1].tolist()


class WallShores(unittest.TestCase):
    def setUp(self):
        self.north = fitted(NORTH, [0, 0, 8, 1], [NORTH, SOUTH])
        self.south = fitted(SOUTH, [0, -1, 8, 0], [NORTH, SOUTH])

    def test_the_wall_moves_the_bank(self):
        self.assertEqual(height(self.north[1], 8, 1), [FITTED])

    def test_an_upright_shore_face_keeps_both_its_heights(self):
        self.assertEqual(sorted(height(self.north[2], 0, 0)), [SEA, BANK])

    def test_the_bank_stays_on_top_of_its_shore_face(self):
        self.assertEqual(height(self.north[0], 0, 0), [BANK])

    def test_both_tiles_give_the_end_of_the_shore_one_height(self):
        self.assertEqual(height(self.north[1], 4, 0), height(self.south[1], 4, 0))

    def test_a_shore_is_held_when_the_sea_has_no_tile(self):
        alone = fitted(NORTH, [0, 0, 8, 1], [NORTH])
        self.assertEqual(height(alone[0], 0, 0), [BANK])
        self.assertEqual(sorted(height(alone[2], 0, 0)), [SEA, BANK])

    def test_a_bank_beside_a_lake_in_the_next_tile_is_held(self):
        # A lake has no upright face: only the next tile knows of the water.
        bank = [NORTH[0]]
        lake = [quad(0, "water", "lake", (0, 4), (-1, 0), BANK)]
        held = fitted(bank, [0, 0, 8, 1], [bank, lake])
        self.assertEqual(height(held[0], 0, 0), [BANK])
        self.assertEqual(height(held[0], 0, 1), [FITTED])


if __name__ == "__main__":
    unittest.main()
