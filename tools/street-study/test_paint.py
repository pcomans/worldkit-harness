import unittest

from paint import Road


class Parking(unittest.TestCase):
    def test_reversing_traffic_keeps_parking_on_the_mapped_side(self):
        for direction in ("yes", "-1"):
            with self.subTest(oneway=direction):
                tags = {"highway": "residential", "oneway": direction, "parking:both": "lane",
                        "parking:both:orientation": "parallel", "parking:right:orientation": "perpendicular"}
                road = Road({"id": "w1", "tags": tags, "line": [(0, 0), (60, 0)], "width_m": 12.2}, lambda p: p)
                offsets = {road.ol: road.at(1 + road.pl / 2).centroid.y,
                           road.or_: road.at(road.width - 1 - road.pr / 2).centroid.y}
                self.assertAlmostEqual(offsets["perpendicular"], -2.6)
                self.assertAlmostEqual(offsets["parallel"], 4.0)


if __name__ == "__main__":
    unittest.main()
