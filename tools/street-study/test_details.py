import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from shapely import box
from shapely.geometry import Point

import details
from paint import Road


class DetailTests(unittest.TestCase):
    def test_stop_follows_both_travel_lanes_beside_parking(self):
        road = Road(dict(id="w1", width_m=10.2, line=[[0, 0], [100, 0]],
                         tags={"highway": "secondary", "oneway": "yes", "lanes": "2",
                               "parking:right": "lane"}), lambda p: p)
        road.covers = []
        points = [dict(id="n1", tags={"highway": "stop"}, at=[95, 0])]
        stamps = details.layout(dict(points=points, crossings=[]), [road], lambda p: p, box(-1,-8,101,8))
        centres = [p.y for k, p, *_ in stamps if k == 4]
        self.assertEqual(len(centres), 2)
        self.assertAlmostEqual(centres[0], 2.6)
        self.assertAlmostEqual(centres[1], -.4)

    def test_cross_tile_cover_retains_centre_and_evidence(self):
        stamps = [(1, Point(0, -10), 0, "n1", "mapped")]
        with tempfile.TemporaryDirectory() as root:
            names = ["18_262143_131071", "18_262144_131071"]
            scale = 64*2**18/180
            details.raster(Path(root), names, stamps, lambda p: (p[0]*scale,p[1]*scale), scale, scale)
            for name, x in zip(names, [255,0]):
                with Image.open(Path(root, name+".detail.png")) as image:
                    self.assertEqual(image.getpixel((x,40)), (1,64,0,64))
                    self.assertEqual(json.loads(image.info["details"])[0][-2:], ["n1","mapped"])


if __name__ == "__main__":
    unittest.main()
