"""Where traffic lights and stop signs stand, and whom they face. All places here are made up."""
import math
import unittest

from shapely.geometry import Point

from paint import Plan, per_degree

MX, MY = per_degree(0)
BOUNDS = (-150 / MX, -150 / MY, 150 / MX, 150 / MY)
NORTH, EAST, SOUTH, WEST = math.pi / 2, 0, -math.pi / 2, math.pi


def road(name, *line, **tags):
    return {"id": name, "tags": {"highway": "residential", **tags}, "line": [(x / MX, y / MY) for x, y in line], "width_m": tags.pop("width", 12)}


CROSSING = [road("w1", (-100, 0), (0, 0)), road("w2", (0, 0), (100, 0)), road("w3", (0, -100), (0, 0)), road("w4", (0, 0), (0, 100))]


def planned(roads, *points, buildings=(), steps=()):
    data = {"roads": roads, "crossings": [], "steps": [{"id": "w9", "line": [(x / MX, y / MY) for x, y in line], "width_m": 2} for line in steps], "buildings": [[(x / MX, y / MY) for x, y in b] for b in buildings],
            "points": [{"id": f"n{i}", "tags": tags, "at": (x / MX, y / MY)} for i, (x, y, tags) in enumerate(points)]}
    return Plan(data, BOUNDS, 0)


def controls(*args, **kwargs):
    """What stands there: [(kind, east, north, the way its drivers travel)], in metres from the middle. Never in a road or a building."""
    plan, out = planned(*args, **kwargs), []
    for o in plan.objects:
        if o["kind"] not in ("traffic-signal", "stop-sign"): continue
        if plan.road.contains(Point(o["x"], o["y"])) or plan.built.contains(Point(o["x"], o["y"])): raise AssertionError(f"in the way: {o}")
        x, y = o["x"] + BOUNDS[0] * plan.mx, o["y"] + BOUNDS[3] * plan.my
        # A signal's arm reaches left over the road it serves, a stop sign's face looks back at its drivers.
        out.append((o["kind"], x, y, o["heading"] - (math.pi / 2 if o["kind"] == "traffic-signal" else math.pi)))
    return out


SIGNAL = {"highway": "traffic_signals"}
STOP = {"highway": "stop"}


class Sides(unittest.TestCase):
    def test_a_street_is_furnished_alike_on_both_sides_of_the_line_between_two_areas(self):
        # The gaps and the bus stop near one end lie out of the other area's reach.
        street = road("w1", (-900, 0), (900, 0), **{"parking:both": "lane"})
        data = {"roads": [street, road("w2", (-700, -50), (-700, 50)), road("w3", (0, -50), (0, 50))], "crossings": [], "steps": [], "buildings": [],
                "points": [{"id": "n1", "tags": {"highway": "bus_stop"}, "at": (-250 / MX, 7 / MY)}]}
        def near_the_line(west, east):
            plan = Plan(data, (west / MX, -150 / MY, east / MX, 150 / MY), 0)
            things = [(o["kind"], o["x"] + west, o["y"] + 150, o["heading"]) for o in plan.objects]
            return sorted((k, *(round(v, 3) for v in rest)) for k, *rest in things if abs(rest[0]) < 50)
        self.assertGreater(len(near_the_line(0, 300)), 10)
        self.assertEqual(near_the_line(-300, 0), near_the_line(0, 300))


class Meters(unittest.TestCase):
    def test_no_meter_is_made_up_on_a_flight_of_steps(self):
        street = [road("w1", (-100, 0), (100, 0), **{"parking:both": "lane"})]
        def meters(**more):
            plan = planned(street, **more)
            return {(round(o["x"] + BOUNDS[0] * plan.mx, 2), round(o["y"] + BOUNDS[3] * plan.my, 2)) for o in plan.objects if o["kind"] == "parking-meter"}
        every = meters()
        x, y = min(every)
        away = 1 if y > 0 else -1
        self.assertEqual(every - meters(steps=[[(x + .8, y), (x + .8, y + away * 9)]]), {(x, y)})


