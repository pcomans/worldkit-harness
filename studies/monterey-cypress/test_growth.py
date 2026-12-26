"""Structure checks without Blender: repeatable, connected, sized from the
street, pruned for it, and no wood through wood."""
import unittest

import numpy as np

import growth
from growth import FT, SPRAY_HANG, grow, specimen_traits


def seg_distance(p, pts):
    a, b = pts[:-1], pts[1:]
    ab = b - a
    t = np.clip(((p - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0, 1)
    return np.linalg.norm(a + ab * t[:, None] - p, axis=1).min()


def buried(limb, parent):
    """Which of a limb's points lie inside its parent's wood (not seen)."""
    d = np.linalg.norm(limb.pts[:, None] - parent.pts[None], axis=2) - parent.rad[None]
    return (d < 0).any(1)


def lineage(limbs, i):
    out = set()
    while i >= 0:
        out.add(i)
        i = limbs[i].parent
    return out


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = grow(7), grow(7)
        self.assertEqual(len(a.limbs), len(b.limbs))
        for x, y in zip(a.limbs, b.limbs):
            np.testing.assert_array_equal(x.pts, y.pts)
            np.testing.assert_array_equal(x.rad, y.rad)
        self.assertEqual(len(a.sprays), len(b.sprays))
        self.assertEqual(len(a.cones), len(b.cones))

    def test_connected(self):
        for seed in (1, 4, 9):
            tree = grow(seed)
            for l in tree.limbs:
                self.assertTrue(np.isfinite(l.pts).all())
                self.assertTrue((l.rad > 0).all())
                if l.parent < 0:
                    continue
                parent = tree.limbs[l.parent]
                d = seg_distance(l.pts[0], parent.pts)
                self.assertLessEqual(d, parent.rad.max() + 1e-6, f'seed {seed} order {l.order}')

    def test_sized_from_the_street(self):
        """Seeds 1-3 are the game's anchors: small, median and large
        street trees, with heights that grow with them."""
        t = [specimen_traits(s) for s in (1, 2, 3)]
        d = [x['dbh_in'] for x in t]
        self.assertLess(d[0], 12)
        self.assertTrue(20 <= d[1] <= 35, d)
        self.assertGreater(d[2], 42)
        self.assertTrue(t[0]['height'] < t[1]['height'] < t[2]['height'])
        sizes = [specimen_traits(s)['dbh_in'] for s in range(1, 41)]
        self.assertLessEqual(min(sizes), 6)
        self.assertGreaterEqual(max(sizes), 60)

    def test_varied(self):
        heights, stems, sites = set(), set(), set()
        for seed in range(1, 41):
            t = specimen_traits(seed)
            heights.add(round(t['height']))
            stems.add(t['stems'])
        for seed in range(1, 11):
            sites.add(grow(seed).site.kind)
        self.assertGreaterEqual(len(heights), 10)
        self.assertEqual(stems, {1, 2, 3})
        self.assertEqual(sites, {'yard', 'cutout', 'median'})

    def test_street_pruning(self):
        """Leaves and wood, measured at their lowest reach (a spray hangs
        below its anchor, a limb's underside below its centreline), keep the
        city's 8 ft over the sidewalk and 14 ft over the road with 0.3 m to
        spare, so a model the game scales down a little still clears. Stems
        keep the road's clearance too."""
        def rule(site, p, walk=True):
            y = p[:, 1]
            c = np.zeros(len(p))
            if site.walk is not None and walk:
                c = np.where((y >= site.walk[0]) & (y <= site.walk[1]), 8 * FT, c)
            road = y < site.curb
            if site.far_curb is not None:
                road |= y > site.far_curb
            return np.where(road, 14 * FT, c)
        for seed in (1, 2, 3, 6):
            tree = grow(seed)
            S = np.array([s[0] for s in tree.sprays])
            low = S[:, 2] - SPRAY_HANG - rule(tree.site, S)
            self.assertGreaterEqual(low.min(), .3, f'seed {seed}: foliage over the street')
            for i, l in enumerate(tree.limbs):
                if i == 0 or l.order < 0:
                    continue
                # A stem low over the sidewalk is trunk people walk round.
                low = l.pts[:, 2] - l.rad - rule(tree.site, l.pts, walk=l.order > 0)
                self.assertGreaterEqual(low.min(), .3, f'seed {seed}: limb {i} over the street')

    def test_no_wood_through_wood(self):
        """Stems and scaffold limbs do not pass through each other: two
        pieces of big wood that are not parent and child keep apart, measured
        on their surfaces, away from where they join and outside the stem
        they share."""
        for seed in (2, 3, 5, 8):
            tree = grow(seed)
            big = [i for i, l in enumerate(tree.limbs) if l.order in (0, 1) and l.rad.max() > .05 and not l.dead]
            for n, i in enumerate(big):
                a = tree.limbs[i]
                for j in big[n + 1:]:
                    b = tree.limbs[j]
                    if i in lineage(tree.limbs, j) or j in lineage(tree.limbs, i):
                        continue
                    far = np.ones(len(a.pts), bool)
                    if a.parent == b.parent and np.linalg.norm(a.pts[0] - b.pts[0]) < a.rad[0] + b.rad[0] + .3:
                        # Limbs leaving their parent side by side share a
                        # base (a fork's stems inside the bole): look beyond it.
                        reach = 1.5 if a.order == 0 else 2 * (a.rad[0] + b.rad[0]) + .3
                        far = np.linalg.norm(a.pts - a.pts[0], axis=1) > reach
                    if not far.any():
                        continue
                    far_b = np.ones(len(b.pts), bool)
                    if a.parent == b.parent and np.linalg.norm(a.pts[0] - b.pts[0]) < a.rad[0] + b.rad[0] + .3:
                        far_b = np.linalg.norm(b.pts - b.pts[0], axis=1) > reach
                    if not far_b.any():
                        continue
                    # Only wood that shows: not inside the stem both grow from.
                    if a.parent == b.parent and a.parent >= 0:
                        far &= ~buried(a, tree.limbs[a.parent])
                        far_b &= ~buried(b, tree.limbs[b.parent])
                    if not far.any() or not far_b.any():
                        continue
                    pa, ra = a.pts[far], a.rad[far]
                    d = np.linalg.norm(pa[:, None] - b.pts[far_b][None], axis=2) - ra[:, None] - b.rad[far_b][None]
                    self.assertGreater(d.min(), -.02, f'seed {seed}: limbs {i} and {j} overlap by {-d.min():.2f} m')

    def test_trunk_as_tallied(self):
        """The game picks and scales a model by its trunk: the wood built at
        breast height (stems parted below it combined as the square root of
        the sum of squares) is within 5% of the diameter drawn, and no stem
        of a fork above breast height reaches down to it."""
        for seed in (2, 3, 4, 5, 8):
            tree = grow(seed)
            want = tree.traits['dbh_m'] * 100
            got = growth.measured_dbh(tree)
            self.assertLess(abs(got / want - 1), .05, f'seed {seed}: {got} cm built for {want:.1f}')
            if tree.limbs[0].pts[-1, 2] >= growth.BREAST:
                for l in tree.limbs[1:]:
                    if l.order == 0 and l.parent == 0:
                        self.assertGreater(l.pts[:, 2].min(), 1.6, f'seed {seed}: a stem reaches breast height')

    def test_shoots_one_size(self):
        """A cypress's shoots are the same size on a young tree and an old
        one: spray scales stay within a narrow band on seeds 1 and 3, the
        same band on both."""
        sc = {s: np.array([x[2] for x in grow(s).sprays]) for s in (1, 3)}
        for s, a in sc.items():
            self.assertGreaterEqual(a.min(), .8, f'seed {s}')
            self.assertLessEqual(a.max(), 1.1, f'seed {s}')
        self.assertLess(abs(np.median(sc[1]) - np.median(sc[3])), .05)

    def test_card_budget(self):
        for seed in (1, 2, 3, 4, 9):
            n = len(grow(seed).sprays)
            self.assertLessEqual(n, growth.MAX_SPRAYS)
            self.assertGreaterEqual(n, 150, f'seed {seed}')

    def test_no_bare_poles(self):
        """The crown's edge is foliage: no live stem or limb runs on bare past
        it. A point on a live limb's outer half more than 1 m from any spray
        must have foliage further out from the axis in its sector (+-20 deg,
        +-1.5 m height) and foliage above it within 2 m across."""
        for seed in (2, 3, 7):
            tree = grow(seed)
            T = np.array([s[0] for s in tree.sprays])
            ta, tr = np.arctan2(T[:, 1], T[:, 0]), np.hypot(T[:, 0], T[:, 1])
            for l in tree.limbs:
                if l.dead or l.order not in (0, 1) or l.parent < 0:
                    continue
                arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(l.pts, axis=0), axis=1))]
                for q in l.pts[arc > arc[-1] / 2]:
                    if np.linalg.norm(T - q, axis=1).min() <= 1.:
                        continue
                    a, r = np.arctan2(q[1], q[0]), np.hypot(q[0], q[1])
                    beyond = (np.abs(np.angle(np.exp(1j * (ta - a)))) < .35) & \
                        (np.abs(T[:, 2] - q[2]) < 1.5) & (tr > r)
                    above = (np.hypot(*(T[:, :2] - q[:2]).T) < 2.) & (T[:, 2] > q[2])
                    self.assertTrue(beyond.any() and above.any(),
                                    f'seed {seed}: bare live wood beyond the foliage at {q.round(1)}')


if __name__ == '__main__':
    unittest.main()
