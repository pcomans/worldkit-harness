"""Run with the wall solver environment: python tests/wall_reach.py.

What a wall is at one spot may not depend on how it goes on far away: two
blocks hold different stretches of it (docs/WORLD.md, Building in blocks)."""

import sys
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

WALLS = Path(__file__).resolve().parents[1] / "pipeline/walls"
sys.path[:0] = [str(WALLS / "fit"), str(WALLS / "transfer")]
with mock.patch.dict(sys.modules, field=mock.MagicMock()):  # reads the files of a fit
    import graph
    import parapets


def graph_of(*lines):
    return graph.network([{"line": line} for line in lines])[:4]


def stands(line, roads, bridge, **tags):
    """Along a wall, in metres from its start: where it stands on the bridge."""
    raw = graph_of(line)[3]
    size = np.hypot(*(raw[:, 2:] - raw[:, :2]).T)
    plan = {"way": np.zeros(len(raw), int), "raw": raw, "length": size, "members": np.array(["w"])}
    wall = {"w": {"kind": "wall", "roles": tags}}
    ways = [[f"r{k}", road, "vehicle", 8, True, False, 1] for k, road in enumerate(roads)]
    on, names = parapets.ownership(plan, wall, ways, [{"key": "b", "area": [[bridge]]}])
    assert names == ({"w": ["b"]} if on.any() else {})
    return (np.cumsum(size) - size / 2)[on]


class WallReach(unittest.TestCase):
    BRIDGE = [[0, -5], [300, -5], [300, 5], [0, 5], [0, -5]]
    ROAD = [[-100, 0], [400, 0]]

    def test_a_wall_stands_on_a_bridge_where_it_follows_one(self):
        at = stands([[0, 5], [300, 5], [300, 900]], [self.ROAD], self.BRIDGE)
        self.assertLess(at.min(), 1)
        self.assertGreater(at.max(), 299)
        self.assertLess(at.max(), 301)
        self.assertGreater(len(at), 455)
        self.assertEqual(len(stands([[150, -40], [150, 40]], [self.ROAD], self.BRIDGE)), 0)
        self.assertEqual(len(stands([[0, 5], [300, 5]], [self.ROAD], self.BRIDGE, layer="-1")), 0)

    def test_a_spot_stands_on_a_bridge_wherever_its_wall_begins(self):
        # 24 of the 32 samples of the best stretch lie on the bridge: just enough.
        x = [-1100, -400, -300, -16, 16, 310, 1000]
        bridge = [[-6.68, -4], [6.68, -4], [6.68, 4], [-6.68, 4], [-6.68, -4]]

        def held(xs):
            at = stands([[v, 4] for v in xs], [[[-1100, 0], [1000, 0]]], bridge)
            return (at + xs[0]).round(3).tolist()

        self.assertEqual(held(x), held(x[2:]))
        self.assertEqual(held(x), held(x[1:6]))

    def test_a_wall_has_one_foot_wherever_its_line_begins(self):
        # Segments whose samples fall on the breaks between two feet.
        rng = np.random.default_rng(1)
        size, turn = rng.choice([3.8, 3.85, 3.9, 7.7], 200), np.cumsum(rng.normal(0, 0.3, 200))
        line = np.cumsum(np.c_[size * np.cos(turn), size * np.sin(turn)], 0) + [1234.567, 987.654]

        def feet(line):
            segment = graph.network([{"line": line}])[5]
            raw = graph_of(line)[3]
            runs = []
            for k, (a, b) in enumerate(zip(line, line[1:])):
                at = [a + (b - a) * t for t in np.arange(17) / 16]
                runs += [[*p, 9, *q, 9, 1 + n % 2, k] for n, (p, q) in enumerate(zip(at, at[1:]))]
            return graph.tops(line, np.array(runs), raw, segment)[1]

        whole, part = feet(line), feet(line[7:])
        self.assertTrue(np.array_equal(whole[-len(part):], part))

    def test_a_railing_stands_in_for_a_wall_only_near_where_they_meet(self):
        # A railing 75 cm beside the wall, and at 350 to 355 m only 25 cm.
        spots = [[0, 4.75], [350, 4.75], [350, 4.25], [355, 4.25], [355, 4.75], [400, 4.75]]
        faces = [[[*a, 5], [*b, 5], [*b, 6]] for a, b in zip(spots, spots[1:]) if a[0] != b[0]]
        raw = graph_of([[0, 4], [400, 4]])[3].reshape(-1, 2, 2)
        n = len(raw)
        seated = {"deckContact": np.ones(n, bool), "deckOffset": np.zeros(n), "deckOwner": np.zeros(n, int), "xy": raw, "bottom": np.full((n, 2), 5.0)}
        found = raw[:, :, 0].mean(1)[parapets.existing(seated, np.array(faces, float))]
        self.assertGreater(found.min(), 274)
        self.assertLess(found.min(), 277)
        self.assertGreater(found.max(), 373)

    def test_a_wall_under_a_bridge_is_not_lifted_by_a_ramp_that_ends_there(self):
        across = [[-8, -100], [8, -100], [8, 100], [-8, 100], [-8, -100]]
        roads = [[[0, -100], [0, 100]], [[-200, 0], [-8, 0]]]
        self.assertEqual(len(stands([[-4, 0], [4, 0]], roads, across)), 0)

    def test_a_wall_stays_on_a_bridge_where_the_deck_widens(self):
        # Beside its road all the way, but for 200 m far from the deck's edge.
        wide = [[0, -5], [300, -5], [300, 5], [250, 5], [250, 30], [50, 30], [50, 5], [0, 5], [0, -5]]
        at = stands([[0, 5], [300, 5]], [self.ROAD], wide)
        self.assertGreater(len(at), 455)
        self.assertLess(np.diff(at).max(), 1)

    def test_a_spot_stands_on_a_bridge_however_its_wall_goes_on(self):
        # 100 m along the edge, then inside the bridge or away from it.
        for on in ([260, 3], [100, 900]):
            line = [[0, 5], [100, 5], on]
            whole = stands(line, [self.ROAD], self.BRIDGE)
            cut = stands([[0, 5], [100, 5]], [self.ROAD], self.BRIDGE)
            np.testing.assert_allclose(whole[whole < 80], cut[cut < 80])
            self.assertGreater((whole < 80).sum(), 100)

    def test_a_joint_moves_only_the_samples_next_to_it(self):
        long = [[-500, 0], [500, 0]]
        alone = graph_of(long)
        joined = graph_of(long, [[399.1, 0.2], [399.1, 3]])

        def near(g):
            nodes, edges, keys, raw = g
            on = (keys == 0) & (raw[:, [0, 2]].max(1) < 398)
            return np.column_stack([raw[on], nodes[edges[on]].reshape(-1, 4)])

        np.testing.assert_allclose(near(joined), near(alone), atol=1e-9)
        size = np.hypot(*(joined[3][:, 2:] - joined[3][:, :2]).T)
        self.assertGreater(size.min(), 0.2)
        self.assertLess(size.max(), 0.9)
        self.assertAlmostEqual(size[joined[2] == 0].sum(), 1000, places=6)


if __name__ == "__main__":
    unittest.main()
