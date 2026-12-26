"""Run with the wall solver environment: python tests/wall_shores.py."""

import sys
import unittest
from pathlib import Path

import numpy as np
import shapely as sh

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls/transfer"))
from patch import DeckClearance, Surface, refine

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


def fitted(tile, rect, neighbours, walls=(((0, 0.5), (8, 0.5)),), thick=(0.4,), beside=0.0):
    """The tile's heights by part once a wall beside it lifts the bank."""
    surface = Surface.__new__(Surface)
    surface.half = np.array(thick) / 2
    surface.beside = np.full(len(walls), beside)
    surface.drop = np.full(len(walls), -5.0)  # The bank is on the right.
    surface.lines = sh.STRtree(sh.linestrings(walls))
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


class RoadAtAWall(unittest.TestCase):
    """A road ends on the bank a wall holds up, 0.4 m from it. The ground at the
    wall's foot is 1 m from the road in plan, but not beside it."""

    ROAD = quad(0, "ground", "road:vehicle", (0, 8), (0, 1), BANK)
    TOP = quad(1, "ground", "bank", (0, 8), (-0.3, 0), BANK)
    FOOT = quad(2, "ground", "bank", (0, 8), (-1, -0.5), BANK)

    def heights(self, *walls, thick=None, x=8, **more):
        tile = [self.ROAD, self.TOP, self.FOOT]
        held = fitted(tile, [0, -1, 8, 1], [tile], walls, thick or [0.4] * len(walls), **more)
        return [height(held[k], x, y)[0] for k, y in ((0, 0), (1, -0.3), (2, -1))]

    def test_the_road_holds_the_ground_on_its_own_side_alone(self):
        self.assertEqual(self.heights(((-1, -0.4), (9, -0.4))), [BANK, BANK, FITTED])

    def test_a_road_that_pokes_into_the_wall_is_still_on_its_far_side(self):
        # The wall is 0.4 m thick. The road stops 0.1 m past its middle.
        self.assertEqual(self.heights(((-1, 0.1), (9, 0.1)))[2], FITTED)

    def test_a_road_past_the_line_of_a_wall_that_stands_back_is_at_its_foot(self):
        """The road reaches 0.35 m past the line, the wall stands 1.5 m past it."""
        wall = ((-1, 0.35), (9, 0.35))
        self.assertEqual(self.heights(wall, beside=1.5)[2], FITTED)
        for beside in (0.0, -1.5):  # On its line, or on the road's own side.
            self.assertLess(self.heights(wall, beside=beside)[2], FITTED)

    def test_a_wall_that_stands_out_from_its_line_leaves_the_road_its_ground(self):
        wall = ((-1, -0.4), (9, -0.4))
        self.assertEqual(self.heights(wall, beside=-2.0), self.heights(wall))

    def test_the_bank_that_shares_the_road_s_edge_stays_with_it(self):
        self.assertEqual(height(fitted([self.ROAD, self.TOP], [0, -1, 8, 1], [[self.ROAD, self.TOP]],
                                       [((-1, 0.1), (9, 0.1))])[1], 8, 0), [BANK])

    def test_the_bank_a_hair_off_the_road_s_edge_stays_with_it_too(self):
        """A corner of the bank 3 mm out: lifted, it is a sliver as steep as the wall in the road's edge."""
        near = quad(1, "ground", "bank", (0, 8), (-0.3, -0.003), BANK)
        held = fitted([self.ROAD, near], [0, -1, 8, 1], [[self.ROAD, near]], [((-1, 0.1), (9, 0.1))])
        self.assertEqual(height(held[1], 8, -0.003), [BANK])
        self.assertEqual(height(held[1], 8, -0.3), [FITTED])

    def test_a_wall_far_away_changes_nothing(self):
        # Of this wall the road covers 0.05 m beyond its body.
        wall = ((-1, 0.25), (9, 0.25))
        far = ((500, 0), (510, 0))
        self.assertEqual(self.heights(wall, far, thick=[0.4, 2]), self.heights(wall))

    def test_two_walls_that_meet_are_one(self):
        whole = self.heights(((-1, -0.4), (9, -0.4)), x=0)
        self.assertEqual(self.heights(((-1, -0.4), (0, -0.4)), ((0, -0.4), (9, -0.4)), x=0), whole)

    def test_a_bend_in_the_wall_lets_no_road_through(self):
        for bend in (0.08, 0.4):  # The road's edge is inside the wall on both sides.
            foot = ((-1, 0.1 + bend / 8), (0, 0.1), (9, 0.1 + bend))
            walls = [foot[:2], foot[1:]]
            self.assertEqual(self.heights(*walls, x=0)[2], FITTED)

    def test_past_the_end_of_the_wall_the_road_holds_both_sides(self):
        road, top, foot = self.heights(((-1, -0.4), (5, -0.4)))
        self.assertEqual([road, top], [BANK, BANK])
        self.assertLess(foot, FITTED - 1)


