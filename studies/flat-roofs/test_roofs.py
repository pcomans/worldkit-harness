import unittest

from roofs import layout, qualify


class RoofTest(unittest.TestCase):
    def setUp(self):
        self.fragment = {
            "key": "w1",
            "x": 3,
            "y": 4,
            "ground": 0,
            "upper": None,
            "slope": 0,
            "tri": [[8, 0, 0, 12, 0, 0, 12], [8, 12, 0, 12, 12, 0, 12]],
            "caps": [],
        }

    def test_adjacent_obstruction(self):
        obstruction = dict(self.fragment, x=4, tri=[], upper=10)
        for order in ([obstruction, self.fragment], [self.fragment, obstruction]):
            self.assertEqual(qualify(order, "yes"), "higher structure")

    def test_repeat_and_exclusions(self):
        site = qualify([self.fragment], "yes")
        self.assertTrue(layout(site)["placements"])
        self.assertEqual(layout(site), layout(site))
        self.assertEqual(
            qualify([dict(self.fragment, slope=3)], "yes"), "sloping geometry"
        )
        self.fragment["tri"].append([8, 20, 20, 30, 20, 20, 30])
        self.assertEqual(qualify([self.fragment], "yes"), "disconnected")

    def test_wrong_material_requires_building_and_rejects_steep_faces(self):
        caps = [[8, 8, [[0, 0], [0, 12], [12, 0]], 72]]
        d = dict(self.fragment, tri=[], caps=caps)
        self.assertEqual(qualify([d], None), "unidentified cap")
        self.assertTrue(qualify([d], "office")["cap"])
        caps.append([10, 8, [[0, 12], [12, 12], [12, 0]], 72])
        self.assertEqual(qualify([d], "office"), "uncertain cap")
