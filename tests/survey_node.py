"""Run with the wall solver environment: python tests/survey_node.py."""

import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import laspy

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline/walls"))
from transfer.observe import read_node


class SurveyNode(unittest.TestCase):
    def test_replacement_before_decode(self):
        with tempfile.TemporaryDirectory() as folder:
            node = Path(folder) / "original.laz"
            other = Path(folder) / "replacement.laz"
            for path, height in [(node, 31), (other, 37)]:
                cloud = laspy.create()
                cloud.z = [height]
                cloud.write(path)
            original = node.read_bytes()
            self.assertEqual(len(original), other.stat().st_size)
            open_laz = laspy.open

            def swap(source, **kwargs):
                other.replace(node)
                return open_laz(source, **kwargs)

            with patch.object(laspy, "open", swap):
                digest, points = read_node(node, {"bytes": len(original)})
            self.assertEqual(digest, hashlib.sha256(original).hexdigest())
            self.assertEqual(points.z[0], 31)


if __name__ == "__main__":
    unittest.main()
