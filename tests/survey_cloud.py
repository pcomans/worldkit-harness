"""Run with the wall solver environment: python tests/survey_cloud.py."""

import json
import os
import signal
import sys
import tempfile
import unittest
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path
from unittest.mock import patch

import laspy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls"))
from transfer.observe import cloud

DEGREE_M = 6378137 * np.pi / 180
KEYS = ["0-0-0-0", *(f"1-{i}-{j}-0" for i in (1, 0) for j in (0, 1)), *(f"3-{i}-3-0" for i in range(8))]


def survey(here):
    """One made-up cell at the equator, a wall along y = 0, and a file per key."""
    rng = np.random.default_rng(7)
    (here / "field").mkdir()
    (here / "whole/ledger").mkdir(parents=True)
    folder = here / "cloud"
    (folder / "ept-data").mkdir(parents=True)
    nodes, points = [], {}
    for key in KEYS:
        d, i, j, _ = map(int, key.split("-"))
        side = 2048 / 2**d
        x, y = rng.uniform(0, side, (2, 4000)) + [[i * side - 1024], [j * side - 1024]]
        z = rng.uniform(20, 60, 4000)
        data = laspy.create(point_format=6)
        data.header.scales, data.header.offsets = [0.01] * 3, [0] * 3
        data.x, data.y, data.z = x, y, z
        data.return_number = np.ones(4000, "u1")
        data.number_of_returns = np.ones(4000, "u1")
        data.classification = np.where(np.arange(4000) % 3, 1, 2)
        file = folder / "ept-data" / (key + ".laz")
        data.write(file)
        points[key] = np.array([data.x, data.y, data.z]).T
        nodes.append({"key": key, "points": 4000, "bytes": file.stat().st_size})
    line = np.arange(-2000, 2001, 1000.0)
    for name, value in {
        "cloud/nodes.json": {"nodes": nodes},
        "cloud/ept.json": {"bounds": [-1024, -1024, 0, 1024, 1024, 2048]},
        "field/transform.json": {"lo": [-2000, -2000], "sz": [4, 4], "step": 1000, "dev": 0, "pts": [[[u, v] for u in line] for v in line]},
        "whole/ledger/tilexy.json": {"c0_0": [0, 0]},
        "whole/ledger/walls.json": {"w1": {"line": [[-600, 0], [600, 0]]}},
    }.items():
        (here / name).write_text(json.dumps(value))
    return folder, points


def killed(_row):
    os.kill(os.getpid(), signal.SIGKILL)


class SurveyCloud(unittest.TestCase):
    def read(self, workers):
        with tempfile.TemporaryDirectory() as root:
            here = Path(root)
            folder, points = survey(here)
            with patch.dict(os.environ, WK_BUILD_WORKERS=str(workers)), patch("transfer.observe.verify_manifest"):
                cloud(here, folder, {"point_cloud": {}}, DEGREE_M, np.zeros(2))
            with np.load(here / "whole/observations/c0_0/points.npz") as found:
                return dict(found), points

    def test_every_return_in_the_files_order_whatever_the_workers(self):
        one, points = self.read(1)
        three, _ = self.read(3)
        for name in one:
            np.testing.assert_array_equal(one[name], three[name], name)

        # Worked out afresh, in whole centimetres: heights by square metre, and
        # the order of the points in each ten metre square, which is the files'.
        every = np.concatenate([points[key] for key in KEYS]) - [0, 0, 30]
        every = np.rint(every * 100).astype(int)
        every = every[((every[:, :2] >= -75000) & (every[:, :2] < 75000)).all(1)]
        x, y = (every[:, :2] // 100 + 750).T
        highest = np.full((1500, 1500), -1000000)
        lowest = -highest
        np.maximum.at(highest, (y, x), every[:, 2])
        np.minimum.at(lowest, (y, x), every[:, 2])
        np.testing.assert_array_equal(one["maxcm"], highest)
        np.testing.assert_array_equal(one["mincm"], lowest)
        near = one["keep"][y, x]
        order = np.argsort((y // 10 * 150 + x // 10)[near], kind="stable")
        self.assertGreater(near.sum(), 300)
        np.testing.assert_array_equal(one["points"][:, :3], every[near][order])

    def test_a_killed_worker_stops_the_build(self):
        with patch("transfer.observe.first_returns", killed), self.assertRaises(BrokenProcessPool):
            self.read(3)


if __name__ == "__main__":
    unittest.main()
