"""Structure checks that run without Blender."""
import unittest
import numpy as np
import growth
import shoot


def steps(t):
    """Ring-like steps in thick wood: nodes where the radius drops by more
    than 11% at once, and three times faster than along the stretch around."""
    out = []
    for ch in t.chains:
        r = t.radius[ch[1:]]
        z = t.pos[ch[1:], 2]
        d = -np.log(r[1:]/r[:-1])
        for i in range(len(d)):
            if r[i] < .03 or z[i] < .6:
                continue
            w = np.r_[d[max(0, i - 4):i], d[i + 1:i + 5]]
            if d[i] > .12 and (len(w) == 0 or d[i] > 3*max(np.median(w), .01)):
                out.append(int(ch[1 + i]))
    return out


def floor(p):
    """San Francisco's clearance over a point: 8 ft over the sidewalk and
    the parking lane, 14 ft over the travel lane, from 2.4 m out from the
    curb."""
    return np.where(p[..., 1] < growth.CURB - 2.4, 4.27, 2.44)


def crown_share(t):
    """Share of the tree's height in crown, as a photo reads it: from the
    lowest 25 cm band of shoots at least 35% as wide as the widest band, up
    to the top."""
    s = t.sites
    H = t.pos[:, 2].max()
    zb = np.arange(0, H, .25)
    wid = []
    for z0 in zb:
        b = s[(s[:, 2] >= z0) & (s[:, 2] < z0 + .25)]
        wid.append(max(np.ptp(b[:, 0]), np.ptp(b[:, 1])) + .5 if len(b) > 2 else 0)
    wid = np.array(wid)
    return (H - zb[np.flatnonzero(wid > .35*wid.max())[0]])/H


def gaps(t, cell=.3):
    """Share of see-through cells inside the crown's outline, looking from
    the street and from along it: cells of 30 cm with no shoot in them,
    between the outermost shoots of their row."""
    s = t.sites
    worst = 0.
    for k in (0, 1):
        ij = np.floor(s[:, [k, 2]]/cell).astype(int)
        ij -= ij.min(0)
        occ = np.zeros(ij.max(0) + 1, bool)
        occ[ij[:, 0], ij[:, 1]] = True
        rows = np.flatnonzero(occ.any(0))
        lo, hi = np.percentile(rows, [8, 92]).astype(int)
        tot = hole = 0
        for r in range(lo, hi + 1):
            c = np.flatnonzero(occ[:, r])
            if len(c) < 2:
                continue
            tot += c[-1] - c[0] + 1
            hole += (~occ[c[0]:c[-1] + 1, r]).sum()
        worst = max(worst, hole/max(tot, 1))
    return worst


_trees = {}


