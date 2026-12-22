"""Structure checks that run without Blender."""
import unittest

import numpy as np

import growth
import measure
import shoot


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = growth.grow(7), growth.grow(7)
        np.testing.assert_array_equal(a['P'], b['P'])
        np.testing.assert_array_equal(a['r'], b['r'])
        np.testing.assert_array_equal(a['sites']['pos'], b['sites']['pos'])

    def test_connected_and_sized(self):
        for seed in range(1, 7):
            g = growth.grow(seed)
            P, r, par = g['P'], g['r'], g['parent']
            self.assertTrue(np.isfinite(P).all() and (r > 0).all())
            self.assertEqual(int((par < 0).sum()), 1)
            self.assertTrue((par < np.arange(len(P))).all(), 'parents precede children')
            step = np.linalg.norm(P[1:] - P[par[1:]], axis=1)
            self.assertTrue((step > .01).all() and (step < .4).all())
            # Every branch is no thicker than the one it leaves.
            self.assertTrue((r[1:] <= r[par[1:]] * 1.0001).all())
            # The trunk with its bark matches the drawn DBH at breast height.
            stem = g['paths'][0]
            i = min(stem, key=lambda k: abs(P[k][2] - 1.37))
            dbh = g['spec']['dbh_m']
            lift = growth.bark_lift(dbh / 2, g['spec']['rough'])
            self.assertAlmostEqual(2 * (r[i] * 1.04 + lift) / dbh, 1.0, delta=.04)

    def test_varied(self):
        specs = [growth.plan(s) for s in range(1, 41)]
        self.assertGreaterEqual(len({s['habit'] for s in specs}), 3)
        d = np.array([s['dbh_in'] for s in specs])
        self.assertLess(d.min(), 7)
        self.assertGreater(d.max(), 14)
        self.assertEqual(len({round(s['height'], 4) for s in specs}), 40)

    def test_any_ten_seeds_show_the_city(self):
        specs = [growth.plan(s) for s in range(1, 301)]
        for a in range(0, 291):
            ten = specs[a:a + 10]
            self.assertIn('codominant', {s['habit'] for s in ten}, 'seeds %d-%d' % (a + 1, a + 10))
            self.assertTrue(any(s['young'] for s in ten), 'seeds %d-%d' % (a + 1, a + 10))
        d = np.array([s['dbh_in'] for s in specs])
        # San Francisco: median about 6.5 in, a third at 4 in or less.
        self.assertLess(abs(np.median(d) - 6.5), 1.)
        self.assertLess(abs((d <= 4).mean() - .36), .06)

    def test_leaf_area_is_realistic(self):
        """One-sided leaf area over the crown's plan area: 3-8 for an
        established broadleaf crown, less for a nursery tree."""
        for seed in range(1, 7):
            g = growth.grow(seed)
            S = g['sites']
            area = np.array([m['area'] for m in shoot.meshes()])[S['proto']] * S['scale'] ** 2
            lai = area.sum() / growth.footprint(S['pos'], .5)
            lo, hi = (2., 5.) if g['spec']['young'] else (3., 8.)
            self.assertTrue(lo <= lai <= hi, 'seed %d: leaf area index %.1f' % (seed, lai))

    def test_codominant_stems_part_below_the_crown(self):
        for seed in range(1, 60):
            spec = growth.plan(seed)
            if spec['habit'] != 'codominant':
                continue
            g = growth.grow(seed)
            P, par, kind = g['P'], g['parent'], g['kind']
            fork = P[par[(kind == 1) & (kind[np.maximum(par, 0)] == 0)]][:, 2].min()
            self.assertLess(fork, spec['crown_base'] - .2, 'seed %d' % seed)
            return

    def test_crown_closes_from_the_street(self):
        """San Francisco Brisbane box crowns show 4-11 % sky from below.
        Hold every established crown of ten consecutive seeds to 11 % from
        the street on this geometric measure, and a young one (seen
        through its narrow head) to 28 %."""
        for seed in range(1, 11):
            g = growth.grow(seed)
            gap = measure.side_gap(g)
            self.assertLessEqual(gap, .28 if g['spec']['young'] else .11, 'seed %d: sky %.3f' % (seed, gap))

    def test_clear_over_sidewalk_and_street(self):
        """8 ft over the sidewalk and the parking lane, 14 ft over the
        travel lane, on the built wood and leaves."""
        seen = set()
        for seed in range(1, 9):
            g = growth.grow(seed)
            c = measure.clearance(g)
            self.assertEqual(c['below_rule'], 0, 'seed %d: %s' % (seed, c))
            seen |= {k for k in ('walk', 'parking', 'travel') if c[k] is not None}
        self.assertEqual(seen, {'walk', 'parking', 'travel'})

    def test_crown_billows_rather_than_fills_a_box(self):
        """An established crown is a cluster of limb domes with gaps
        between them: from the street its outline fills less of its box
        than one smooth solid does (about 0.83 on this measure for an
        ellipse) and narrows toward the top."""
        for seed in (1, 3, 4, 6, 9):
            o = measure.outline(growth.grow(seed))
            self.assertLessEqual(o['fill'], .82, 'seed %d: %s' % (seed, o))
            self.assertLessEqual(o['top'], .78, 'seed %d: %s' % (seed, o))

    def test_crown_comes_down_to_the_rule(self):
        """Lifted only as far as the rule needs: the lowest wood or leaf
        over the sidewalk is within 0.7 m of the 8 ft line."""
        for seed in (1, 3, 6, 9):
            g = growth.grow(seed)
            self.assertFalse(g['spec']['commercial'], 'seed %d is on a commercial street' % seed)
            c = measure.clearance(g)
            self.assertLessEqual(c['walk'], growth.WALK_CLEAR + .7, 'seed %d: %s' % (seed, c))

    def test_nursery_head_is_upright(self):
        """A young tree's head is narrow and upright, deeper than wide, and
        starts at the 8 ft line rather than a metre above it."""
        for seed in (2, 5, 7, 10):
            g = growth.grow(seed)
            Q = np.concatenate([q for q, _ in growth.shoot_points(g['sites'], 'leaf')])
            z0, z1 = np.percentile(Q[:, 2], [2, 98])
            x0, x1 = np.percentile(Q[:, 0], [2, 98])
            self.assertGreater((z1 - z0) / (x1 - x0), 1.1, 'seed %d' % seed)
            self.assertLess(z0, growth.WALK_CLEAR + .35, 'seed %d: head starts at %.2f m' % (seed, z0))

    def test_nursery_stem_has_short_temporary_branches(self):
        """A young tree's stem below the crown carries 4-10 short woody
        laterals (each under 0.5 m, ending in leaves), and no foliage lies
        along the stem itself."""
        for seed in (2, 5):
            g = growth.grow(seed)
            P, par, kind = g['P'], g['parent'], g['kind']
            low = g['spec']['crown_base'] - .1
            stem = kind == 0
            roots = np.flatnonzero(~stem & stem[np.maximum(par, 0)] & (par >= 0) & (P[np.maximum(par, 0), 2] < low))
            self.assertTrue(4 <= len(roots) <= 10, 'seed %d: %d laterals' % (seed, len(roots)))
            top = np.arange(len(P))
            for i in range(len(P)):
                if par[i] >= 0 and not stem[par[i]]:
                    top[i] = top[par[i]]
            for j in roots:
                mine = np.flatnonzero(top == j)
                reach = np.linalg.norm(P[mine] - P[par[j]], axis=1).max()
                self.assertLess(reach, .5, 'seed %d: lateral %.2f m' % (seed, reach))
                self.assertTrue(np.isin(mine, g['sites']['node']).any(), 'seed %d: bare lateral' % seed)
            on_stem = g['sites']['node'][stem[g['sites']['node']]]
            self.assertFalse((P[on_stem, 2] < low).any(), 'seed %d: leaves along the stem' % seed)

    def test_forks_hand_their_girth_on(self):
        """No trunk or stem ends in a cap at a fork, its limbs out of the
        shoulders: along every chain of wood over 3 cm the swept radius
        keeps at least 60 % of its girth for two of its radii."""
        for seed in (6, 8, 9):
            g = growth.grow(seed)
            for path in g['paths']:
                ids = list(path)
                if len(ids) < 2:
                    continue
                rad = growth.tube_radii(g, ids)
                arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g['P'][ids], axis=0), axis=1))]
                for k in np.flatnonzero(rad > .03):
                    near = (arc > arc[k]) & (arc <= arc[k] + 2 * rad[k])
                    if near.any():
                        self.assertGreaterEqual(rad[near].min() / rad[k], .6,
                                                'seed %d: %.3f m to %.3f m at %.2f m up' % (seed, rad[k], rad[near].min(), g['P'][ids[k]][2]))

    def test_every_branch_ends_in_foliage(self):
        """No bare limb tips: every branch end above the clear stem holds a shoot."""
        for seed in (2, 4, 7, 10):
            g = growth.grow(seed)
            par = g['parent']
            tip = np.ones(len(par), bool)
            tip[par[par >= 0]] = False
            bare = np.setdiff1d(np.flatnonzero(tip), g['sites']['node'])
            self.assertEqual(len(bare), 0, 'seed %d: %d bare tips' % (seed, len(bare)))

    def test_dbh_override(self):
        self.assertEqual(growth.plan(3, 3.0)['dbh_in'], 3.0)

    def test_prototypes_fixed(self):
        a = [b.arrays()[0] for _, b in shoot.prototypes()]
        b = [b.arrays()[0] for _, b in shoot.prototypes()]
        self.assertEqual(len(a), shoot.TIP_FIRST + shoot.TIP_VARIANTS)
        for x, y in zip(a, b):
            np.testing.assert_array_equal(x, y)


if __name__ == '__main__':
    unittest.main()
