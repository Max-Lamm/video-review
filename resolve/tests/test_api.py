"""Tests für review_api gegen den Fake-Bunny und einen lokalen Review-Server.

Startet beide Server selbst auf eigenen Ports. Ohne php überspringt sich der Test.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))

import review_api as api  # noqa: E402

SERVER = os.path.abspath(os.path.join(HERE, "..", "..", "server"))
FAKE_PORT, APP_PORT = 8391, 8380
FAKE = "http://localhost:%d" % FAKE_PORT
APP = "http://localhost:%d" % APP_PORT


def fake(path):
    urllib.request.urlopen(urllib.request.Request(FAKE + path, data=b"", method="POST")).read()


@unittest.skipIf(shutil.which("php") is None, "php fehlt")
class ApiGegenFake(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="review-resolve-test-")
        cfg = os.path.join(cls.tmp, "config.php")
        with open(cfg, "w") as f:
            f.write("""<?php
$c = require %r;
$c['DATA_DIR'] = %r;
$c['DB_PATH'] = %r;
$c['PUBLIC_BASE_URL'] = %r;
$c['BUNNY_API_BASE'] = %r;
$c['BUNNY_TUS_ENDPOINT'] = %r;
return $c;
""" % (os.path.join(SERVER, "tests", "config.test.php"), cls.tmp, os.path.join(cls.tmp, "review.sqlite"),
       APP, FAKE, FAKE + "/tusupload"))
        env = dict(os.environ, REVIEW_CONFIG=cfg, FAKE_BUNNY_DB=os.path.join(cls.tmp, "fake.json"))
        cls.procs = [
            subprocess.Popen(["php", "-S", "localhost:%d" % FAKE_PORT, os.path.join(SERVER, "tests", "fake_bunny.php")],
                             env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
            subprocess.Popen(["php", "-S", "localhost:%d" % APP_PORT, "-t", SERVER, os.path.join(SERVER, "index.php")],
                             env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
        ]
        for _ in range(50):
            try:
                urllib.request.urlopen(APP + "/admin", timeout=1).read()
                urllib.request.urlopen(urllib.request.Request(FAKE + "/_fake/reset", data=b"", method="POST"), timeout=1).read()
                break
            except Exception:
                time.sleep(0.1)
        cls.token = subprocess.run(["php", os.path.join(SERVER, "token.php"), "create", "test"],
                                   env=env, capture_output=True, text=True, check=True).stdout
        cls.client = api.Client(APP, cls.token)
        cls.file = os.path.join(cls.tmp, "Timeline 1.mov")
        with open(cls.file, "wb") as f:
            f.write(os.urandom(3 * 1024 * 1024 + 123))

    @classmethod
    def tearDownClass(cls):
        for p in cls.procs:
            p.terminate()
            p.wait()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def new_video(self, title):
        return self.client.create_video(title, "Timeline 1.mov", None, 25, "00:59:50:00")

    def offset(self, url, sig):
        return api.tus_offset(url, sig)

    def test_falsches_token(self):
        with self.assertRaises(api.ApiError) as ctx:
            api.Client(APP, "rvw_" + "0" * 64).library()
        self.assertEqual(ctx.exception.status, 401)
        self.assertNotIn("rvw_", str(ctx.exception))

    def test_token_nicht_in_repr(self):
        self.assertNotIn(self.token, repr(self.client))

    def test_nicht_erreichbar(self):
        with self.assertRaises(api.ApiError) as ctx:
            api.Client("http://localhost:1", self.token, timeout=2).library()
        self.assertIsNone(ctx.exception.status)

    def test_projekt_video_version(self):
        p = self.client.create_project("Test Resolve", "off", "")
        v = self.client.create_video("Spot 20s", "Spot.mov", p["id"], 23.976, "01:00:00:00")
        self.assertIn("/p/", v["url"])
        r = self.client.create_version(v["id"], "Spot.mov", 23.976, "01:00:00:23")
        self.assertEqual(r["number"], 2)
        info = self.client.video(v["id"])
        self.assertEqual([x["start_tc"] for x in info["versions"]], ["01:00:00:23", "01:00:00:00"])
        c = self.client.version_comments(r["version_id"])
        self.assertEqual((c["version"]["fps"], c["comments"]), (23.976, []))

    def test_erledigt_status(self):
        v = self.new_video("Erledigt")
        url = "%s/api/review/%s/comments" % (APP, v["slug"])
        body = json.dumps({"author": "Anna", "email": "anna@example.com", "body": "heller", "t": 1.0}).encode()
        req = urllib.request.Request(url, data=body, method="POST", headers={"Content-Type": "application/json"})
        cid = json.loads(urllib.request.urlopen(req).read())["id"]
        self.assertEqual(self.client.set_comments_done(v["version_id"], {cid: True, 999999: True}), [999999])
        self.assertTrue(self.client.version_comments(v["version_id"])["comments"][0]["done"])
        self.client.set_comments_done(v["version_id"], {cid: False})
        self.assertFalse(self.client.version_comments(v["version_id"])["comments"][0]["done"])
        with self.assertRaises(api.ApiError) as ctx:
            self.client.set_comments_done(999999, {cid: True})
        self.assertEqual(ctx.exception.status, 404)

    def test_upload_komplett(self):
        v = self.new_video("Upload komplett")
        seen = []
        url = api.tus_upload(self.file, v["upload"], on_url=seen.append, chunk_size=1024 * 1024, sleep=lambda s: None)
        self.assertEqual(seen, [url])
        self.assertEqual(self.offset(url, v["upload"]), os.path.getsize(self.file))
        self.client.mark_uploaded(v["version_id"])
        self.assertEqual(self.client.video(v["id"])["versions"][0]["video_status"], "encoding")

    def test_upload_ein_fehler_setzt_fort(self):
        v = self.new_video("Ein Fehler")
        fake("/_fake/tus-fail-next")
        url = api.tus_upload(self.file, v["upload"], chunk_size=1024 * 1024, sleep=lambda s: None)
        self.assertEqual(self.offset(url, v["upload"]), os.path.getsize(self.file))

    def test_upload_drei_fehler_abbruch(self):
        v = self.new_video("Drei Fehler")
        urls = []
        with self.assertRaises(api.ApiError) as ctx:
            api.tus_upload(self.file, v["upload"], on_url=urls.append, chunk_size=1024 * 1024,
                           progress=lambda a, b: fake("/_fake/tus-fail-next"), sleep=lambda s: None)
        self.assertIn("3 Fehlversuchen", str(ctx.exception))
        # Datei bleibt, Version steht auf uploading (Review Focus 5).
        self.assertTrue(os.path.exists(self.file))
        self.assertEqual(self.client.video(v["id"])["versions"][0]["video_status"], "uploading")
        # Fortsetzen mit neuer Signatur und alter Adresse.
        sig = self.client.upload_signature(v["version_id"])
        api.tus_upload(self.file, sig, upload_url=urls[0], chunk_size=1024 * 1024, sleep=lambda s: None)
        self.assertEqual(self.offset(urls[0], sig), os.path.getsize(self.file))

    def test_abbrechen_und_fortsetzen(self):
        v = self.new_video("Abbrechen")
        urls, calls = [], []

        def cancel():
            calls.append(1)
            return len(calls) > 2

        with self.assertRaises(api.UploadCancelled):
            api.tus_upload(self.file, v["upload"], on_url=urls.append, should_cancel=cancel,
                           chunk_size=1024 * 1024, sleep=lambda s: None)
        self.assertEqual(self.offset(urls[0], v["upload"]), 2 * 1024 * 1024)
        api.tus_upload(self.file, v["upload"], upload_url=urls[0], chunk_size=1024 * 1024, sleep=lambda s: None)
        self.assertEqual(self.offset(urls[0], v["upload"]), os.path.getsize(self.file))


class Schluesselbund(unittest.TestCase):
    def test_fehlender_eintrag(self):
        with self.assertRaises(api.ApiError) as ctx:
            api.keychain_token(service="review-test-gibt-es-nicht.invalid")
        self.assertIn("security add-generic-password", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
