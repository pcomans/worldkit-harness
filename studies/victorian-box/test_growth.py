"""Structural checks on the skeleton, without Blender."""
import unittest

import numpy as np

from growth import victorian_box, sample_dbh


class Growth(unittest.TestCase):
    def test_repeatable(self):
        a, b = victorian_box(7), victorian_box(7)
        np.testing.assert_array_equal(a['points'], b['points'])
        np.testing.assert_array_equal(a['radius'], b['radius'])
        self.assertEqual(a['stats'], b['stats'])
        self.assertEqual(len(a['rosettes']), len(b['rosettes']))

    def test_connected_and_sound(self):
        for seed in range(1, 13):
            t = victorian_box(seed)
            P, par, r, kind = t['points'], t['parent'], t['radius'], t['kind']
            self.assertEqual((par < 0).sum(), 1, 'one root point')
            self.assertTrue((par < np.arange(len(P))).all(), 'parents come first')
            self.assertTrue(np.isfinite(P).all() and (r > 0).all())
            seg = np.linalg.norm(P[par >= 0] - P[par[par >= 0]], axis=1)
            self.assertTrue((seg > 1e-3).all() and (seg < .2).all(), seed)
            # Pipe model: wood never thickens towards the tips.
            wood = (kind == 0) & (par >= 0)
            self.assertTrue((r[wood] <= r[par[wood]] + 1e-9).all(), seed)
            # Leaves only in the crown, above the sidewalk clearance cut.
            z = np.array([p[2] for p, *_ in t['rosettes']])
            self.assertGreater(z.min(), 1.5, seed)
            self.assertLess(z.max(), t['stats']['height_m'], seed)

    def test_dbh_matches_city(self):
        self.assertEqual(sample_dbh(.5), 9.)
        for seed in range(1, 9):
            t = victorian_box(seed)
            stem = np.flatnonzero(t['branch'] == 0)
            P, r = t['points'], t['radius']
            # At 1.37 m, or just below a fork lower than that.
            at = min(1.37, t['stats']['fork_m'] - .12)
            i = stem[np.argmin(np.abs(P[stem, 2] - at))]
            self.assertAlmostEqual(2*r[i]/.0254, t['stats']['dbh_in'], delta=.3)

    def test_clearance(self):
        # 8 ft over the sidewalk and parking lane, 14 ft over the travel lane
        # (from 2.4 m out from the curb): no leaf whorl within 12 cm of the
        # line, and no wood centre below it outside the tree well's column.
        from growth import CLEAR_LANE, CLEAR_WALK, CURB_Y, LANE_FROM_CURB, WELL_COLUMN
        for seed in range(1, 13):
            t = victorian_box(seed)
            P, kind = t['points'], t['kind']
            def line(q):
                return np.where(q[:, 1] < CURB_Y - LANE_FROM_CURB, CLEAR_LANE, CLEAR_WALK)
            R = np.array([p for p, *_ in t['rosettes']])
            self.assertTrue((R[:, 2] >= line(R) + .12).all(), seed)
            stem = np.flatnonzero(t['branch'] == 0)
            axis = np.array([np.interp(P[:, 2], P[stem, 2], P[stem, k]) for k in (0, 1)]).T
            outside = np.hypot(*(P[:, :2] - axis).T) > WELL_COLUMN + .05
            wood = (kind == 0) | (kind == 3)
            self.assertFalse((wood & outside & (P[:, 2] < line(P))).any(), seed)

    def test_no_bulb_below_a_low_fork(self):
        # Between the flare and the fork the stem stays near its DBH; measured
        # on one stem above a low fork, the trunk below swelled into a bulb.
        for seed in range(1, 13):
            t = victorian_box(seed)
            stem = np.flatnonzero(t['branch'] == 0)
            P, r = t['points'], t['radius']
            low = stem[(P[stem, 2] > .5) & (P[stem, 2] < t['stats']['fork_m'] - .05)]
            self.assertLess((2*r[low]/.0254).max(), 1.35*t['stats']['dbh_in'], seed)

    def test_varied(self):
        stats = [victorian_box(s)['stats'] for s in range(1, 21)]
        self.assertGreaterEqual(len({s['stems'] for s in stats}), 2)
        self.assertGreater(np.ptp([s['height_m'] for s in stats]), 2.)
        self.assertGreater(np.ptp([s['dbh_in'] for s in stats]), 6.)
        self.assertGreaterEqual(len({s['scaffolds'] for s in stats if s['scaffolds']}), 3)


if __name__ == '__main__':
    unittest.main()