def tree(seed):
    if seed not in _trees:
        _trees[seed] = growth.grow(seed)
    return _trees[seed]


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = growth.grow(7), growth.grow(7)
        np.testing.assert_array_equal(a.pos, b.pos)
        np.testing.assert_array_equal(a.radius, b.radius)
        np.testing.assert_array_equal(a.sites, b.sites)
        self.assertEqual(a.stats, b.stats)
        self.assertEqual(len(a.roots), len(b.roots))

    def test_connected_and_plausible(self):
        forms, heights, widths, dbhs = set(), [], [], []
        for seed in range(1, 13):
            t = tree(seed)
            self.assertTrue(np.isfinite(t.pos).all())
            self.assertTrue((t.radius > 0).all())
            # Every node but the root hangs from an earlier node.
            self.assertEqual(t.parent[0], -1)
            self.assertTrue((t.parent[1:] < np.arange(1, len(t.pos))).all())
            self.assertTrue((t.parent[1:] >= 0).all())
            # A child is never thicker than its parent.
            self.assertTrue((t.radius[1:] <= t.radius[t.parent[1:]] + 1e-9).all())
            # Chains cover every node exactly once (beyond their junction).
            seen = np.zeros(len(t.pos), int)
            seen[t.chains[0]] += 1          # the root chain
            for ch in t.chains[1:]:
                self.assertEqual(t.parent[ch[1]], ch[0])
                seen[ch[1:]] += 1
            self.assertTrue((seen == 1).all())
            self.assertGreater(len(t.sites), 150)
            dbh = t.stats['dbh_cm']
            dbhs.append(dbh)
            self.assertTrue(2 < dbh < 70)
            # Aerial roots only on older trees.
            if t.roots:
                self.assertGreater(dbh, 20)
            # Thick wood tapers smoothly along each axis: no ring-like step
            # at a fork (the root flare below 60 cm is a swelling).
            self.assertEqual(steps(t), [])
            # The crown's spread follows the trunk (SF trees: about 17-20
            # trunk diameters), a little more on young trees.
            w = max(np.ptp(t.sites[:, 0]), np.ptp(t.sites[:, 1])) + .5
            if dbh > 25:
                self.assertTrue(15 < w/(dbh/100) < 22)
            else:
                self.assertTrue(15 < w/(dbh/100) < 31)
            # No hooks or coils: branches end heading the way they started.
            every, upper = growth.reversals(t)
            self.assertLess(every, .03)
            self.assertLess(upper, .02)
            # The crown comes down to the clearance; the stem flares at the
            # ground; a low fork really forks low.
            if t.stats['form'] == 'low':
                self.assertLess(growth.first_fork(t), 1.3)
            self.assertAlmostEqual(t.stats['fork_m'], growth.first_fork(t), places=2)
            forms.add(t.stats['form'])
            heights.append(t.stats['height_m']); widths.append(t.stats['crown_width_m'])
        self.assertEqual(forms, {'standard', 'low', 'multi'})
        self.assertGreater(np.ptp(heights), 2.)
        self.assertGreater(np.ptp(widths), 2.)
        # The city's spread: young trees under 15 cm as well as old ones,
        # and any run of seeds a fair sample: about a quarter under 15 cm,
        # a tenth over the 90th percentile (18 in).
        self.assertLess(min(dbhs), 15)
        self.assertGreater(max(dbhs), 35)
        d10 = np.array(dbhs[:10])          # seeds 1-10
        self.assertTrue(2 <= (d10 < 15.3).sum() <= 4)
        self.assertLessEqual((d10 > 45.7).sum(), 2)

    def test_city_clearance(self):
        for seed in range(1, 13):
            t = tree(seed)
            # Shoots, aerial roots and wood all clear the city's clearance
            # over the sidewalk, the parked cars and the traffic.
            # A shoot's leaves reach about 45 cm round it.
            reach = np.maximum(floor(t.sites), floor(t.sites - [0, .45, 0]))
            self.assertTrue((t.sites[:, 2] > reach).all(), seed)
            for r in t.roots:
                self.assertTrue((r[:, 2] >= floor(r)).all(), seed)
            # Under it there is only wood over the 1.2 m cutout, the whole
            # thickness of it, with its fluting, collars and bark.
            p, r = t.pos[1:], t.radius[1:]*1.25 + .02
            under = p[:, 2] - r < floor(p)
            over_well = (np.abs(p[:, 0]) + r <= .6) & (np.abs(p[:, 1]) + r <= .6)
            self.assertFalse((under & ~over_well).any(), seed)

    def test_crown(self):
        for seed in range(1, 13):
            t = tree(seed)
            if t.stats['young']:
                continue
            # The crown comes down to the clearance: its lowest shoots over
            # the walk are within 30 cm of it, and the crown is most of
            # the tree, two thirds on trees of 20 cm and more.
            walk = t.sites[t.sites[:, 1] >= growth.CURB]
            self.assertLess(walk[:, 2].min(), 2.44 + .3, seed)
            self.assertGreater(crown_share(t), .6 if t.stats['dbh_cm'] > 20 else .45, seed)
            # One closed mound: no sky through its middle.
            self.assertLess(gaps(t), .05, seed)

    def test_shoots(self):
        for i in range(10):
            c = shoot.cluster(i)
            self.assertGreater(len(c['leaf_faces']), 40*30)
            self.assertTrue(np.isfinite(c['leaf_verts']).all())
            self.assertTrue((c['leaf_age'] >= 0).all() and (c['leaf_age'] <= 1).all())


if __name__ == '__main__':
    unittest.main()
