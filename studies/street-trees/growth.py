"""Street specimens in metres. Use the acacia study's space colonisation,
pipe model, street pruning, roots, collars and shoot instancing."""
import csv
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ACACIA = Path(__file__).resolve().parents[1] / 'blackwood-acacia'
sys.path.append(str(ACACIA))
import structure as wood


@dataclass(frozen=True)
class Species:
    variant: str
    habit: str
    small_cm: float
    medium_cm: float
    large_cm: float
    reference_cm: float
    height_m: float
    width_m: float
    sag: float
    leaf: str
    length_cm: float
    width_cm: float
    foliage: str
    bark: str

    def plan(self, rng, seed):
        # The first three seeds bracket the measured trunks. Further seeds
        # walk the continuous size range with independent architecture.
        q = (0., .5, 1.)[seed - 1] if 1 <= seed <= 3 else seed * .61803398875 % 1
        cm = np.interp(q, [0, .5, 1], [self.small_cm, self.medium_cm, self.large_cm])
        size = cm / self.reference_cm
        t = wood.traits(rng, seed)
        habit, dominance = {
            'spire': ('leader', .97), 'leader': ('leader', .72),
            'column': ('leader', .49), 'round': ('oval', .32),
            'fork': ('broad', .26), 'vase': ('broad', .09),
            'gnarled': ('spreading', .12), 'open': ('oval', .38),
            'weeping': ('spreading', .24), 'palm': ('palm', 1.), 'tuft': ('tuft', .5),
        }[self.habit]
        height = 2.7 + (self.height_m - 2.7) * size ** .72 * rng.uniform(.96, 1.04)
        width = self.width_m * size ** .78 * rng.uniform(.91, 1.09)
        base = min(height - 1.15, 2.75 + (height - 4) * rng.uniform(.02, .12))
        if self.variant == 'blue_gum':
            # A long clean bole, opening into several high limbs as it ages.
            base = height * rng.uniform(.37, .45)
            dominance = .75 - .32 * q
            if q == 0:
                habit = 'leader'
        t.update(dbh_m=cm / 100, dbh_in=round(cm / 2.54, 2), q=q,
                 habit=habit, dominance=dominance, young=False, staked=cm < 10,
                 height_m=height, spread_m=width, crown_base_m=base,
                 street_raise_m=min(.35 * (height - base), t['street_raise_m']),
                 lean=min(t['lean'], .025 if cm < 12 else .105),
                 variant=self.variant, form=self.habit, leaf=self.leaf)
        return t

    def shoots(self, rng, sites, dirs, sizes, node, kind):
        # Hanging shoots bend furthest on the flanks. Upright tips in a
        # columnar crown stay near the branch axis.
        pull = self.sag * np.clip(1.1 - dirs[:, 2], .2, 1.5)
        if self.habit in ('spire', 'column'):
            pull -= .38
        dirs = wood.unit(dirs - (2.4 * pull[:, None]) * wood.UP)
        keep = wood.spray_low(sites, dirs, sizes) > wood.floor_under(sites, sizes) + .04
        if self.habit == 'open':
            keep &= rng.random(len(node)) < .64
        if not keep.any():
            raise ValueError(f'{self.variant}: no living shoots above the clearance')
        return sites[keep], dirs[keep], sizes[keep], node[keep]

    def grow(self, seed):
        # Give each species an independent skeleton even at the same seed.
        key = int.from_bytes(self.variant.encode(), 'little')
        sk = wood.grow(key + seed, lambda rng, _: self.plan(rng, seed), self.shoots)
        sk.traits['seed'] = seed
        return sk


def catalogue():
    with Path(__file__).with_name('species.csv').open() as f:
        rows = [Species(**{k: float(v) if Species.__annotations__[k] is float else v
                           for k, v in r.items()}) for r in csv.DictReader(f)]
    result = {r.variant: r for r in rows}
    if len(rows) != len(result):
        raise ValueError('species.csv: repeated variant')
    return result
