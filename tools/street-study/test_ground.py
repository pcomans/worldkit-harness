import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

import ground


class Relief(unittest.TestCase):
    def test_a_relief_made_leaning_is_packed_level_with_its_bumps_kept(self):
        side = 64
        wave = 40 * np.sin(np.arange(side) * np.pi / 8)
        bumps = np.dstack([np.tile(wave, (side, 1)), np.tile(wave[:, None], (1, side))])
        leaning = bumps + (107, 101)
        with tempfile.TemporaryDirectory() as folder:
            originals = Path(folder)
            grey = np.full((side, side), 128, np.uint8)
            normal = np.dstack([leaning.round().astype(np.uint8), np.full((side, side), 240, np.uint8)])
            for name, words in ground.GROUNDS.items():
                if words is not None:
                    for m, picture in zip(ground.MAPS, (np.dstack([grey] * 3), normal, grey, grey)):
                        Image.fromarray(picture).save(originals / f"{name}.{m}.png")
            ground.pack(originals, originals)
            made = sorted(originals.glob("ground_*_relief.webp"))
            self.assertEqual(len(made), sum(words is not None for words in ground.GROUNDS.values()))
            for file in made:
                slope = np.asarray(Image.open(file)).astype(float)[..., :2] - 127.5
                self.assertLess(np.abs(slope.mean((0, 1))).max(), 2)
                self.assertLess(np.abs(slope - bumps).mean(), 6)


if __name__ == "__main__":
    unittest.main()
