import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import review_state  # noqa: E402


class StateTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.s = review_state.State(os.path.join(self.dir, "sub"))

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_standard(self):
        self.assertEqual(self.s.config(), {"base_url": "https://review.maxlamm.de", "last_preset": None})
        self.assertIsNone(self.s.timeline_video("t1"))
        self.assertIsNone(self.s.project_for("p1"))
        self.assertIsNone(self.s.pending("t1"))

    def test_preset(self):
        self.s.set_last_preset("Review H264")
        self.assertEqual(self.s.config()["last_preset"], "Review H264")

    def test_eigene_base_url_bleibt(self):
        os.makedirs(self.s.dir)
        with open(self.s.config_path, "w") as f:
            f.write('{"base_url": "http://localhost:8080"}')
        self.s.set_last_preset("X")
        self.assertEqual(self.s.config()["base_url"], "http://localhost:8080")

    def test_timeline(self):
        self.s.set_timeline_video("t1", 5, "Spot")
        self.assertEqual(self.s.timeline_video("t1"), {"video_id": 5, "title": "Spot"})
        self.s.forget_timeline("t1")
        self.assertIsNone(self.s.timeline_video("t1"))

    def test_projekt(self):
        self.s.set_project_for("rp", 9)
        self.assertEqual(self.s.project_for("rp"), 9)
        self.s.set_project_for("rp", None)
        self.assertIsNone(self.s.project_for("rp"))

    def test_pending(self):
        self.s.set_pending("t1", version_id=3, path="/tmp/x.mov")
        self.s.set_pending("t1", upload_url="http://x/1")
        self.assertEqual(self.s.pending("t1"), {"version_id": 3, "path": "/tmp/x.mov", "upload_url": "http://x/1"})
        self.s.clear_pending("t1")
        self.assertIsNone(self.s.pending("t1"))

    def test_kaputte_datei(self):
        os.makedirs(self.s.dir)
        with open(self.s.links_path, "w") as f:
            f.write("{kaputt")
        self.assertIsNone(self.s.timeline_video("t1"))
        self.s.set_timeline_video("t1", 1, "A")
        self.assertEqual(self.s.timeline_video("t1")["video_id"], 1)

    def test_keine_temp_reste(self):
        self.s.set_timeline_video("t1", 1, "A")
        self.assertEqual(sorted(os.listdir(self.s.dir)), ["links.json"])


if __name__ == "__main__":
    unittest.main()