class DeckAtAWall(unittest.TestCase):
    """A deck at 30 m reaches over a wall from the bank it stands on."""

    def left(self, foot):
        deck = np.array([[[-9, -9, 30], [9, -9, 30], [0, 9, 30]]], float)
        xy, old, new = np.zeros((1, 2)), np.array([30.0]), np.array([22.0])
        return DeckClearance(deck).strength(xy, old, new, np.array([foot]))[0]

    def test_the_ground_at_the_wall_s_foot_leaves_the_deck(self):
        self.assertEqual(self.left(True), 1)

    def test_a_landing_stays_at_the_deck(self):
        self.assertEqual(self.left(False), 0)

    def test_the_low_side_of_a_wall_is_its_foot(self):
        surface = Surface.__new__(Surface)
        surface.lines = sh.STRtree(sh.linestrings([[[0, 0], [8, 0]]]))
        sides = np.array([[4, 1], [4, -1], [4, 9]], float)
        surface.drop = np.array([5.0])  # The left of the line is higher.
        self.assertEqual(surface.at_foot(sides).tolist(), [False, True, False])
        surface.drop = np.array([-5.0])
        self.assertEqual(surface.at_foot(sides).tolist(), [True, False, False])
        surface.drop = np.array([0.2])
        self.assertEqual(surface.at_foot(sides).tolist(), [False, False, False])

    def test_a_wall_has_no_foot_past_its_end(self):
        surface = Surface.__new__(Surface)
        surface.lines = sh.STRtree(sh.linestrings([[[0, 0], [8, 0]]]))
        for drop in (5.0, -5.0):
            surface.drop = np.array([drop])
            past = np.array([[9, 0], [9, -1], [9, 1], [-1, -1]], float)
            self.assertFalse(surface.at_foot(past).any())

    def test_a_wall_keeps_its_foot_around_a_bend(self):
        surface = Surface.__new__(Surface)
        surface.lines = sh.STRtree(sh.linestrings([[[0, 4], [4, 0]], [[4, 0], [8, 4]]]))
        surface.drop = np.array([5.0, 5.0])
        self.assertEqual(surface.at_foot(np.array([[4.0, -1.0]])).tolist(), [True])


class Lines(unittest.TestCase):
    def test_a_line_of_the_fit_is_kept_across_a_face_without_samples(self):
        """Three cells in a row. The wall's foot and crest run through all
        three, with samples in the outer two."""
        x, y = np.meshgrid([0.0, 2, 4, 6], [0.0, 2])
        xy = np.column_stack((x.ravel(), y.ravel()))
        faces = np.array([f for i in range(3) for f in ([i, i + 4, i + 1], [i + 1, i + 4, i + 5])])
        ends = np.array([[1, 0.9], [5, 0.9], [1, 1.1], [5, 1.1]])
        lines = np.array([[0, 1], [2, 3]])
        out, _, mesh = refine(xy, np.zeros(8), faces, ends, lines)
        edges = {
            tuple(sorted(map(tuple, out[[t[k], t[k - 1]]].tolist())))
            for t in mesh
            for k in range(3)
        }
        for a, b in ends[lines].tolist():
            self.assertIn((tuple(a), tuple(b)), edges)

    def test_a_line_past_other_ground_leaves_that_ground_alone(self):
        """Three islands of one part. A line from the first to the last runs
        over gaps, so the one between is not cut anew: its long diagonal, which
        a triangulation would turn, stays."""
        square = np.array([[0.0, 0], [2, 0], [0, 2], [2, 2]])
        kite = np.array([[4.0, 1], [8, 1], [6, 1.8], [6, 0.2]])
        xy = np.concatenate((square, kite, square + [9, 0]))
        faces = np.array([[0, 2, 1], [1, 2, 3], [4, 6, 5], [4, 5, 7], [8, 10, 9], [9, 10, 11]])
        ends = np.array([[1, 0.9], [10, 1.1]])
        _, _, mesh = refine(xy, np.zeros(12), faces, ends, np.array([[0, 1]]))
        middle = sorted(sorted(t) for t in mesh.tolist() if set(t) <= {4, 5, 6, 7})
        self.assertEqual(middle, [[4, 5, 6], [4, 5, 7]])


if __name__ == "__main__":
    unittest.main()
