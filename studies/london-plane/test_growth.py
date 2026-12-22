"""Structural checks on the skeleton, without Blender."""
import unittest
from functools import lru_cache

from math import pi

import numpy as np

import growth


@lru_cache(None)
def specimen(seed):
    return growth.specimen(seed)


def unit(v):
    return v / np.linalg.norm(v)


def spread(P):
    """Narrowest horizontal extent of a point set, over twelve bearings."""
    return min(np.ptp(P[:, :2] @ [np.cos(a), np.sin(a)]) for a in np.linspace(0, pi, 12, endpoint=False))


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = growth.specimen(7), growth.specimen(7)
        self.assertEqual(a.notes, b.notes)
        for p, q in zip(a.branches, b.branches):
            np.testing.assert_array_equal(p.points, q.points)
            np.testing.assert_array_equal(p.radii, q.radii)
        np.testing.assert_array_equal([l[0] for l in a.leaves], [l[0] for l in b.leaves])

    def test_connected_sized_and_varied(self):
        regimes, sizes, tops = set(), [], []
        for seed in range(1, 13):
            t = specimen(seed)
            trunk = t.branches[0]
            self.assertEqual(trunk.kind, 'trunk')
            for b in t.branches[1:]:
                parent = t.branches[b.parent]
                # every branch starts on its parent's centre line; pollard
                # sprouts start on the swollen knuckle around a cut end
                knuckle = parent.end == 'knuckle' and b.at == len(parent.points) - 1
                np.testing.assert_allclose(b.points[0], parent.points[b.at], atol=.065 if knuckle else .05)
                self.assertTrue(np.isfinite(b.points).all())
                self.assertTrue((b.radii > 0).all())
                if b.fixed is None:
                    self.assertLessEqual(b.radii[0], parent.radii[b.at] + 1e-9)
                    self.assertTrue((np.diff(b.radii) <= 1e-12).all())
            i = int(np.argmin(abs(trunk.points[:, 2] - 1.37)))
            self.assertAlmostEqual(trunk.radii[i] * 2 / .0254, t.dbh_in, delta=.05 * t.dbh_in)
            self.assertGreater(len(t.leaves), 300)
            L = np.array([l[0] for l in t.leaves])
            # Public Works clearances, plaza pollards too: 8 ft over the
            # sidewalk and the parking lane, 14 ft over the travel lane from
            # 2.4 m out from the curb (the street is 0.15 m below the walk).
            lane = (L[:, 1] > t.curb + 2.4) & (not t.plaza)      # a plaza has no street
            self.assertTrue((L[~lane, 2] > 2.44 + .1).all())
            self.assertTrue((L[lane, 2] > 4.27 - .15 + .1).all())
            if t.regime == 'natural':
                # A broad crown, never fastigiate.
                self.assertGreater(spread(L) / t.notes['top_m'], .5)
                # Planes fork low: without a central leader the trunk ends
                # in a fork not far above the clearance, and big limbs leave it.
                if not t.notes['central_leader']:
                    self.assertLess(trunk.points[-1, 2], t.notes['clear_trunk_m'] + 1.3)
                    limbs = [b for b in t.branches if b.parent == 0 and b.kind != 'stub']
                    self.assertGreaterEqual(len(limbs), 2)
                    # A limb that leaves below the fork leaves the trunk at
                    # an angle; it never runs up beside it like a second stem.
                    for b in limbs:
                        if b.at < len(trunk.points) - 1:
                            axis = unit(trunk.points[-1] - trunk.points[b.at])
                            s = np.cumsum(np.r_[0, np.linalg.norm(np.diff(b.points, axis=0), axis=1)])
                            chord = unit(b.points[int(np.searchsorted(s, .5))] - b.points[0])
                            self.assertGreater(np.degrees(np.arccos(np.clip(chord @ axis, -1, 1))), 35, seed)
            else:
                self.assertGreaterEqual(len(t.knuckles), 12)
            # The root flare stays inside the tree well.
            self.assertLess(trunk.radii.max() * 1.25, t.well / 2)
            regimes.add(t.regime)
            sizes.append(t.dbh_in)
            tops.append(t.notes['top_m'])
        self.assertEqual(regimes, {'natural', 'pollard'})
        self.assertGreater(np.ptp(sizes), 10)
        self.assertGreater(len(set(np.round(tops, 1))), 10)

    def test_wood_clearance(self):
        # The same clearances hold for wood: the underside of every branch
        # once it is clear of the trunk it leaves (old cut stubs on the
        # bole excepted).
        for seed in range(1, 13):
            t = specimen(seed)
            for b in t.branches[1:]:
                if b.kind == 'stub':
                    continue
                away = np.linalg.norm(b.points - b.points[0], axis=1) > t.branches[b.parent].radii[b.at] + b.radii[0]
                P, low = b.points[away], (b.points[:, 2] - b.radii)[away]
                over = (P[:, 1] > t.curb + 2.4) & (not t.plaza)      # a plaza has no street
                self.assertTrue((low[~over] > 2.44 + .1).all(), (seed, b.kind, low[~over].min(initial=9)))
                self.assertTrue((low[over] > 4.27 - .15 + .1).all(), (seed, b.kind, low[over].min(initial=9)))

    def test_clearance_rule(self):
        # The parking lane keeps the sidewalk clearance; 14 ft starts over
        # the travel lane, 2.4 m out from the curb.
        t = growth.Grower(5)
        walk, lane = t.clear_at(np.array([[0, t.curb + 1.6, 0]]))[0], t.clear_at(np.array([[0, t.curb + 2.7, 0]]))[0]
        self.assertAlmostEqual(walk, t.clear_walk, delta=.01)
        self.assertAlmostEqual(lane, t.clear_street, delta=.01)

    def test_trunk_form(self):
        for seed in range(1, 13):
            t = specimen(seed)
            trunk = t.branches[0]
            z, r = trunk.points[:, 2], trunk.radii
            at = lambda h: float(np.interp(h, z, r))
            dbh = at(1.37)
            # A bell-shaped root flare that rises to about 0.8 m on old
            # trees and grows with age: young planted trees run almost
            # straight into the ground.
            if t.dbh_in >= 16:
                self.assertGreater(at(.5) / dbh, 1.18, seed)
                self.assertGreater(at(.8) / dbh, 1.07, seed)
            elif t.dbh_in < 10:
                self.assertLess(at(.5) / dbh, 1.12, seed)
            self.assertGreater(at(.5) / dbh, 1.03, seed)
            # The bole does not narrow into the fork: it holds its girth or
            # swells under the union; a pollard's head is its widest part
            # above the flare.
            top = z[-1]
            if t.regime == 'pollard':
                self.assertGreater(r[-1], 1.05 * dbh, seed)
            elif not t.notes['central_leader']:
                self.assertGreaterEqual(r[-1], .98 * at(top - .8), seed)
                self.assertGreater(at(top - .5), .93 * dbh, seed)

    def test_pollard_framework(self):
        seen = 0
        for seed in range(1, 13):
            t = specimen(seed)
            if t.regime != 'pollard':
                continue
            seen += 1
            ends = np.array([t.branches[k].points[-1] for k in t.knuckles])
            # Arms reach out eight to ten trunk diameters (more in a plaza),
            # and are thick, old wood: near trunk-thick where they leave.
            self.assertGreater(spread(ends) / t.dbh, 10 if t.plaza else 8, seed)
            arms = [b for b in t.branches if b.kind == 'arm' and b.parent == 0]
            self.assertGreater(max(b.radii[0] for b in arms), .55 * t.branches[0].radii[-1], seed)
            # The sprouts close into one canopy, domed or flat, never a bowl:
            # the top over the centre is no lower than out towards the rim.
            L = np.array([l[0] for l in t.leaves])
            d = np.hypot(*(L[:, :2] - t.branches[0].points[-1, :2]).T)
            R = np.percentile(d, 90)
            centre = np.percentile(L[d < .3 * R, 2], 95)
            rim = np.percentile(L[(d > .55 * R) & (d < .85 * R), 2], 95)
            self.assertGreater(centre, rim - .15, (seed, centre, rim))
        self.assertGreater(seen, 0)

    def test_young_trees_keep_a_leader(self):
        young = [specimen(s) for s in range(1, 13)]
        young = [t for t in young if t.regime == 'natural' and t.dbh_in < 9]
        self.assertGreaterEqual(len(young), 2)
        self.assertGreaterEqual(np.mean([t.notes['central_leader'] for t in young]), .6)

    def test_scaffolds_spaced_up_the_leader(self):
        # A nursery-trained leader carries its scaffolds spaced up its
        # length, not in a whorl: no 0.3 m of it carries a quarter of them.
        seen = 0
        for seed in range(1, 13):
            t = specimen(seed)
            if t.regime != 'natural' or not t.notes['central_leader']:
                continue
            seen += 1
            z = np.array([t.branches[0].points[b.at, 2] for b in t.branches if b.parent == 0 and b.kind == 'limb'])
            crowd = max(((z >= h) & (z < h + .3)).sum() for h in z)
            self.assertLessEqual(crowd, max(3, .25 * len(z)), (seed, len(z), crowd))
        self.assertGreater(seen, 0)

    def test_leaf_frames_are_rotations(self):
        t = growth.specimen(3)
        pos, rot, size, vigour = growth.leaf_frames(t.leaves, 3)
        eye = np.einsum('nij,nik->njk', rot, rot)
        np.testing.assert_allclose(eye, np.broadcast_to(np.eye(3), eye.shape), atol=1e-6)
        np.testing.assert_allclose(np.linalg.det(rot), 1, atol=1e-6)
        # Blender XYZ Euler round trip
        e = growth.euler_xyz(rot)
        cx, cy, cz = np.cos(e.T)
        sx, sy, sz = np.sin(e.T)
        rz = np.stack([np.stack([cz, -sz, 0 * cz], 1), np.stack([sz, cz, 0 * cz], 1), np.stack([0 * cz, 0 * cz, 1 + 0 * cz], 1)], 1)
        ry = np.stack([np.stack([cy, 0 * cy, sy], 1), np.stack([0 * cy, 1 + 0 * cy, 0 * cy], 1), np.stack([-sy, 0 * cy, cy], 1)], 1)
        rx = np.stack([np.stack([1 + 0 * cx, 0 * cx, 0 * cx], 1), np.stack([0 * cx, cx, -sx], 1), np.stack([0 * cx, sx, cx], 1)], 1)
        np.testing.assert_allclose(rz @ ry @ rx, rot, atol=1e-6)
        self.assertTrue((rot[:, 2, 2] > 0).all())     # blades face up-ish


if __name__ == '__main__':
    unittest.main()
