"""Structural checks on the skeleton, without Blender."""
import unittest

import numpy as np

import shoots
import structure as S


class Skeleton(unittest.TestCase):
    def test_repeatable(self):
        a, b = S.grow(7), S.grow(7)
        np.testing.assert_array_equal(a.pos, b.pos)
        np.testing.assert_array_equal(a.radius, b.radius)
        np.testing.assert_array_equal(a.sites, b.sites)
        self.assertEqual(a.traits, b.traits)

    def test_connected_and_sized(self):
        for seed in range(1, 13):
            sk = S.grow(seed)
            n = len(sk.pos)
            self.assertTrue(np.isfinite(sk.pos).all())
            self.assertTrue((sk.radius > 0).all())
            # Parents come first, and every node hangs from the root.
            self.assertEqual(sk.parent[0], -1)
            self.assertTrue((sk.parent[1:] < np.arange(1, n)).all())
            self.assertTrue((sk.parent[1:] >= 0).all())
            # Each chain starts at its junction and follows parent links.
            for c in sk.chains[1:]:
                self.assertTrue((sk.parent[c[1:]] == c[:-1]).all())
            # Breast-height diameter matches the drawn inventory value.
            trunk = np.flatnonzero(sk.kind == S.TRUNK)
            k = trunk[np.argmin(abs(sk.pos[trunk, 2] - S.BREAST))]
            self.assertAlmostEqual(2 * sk.radius[k], sk.traits['dbh_m'], delta=.02 * sk.traits['dbh_m'] + .002)
            self.assertGreater(len(sk.sites), 200)

    def test_varied(self):
        heights, forms, leaders = set(), set(), set()
        for seed in range(1, 21):
            t = S.grow(seed).traits
            heights.add(round(t['height_m']))
            forms.add(round(t['dominance'], 1))
            leaders.add(t['leaders'])
        self.assertGreaterEqual(len(heights), 6)
        self.assertGreaterEqual(len(forms), 5)
        self.assertGreaterEqual(len(leaders), 3)

    def test_ages_mixed(self):
        # Seeds step through the inventory size distribution, so any run of
        # ten seeds holds young, middle-aged and old trees.
        for start in (1, 11):
            ts = [S.grow(s).traits for s in range(start, start + 10)]
            dbh = sorted(t['dbh_in'] for t in ts)
            self.assertLess(dbh[0], 7)
            self.assertGreater(dbh[-1], 19)
            self.assertGreaterEqual(sum(t['young'] for t in ts), 1)
            self.assertGreaterEqual(sum(t['habit'] == 'leader' for t in ts), 2)
            # Mature forms vary: upright ovals and broad or spreading crowns.
            forms = [t['habit'] for t in ts]
            self.assertGreaterEqual(forms.count('oval'), 2)
            self.assertGreaterEqual(forms.count('broad') + forms.count('spreading'), 2)
            for t in ts:
                if t['young']:
                    self.assertEqual(t['habit'], 'leader')
                    self.assertEqual(t['leaders'], 1)
                # Stakes come off after a season or two.
                self.assertEqual(t['staked'], t['dbh_in'] < 4.2)

    def test_clearance(self):
        # The geometry the render instances keeps San Francisco's clearance:
        # 8 ft over the paving and the parking lane, 14 ft over the travel
        # lane from 2.4 m out from the curb. Every vertex of every shoot
        # system (its own prototype, scaled and turned into its frame, as
        # the render places it) and all wood off the trunk are measured.
        # Wood over the soil cutout and a young tree's short temporary
        # shoots are exempt.
        def floor(y):
            return np.where(y < S.CURB_Y - 2.4, S.CLEAR_STREET,
                            np.where(y < S.CURB_Y, S.CLEAR_WALK, S.CURB_H + S.CLEAR_WALK))
        protos = [shoots.spray(i)['verts'] for i in range(shoots.PROTOTYPES)]
        for v in protos:
            self.assertLessEqual(v[:, 2].max(), S.SPRAY_LEN)
            self.assertLessEqual(np.hypot(v[:, 0], v[:, 1]).max(), S.SPRAY_RAD)
        reach = np.hypot(S.SPRAY_LEN, S.SPRAY_RAD)
        over_parking = 0
        for seed in range(1, 13):
            sk = S.grow(seed)
            frames = S.spray_frames(sk.site_dir)
            temp = sk.kind[sk.site_node] == S.TEMP
            # Only shoots that could reach below the highest floor.
            near = ~temp & (sk.sites[:, 2] - sk.site_size * reach < S.CLEAR_STREET + .01)
            for k, v in enumerate(protos):
                for i in np.flatnonzero(near & (sk.site_proto == k)):
                    w = sk.sites[i] + sk.site_size[i] * v @ frames[i].T
                    gap = w[:, 2] - floor(w[:, 1])
                    j = int(np.argmin(gap))
                    self.assertGreater(gap[j], 0, f'seed {seed}: shoot {i} at y {w[j, 1]:.2f} m, {w[j, 2]:.2f} m up')
                    over_parking += np.any((w[:, 1] < S.CURB_Y) & (w[:, 1] > S.CURB_Y - 2.4) & (w[:, 2] < S.CLEAR_STREET))
            half = S.well_half(sk.traits['dbh_m'])
            P, r = sk.pos, sk.radius
            wood = np.isin(sk.kind, (S.SCAFFOLD, S.CROWN, S.SPROUT))
            over_well = np.maximum(np.abs(P[:, 0]), np.abs(P[:, 1])) + r <= half
            low = wood & ~over_well & (P[:, 2] - r <= floor(P[:, 1]))
            self.assertFalse(low.any(), f'seed {seed}: wood over the paving at {P[low][:1].round(2)}')
            # Epicormic sprouts on a maintained street tree start above 8 ft.
            for c in sk.chains:
                if sk.kind[c[-1]] == S.SPROUT:
                    self.assertGreater(sk.pos[c[0], 2], S.CURB_H + S.CLEAR_WALK, f'seed {seed}: low sprout')
        # Over the parking lane the floor is 8 ft, not 14: crowns come down.
        self.assertGreater(over_parking, 0)

    def test_young_street_tree(self):
        # A sapling is not a pole with a ball on top: it keeps a few short
        # temporary shoots on its stem, and its crown is a narrow pyramid
        # leafy to the top of its leader. The closed cone is a sapling's
        # form only: bigger single-leader trees open and broaden with size.
        saplings = 0
        for seed in range(1, 21):
            sk = S.grow(seed)
            t = sk.traits
            temp_chains = [c for c in sk.chains if sk.kind[c[-1]] == S.TEMP]
            if not t['young']:
                self.assertEqual(temp_chains, [], f'seed {seed}: temporary shoots on a grown tree')
                if t['habit'] == 'leader':
                    self.assertGreater(t['spread_m'] / t['height_m'], .4, f'seed {seed}: a sapling cone')
                continue
            saplings += 1
            self.assertLess(t['dbh_in'], S.SAPLING_IN)
            self.assertGreaterEqual(len(temp_chains), 3, f'seed {seed}')
            temp = sk.kind[sk.site_node] == S.TEMP
            for c in temp_chains:
                self.assertLess(np.linalg.norm(np.diff(sk.pos[c], axis=0), axis=1).sum(), .3)
                self.assertTrue(np.isin(c[-1], sk.site_node[temp]), f'seed {seed}: bare temporary shoot')
            crown = sk.sites[~temp]
            # A narrow pyramid: well under as wide as it is long.
            width = 2 * np.percentile(np.hypot(crown[:, 0], crown[:, 1]), 98)
            length = np.ptp(crown[:, 2])
            self.assertLess(width / length, .75, f'seed {seed}: a ball, not a pyramid')
            # Leafy to the top of its leader: no bare pole above a tuft.
            self.assertGreater(crown[:, 2].max(), .92 * t['height_m'], f'seed {seed}: leader cut short')
        self.assertGreaterEqual(saplings, 2)

    def test_live_wood_ends_in_foliage(self):
        # No bare pole or twig runs past the leaves: every crown or limb tip
        # carries a shoot, and wood far from any shoot has foliage further
        # out in its sector (it is inside the crown, not outside it).
        for seed in range(1, 13):
            sk = S.grow(seed)
            n = len(sk.pos)
            has_kid = np.zeros(n, bool)
            has_kid[sk.parent[sk.parent >= 0]] = True
            wood = np.isin(sk.kind, (S.SCAFFOLD, S.CROWN))
            T = sk.sites
            for k in np.flatnonzero(wood & ~has_kid):
                self.assertLess(np.linalg.norm(T - sk.pos[k], axis=1).min(), .05,
                                f'seed {seed}: bare tip at {sk.pos[k].round(1)}')
            ta, tr = np.arctan2(T[:, 1], T[:, 0]), np.hypot(T[:, 0], T[:, 1])
            reach = max(1., .25 * sk.traits['spread_m'])
            for q in sk.pos[wood]:
                # Stems near the axis under the crown are fine; limbs out
                # toward the crown's edge must be inside foliage.
                if np.hypot(q[0], q[1]) < reach or np.linalg.norm(T - q, axis=1).min() <= 1.:
                    continue
                a, rq = np.arctan2(q[1], q[0]), np.hypot(q[0], q[1])
                beyond = (np.abs(np.angle(np.exp(1j * (ta - a)))) < .35) & (np.abs(T[:, 2] - q[2]) < 1.5) & (tr > rq)
                self.assertTrue(beyond.any(), f'seed {seed}: bare limb outside the crown at {q.round(1)}')

    def test_shoots(self):
        for i in range(3):
            a = shoots.spray(i)
            self.assertTrue(np.isfinite(a['verts']).all())
            self.assertEqual(len(a['faces']), len(a['slot']))
            self.assertLess(a['faces'].max(), len(a['verts']))
            self.assertGreater((a['slot'] == 0).sum(), 16 * 80)


if __name__ == '__main__':
    unittest.main()
