"""Structure, determinism and variation, without Blender."""
import unittest

import numpy as np

import growth
import leaves
import measure
import wood


def build(seed):
    t = growth.grow(seed)
    rng = np.random.default_rng(np.random.SeedSequence([seed, 3]))
    placed, shoots = leaves.place(t, rng, 12)
    return t, placed, shoots


class Growth(unittest.TestCase):
    def test_repeatable(self):
        (a, pa, _), (b, pb, _) = build(7), build(7)
        for key in ('pos', 'parent', 'radius', 'tips'):
            np.testing.assert_array_equal(a[key], b[key])
        for key in pa:
            np.testing.assert_array_equal(pa[key], pb[key])

    def test_connected_and_sized(self):
        for seed in range(1, 11):
            t = growth.grow(seed)
            pos, parent, r = t['pos'], t['parent'], t['radius']
            self.assertEqual(parent[0], -1)
            self.assertTrue((parent[1:] >= 0).all() and (parent[1:] < np.arange(1, len(pos))).all())
            self.assertTrue(np.isfinite(pos).all() and (r > 0).all())
            step = np.linalg.norm(pos[1:] - pos[parent[1:]], axis=1)
            self.assertTrue((step > .01).all() and (step < 1.).all())
            # The trunk matches the seed's diameter at breast height.
            trunk = np.flatnonzero(t['kind'] == growth.TRUNK)
            bh = trunk[np.argmin(np.abs(pos[trunk, 2] - growth.BREAST))]
            self.assertAlmostEqual(r[bh]*200, t['params']['dbh_cm'], delta=.5)
            # Nothing but the trunk and roots below the cleared height.
            low = pos[:, 2] < t['params']['clear'] - .75
            self.assertTrue(np.isin(t['kind'][low], [growth.TRUNK, growth.ROOT]).all())
            # Every node lies on exactly one branch path.
            cs = growth.chains(t)
            seen = np.concatenate([cs[0]] + [c[1:] for c in cs[1:]])
            self.assertEqual(len(seen), len(pos))
            self.assertEqual(len(np.unique(seen)), len(pos))

    def test_varied(self):
        forms, dbh, widths = set(), set(), []
        for seed in range(1, 21):
            p = growth.specimen(seed)
            forms.add(p['form'])
            dbh.add(round(p['dbh_cm']))
            widths.append(p['width'])
        self.assertEqual(forms, {'leader', 'decurrent'})
        self.assertGreater(len(dbh), 12)
        self.assertGreater(max(widths) / min(widths), 1.8)

    def test_leaves_and_wood(self):
        t, placed, shoots = build(3)
        self.assertGreater(len(placed['pos']), 10 * len(t['tips']))
        self.assertTrue(np.isfinite(placed['rot']).all())
        v, (loops, sizes), uv, r, cut = wood.mesh(t, growth.chains(t), shoots, np.random.default_rng(1))
        self.assertEqual(len(loops), sizes.sum())
        self.assertEqual(len(uv), len(loops))
        self.assertLess(loops.max(), len(v))
        self.assertTrue(np.isfinite(v).all())

    def test_clear_of_walkway_and_street(self):
        # Crews cut branches back to a lateral, so nothing hangs into the
        # walkway or street space: no leaves and no wood, the shoots drawn
        # on through the leaves included. 8 ft over all the sidewalk's
        # concrete, kerb side of the trunk included, and 14 ft over the
        # travel lane. Only over the tree well and the property side does
        # each tree have its own, lower cut height.
        x0, (y0, y1) = growth.WELL_X, growth.WELL_Y

        def required(p, x, y):
            well = (np.abs(x) < x0) & (y > y0) & (y < y1)
            return np.select([y < growth.LANE_Y, well, y < growth.PROPERTY_Y],
                             [4.27, p['well_clear'], 2.44], p['property_clear'])

        for seed in range(1, 11):
            t, placed, (tip, axis, ext) = build(seed)
            p, kind = t['params'], t['kind']
            wood = np.isin(kind, [growth.LIMB, growth.SHOOT])
            pts = np.r_[t['pos'][wood] - [0, 0, 1]*t['radius'][wood, None], tip + axis*ext[:, None]]
            # Limbs may leave the trunk low over the well.
            limb = np.r_[kind[wood] == growth.LIMB, np.zeros(len(tip), bool)]
            near = np.hypot(pts[:, 0], pts[:, 1]) < .5
            low = (pts[:, 2] < required(p, pts[:, 0], pts[:, 1])) & ~(limb & near)
            lp = placed['pos']
            leaf_low = lp[:, 2] < required(p, lp[:, 0], lp[:, 1])
            with self.subTest(seed=seed):
                self.assertEqual(int(low.sum()), 0, pts[low][:5].round(2).tolist())
                self.assertEqual(int(leaf_low.sum()), 0, lp[leaf_low][:5].round(2).tolist())

    def test_dense_and_green(self):
        # A street magnolia's crown is dark glossy green and nearly opaque
        # from the side: leaf area 4.5-5.5 per footprint, little sky seen
        # through it, only flashes of rust underside. Its outline billows,
        # so the hull around it holds more air than the crown does. Young,
        # mid-size and big trees.
        for seed in (1, 5, 9, 4):
            t, placed, _ = build(seed)
            m = measure.crown(placed)
            with self.subTest(seed=seed, **{k: round(v, 2) for k, v in m.items()}):
                self.assertGreaterEqual(m['lai'], 4.4)
                self.assertLessEqual(m['lai'], 5.8)
                self.assertLess(m['side_holes'], .08)
                self.assertLess(m['front_holes'], .08)
                self.assertLess(m['side_gap'], .25)
                self.assertLess(m['front_gap'], .25)
                self.assertLess(m['underside'], .3)


if __name__ == '__main__':
    unittest.main()