class Controls(unittest.TestCase):
    def travel(self, found, *ways):
        turn = lambda a: round(math.degrees(a)) % 360
        self.assertEqual(sorted(turn(a) for *_, a in found), sorted(turn(a) for a in ways))

    def right_of(self, thing, x, y):
        """The thing stands to the right of its drivers' way through (x, y), off a 12 m road."""
        _, px, py, a = thing
        self.assertGreater((px - x) * math.sin(a) - (py - y) * math.cos(a), 6)

    def ahead(self, thing):
        _, px, py, a = thing
        return px * math.cos(a) + py * math.sin(a)

    def test_a_signal_on_the_junction_serves_every_street_into_it_from_the_far_right_corner(self):
        found = controls(CROSSING, (0, 0, SIGNAL))
        self.travel(found, NORTH, EAST, SOUTH, WEST)
        for f in found:
            self.right_of(f, 0, 0)
            self.assertGreater(self.ahead(f), 6)

    def test_nobody_is_stopped_on_the_way_out_of_a_one_way_street(self):
        roads = [road("w1", (-100, 0), (0, 0), oneway="yes"), road("w2", (0, 0), (100, 0), oneway="yes"), *CROSSING[2:]]
        self.travel(controls(roads, (0, 0, SIGNAL)), NORTH, EAST, SOUTH)
        against = [dict(r, tags={**r["tags"], "oneway": "-1"}) for r in roads[:2]] + CROSSING[2:]
        self.travel(controls(against, (0, 0, SIGNAL)), NORTH, WEST, SOUTH)

    def test_a_street_drawn_through_the_junction_is_two_ways_in(self):
        roads = [road("w1", (-100, 0), (0, 0), (100, 0)), road("w2", (0, -100), (0, 0), (0, 100))]
        self.travel(controls(roads, (0, 0, SIGNAL)), NORTH, EAST, SOUTH, WEST)

    def test_a_signal_before_the_junction_stands_at_its_stop_line_and_once(self):
        found = controls(CROSSING, (-14, 0, SIGNAL))
        self.travel(found, EAST)
        self.right_of(found[0], -14, 0)
        self.assertAlmostEqual(found[0][1], -14, delta=1)
        self.travel(controls(CROSSING, (-14, 0, SIGNAL), (0, 0, SIGNAL)), NORTH, EAST, SOUTH, WEST)

    def test_the_two_halves_of_a_divided_street_do_not_stop_traffic_between_them(self):
        for width, apart in ((8, 20), (12, 20), (8, 32)):
            e = apart / 2
            roads = [road("w1", (-100, 0), (-e, 0)), road("w2", (-e, 0), (e, 0)), road("w3", (e, 0), (100, 0)),
                     road("w4", (-e, 100), (-e, 0), (-e, -100), oneway="yes", width=width), road("w5", (e, -100), (e, 0), (e, 100), oneway="yes", width=width)]
            with self.subTest(width=width, apart=apart):
                self.travel(controls(roads, (-e, 0, SIGNAL), (e, 0, SIGNAL)), NORTH, EAST, SOUTH, WEST)

    def test_two_junctions_close_together_each_have_all_theirs(self):
        roads = [road("w1", (-100, 0), (0, 0), (30, 0), (100, 0)), road("w2", (0, -100), (0, 0), (0, 100)), road("w3", (30, -100), (30, 0), (30, 100))]
        self.travel(controls(roads, (0, 0, SIGNAL), (30, 0, SIGNAL)), *2 * (NORTH, EAST, SOUTH, WEST))

    def test_two_one_way_streets_the_same_way_are_two_junctions(self):
        roads = [road("w1", (-100, 0), (0, 0), (30, 0), (100, 0)), *(road(f"w{x}", (x, -100), (x, 0), (x, 100), oneway="yes") for x in (0, 30))]
        self.travel(controls(roads, (0, 0, SIGNAL), (30, 0, SIGNAL)), *2 * (NORTH, EAST, WEST))

    def test_two_points_of_one_junction_stop_each_way_once(self):
        roads = [road("w1", (-100, 0), (0, 0), (10, 0), (100, 0)), road("w2", (0, 0), (0, 100)), road("w3", (10, -100), (10, 0))]
        self.travel(controls(roads, (0, 0, SIGNAL), (10, 0, SIGNAL)), NORTH, EAST, SOUTH, WEST)

    def test_a_signal_before_the_first_of_two_junctions_is_not_the_second_ones(self):
        roads = [road("w1", (-100, 0), (0, 0), (24, 0), (100, 0)), road("w2", (0, -100), (0, 0), (0, 100)), road("w3", (24, -100), (24, 0), (24, 100))]
        found = controls(roads, (-14, 0, SIGNAL), (0, 0, SIGNAL), (24, 0, SIGNAL))
        self.travel(found, *2 * (NORTH, EAST, SOUTH, WEST))

    def test_a_pole_stands_by_its_own_street_whatever_crosses_it(self):
        wide = [road("w1", (-100, 0), (0, 0), (100, 0), width=30), road("w2", (0, -100), (0, 0), (0, 100), width=7)]
        skewed = [road("w1", (-100, 0), (0, 0), (100, 0)), road("w2", (-70, -70), (0, 0), (70, 70))]
        half = {"wide": lambda a: 15 if abs(math.cos(a)) > .5 else 3.5, "skewed": lambda a: 6}
        for name, roads in (("wide", wide), ("skewed", skewed)):
            for tags, ahead in ((SIGNAL, 1), ({**STOP, "stop": "all"}, -1)):
                found = controls(roads, (0, 0, tags))
                self.assertEqual(len(found), 4)
                for f in found:
                    with self.subTest(name, tags=tags, travel=round(math.degrees(f[3]))):
                        aside = f[1] * math.sin(f[3]) - f[2] * math.cos(f[3])
                        # The curve of a sharp corner pushes it back a little.
                        self.assertGreater(aside, half[name](f[3]))
                        self.assertLess(aside, half[name](f[3]) + 3.5)
                        self.assertGreater(self.ahead(f) * ahead, 2.5)

    def test_a_pole_makes_room_for_a_street_that_widens(self):
        roads = [road("w1", (-100, 0), (0, 0)), road("w2", (0, 0), (100, 0), width=20), road("w3", (0, -100), (0, 0), (0, 100))]
        self.travel(controls(roads, (0, 0, SIGNAL)), NORTH, EAST, SOUTH, WEST)

    def test_a_stop_on_the_way_out_of_a_yard_is_for_those_leaving(self):
        self.travel(controls([*CROSSING[:2], road("w3", (0, -100), (0, 0), highway="service", width=6)], (0, -10, STOP)), NORTH)

    def test_a_signal_where_a_yard_meets_a_street_stops_every_way(self):
        self.travel(controls([*CROSSING[:2], road("w3", (0, -100), (0, 0), highway="service", width=6)], (0, 0, SIGNAL)), NORTH, EAST, WEST)

    def test_a_yard_is_a_junction_where_no_street_is_near(self):
        roads = [CROSSING[0], CROSSING[1], road("w3", (0, -100), (0, 0), highway="service", width=6)]
        self.travel(controls(roads, (-14, 0, SIGNAL)), EAST)

    def test_which_way_the_street_is_drawn_does_not_matter(self):
        for line in (((0, -100), (0, 0)), ((0, 0), (0, -100))):
            self.travel(controls([*CROSSING[:2], road("w3", *line), CROSSING[3]], (0, -10, STOP)), NORTH)

    def test_the_list_says_what_the_map_gives_and_what_a_rule_adds(self):
        self.assertEqual({o["evidence"] for o in planned(CROSSING, (0, -14, SIGNAL)).objects if o["kind"] == "traffic-signal"}, {"mapped"})
        self.assertEqual({o["evidence"] for o in planned(CROSSING, (0, 0, SIGNAL)).objects if o["kind"] == "traffic-signal"}, {"inferred"})

    def test_a_slip_lane_does_not_take_the_streets_signal(self):
        roads = [road("w0", (-30, 0), (0, -14), oneway="yes", width=5), *CROSSING[1:], road("w1", (-100, 0), (-30, 0), (0, 0))]
        self.travel(controls(roads, (-30, 0, SIGNAL)), EAST)

    def test_a_signal_of_a_path_beside_the_street_is_left_out(self):
        self.assertEqual(controls(CROSSING, (-14, 8, SIGNAL)), [])

    def test_the_map_says_which_way_and_counts_it_along_its_own_line(self):
        for oneway in ({}, {"oneway": "-1"}):
            line = [road("w1", (-100, 0), (100, 0), **oneway)]
            for kind, tag in ((SIGNAL, "traffic_signals:direction"), (STOP, "direction")):
                self.travel(controls(line, (0, 0, {**kind, tag: "backward"})), WEST)
        line = [road("w1", (-100, 0), (100, 0))]
        self.travel(controls(line, (0, 0, {**STOP, "direction": "forward"})), EAST)
        self.travel(controls(line, (0, 0, {**STOP, "direction": "both"})), EAST, WEST)
        self.travel(controls(CROSSING, (0, -14, {**STOP, "direction": "both"})), NORTH, SOUTH)

    def test_a_signal_far_from_any_junction_stops_both_ways(self):
        self.travel(controls([road("w1", (-100, 0), (100, 0))], (0, 0, SIGNAL)), EAST, WEST)

    def test_a_stop_sign_stands_before_the_junction_on_the_right(self):
        found = controls(CROSSING, (0, -10, STOP))
        self.travel(found, NORTH)
        self.right_of(found[0], 0, -10)
        self.assertLess(found[0][2], -6)

    def test_a_stop_on_the_junction_itself_is_one_before_it_on_every_street(self):
        found = controls(CROSSING, (0, 0, {**STOP, "stop": "all"}))
        self.travel(found, NORTH, EAST, SOUTH, WEST)
        for f in found:
            self.right_of(f, 0, 0)
            self.assertLess(self.ahead(f), -6)

    def test_a_stop_mapped_beside_the_street_stays_there(self):
        found = controls(CROSSING, (7.5, -12, STOP))
        self.travel(found, NORTH)
        self.assertAlmostEqual(found[0][1], 7.5, places=1)
        self.assertAlmostEqual(found[0][2], -12, places=1)
        self.assertEqual(controls(CROSSING, (7.5, -12, {**STOP, "direction": "forward"})), [])  # of a path that is not painted

    def test_a_stop_mapped_beside_the_street_but_in_the_way_moves_or_is_left_out(self):
        wide = [road("w1", (-100, 0), (0, 0), (100, 0), width=30), road("w2", (0, -100), (0, 0), (0, 100), width=7)]
        found = controls(wide, (5, -12, STOP))
        self.travel(found, NORTH)
        self.assertLess(found[0][2], -15)
        self.assertEqual(controls(CROSSING, (7.5, -12, STOP), buildings=[[(7, -40), (40, -40), (40, -7), (7, -7), (7, -40)]]), [])

    def test_two_halves_of_a_street_that_merge_at_the_junction_share_a_pole(self):
        roads = [road("w1", (-100, 20), (0, 0), oneway="yes"), road("w2", (-100, -20), (0, 0), oneway="yes"), *CROSSING[1:]]
        found = controls(roads, (0, 0, SIGNAL))
        self.assertEqual(sum(abs(a) < 1 for *_, a in found), 1)
        self.assertEqual(len(found), 4)

    def test_a_stop_sign_fits_between_the_road_and_a_wall_close_by(self):
        wall = [(6.5, -90), (40, -90), (40, 90), (6.5, 90), (6.5, -90)]
        found = controls(CROSSING[2:], (0, 0, {**STOP, "direction": "forward"}), buildings=[wall])
        self.travel(found, NORTH)
        self.right_of(found[0], 0, 0)

    def test_one_with_no_place_is_left_out_and_counted(self):
        block = [(6.1, 6.1), (60, 6.1), (60, 60), (6.1, 60), (6.1, 6.1)]
        self.travel(controls(CROSSING, (0, 0, SIGNAL), buildings=[block]), EAST, SOUTH, WEST)
        self.assertEqual(planned(CROSSING, (0, 0, SIGNAL), buildings=[block]).unplaced, {"traffic-signal": 1, "stop-sign": 0})


if __name__ == "__main__":
    unittest.main()
