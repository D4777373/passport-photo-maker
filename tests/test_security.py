import threading
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import app, gate
from security import AdmissionGate, Policy, MAX_BODY_BYTES
from test_app import photo_bytes, fake_segment


class TestAdmission(unittest.TestCase):
    def test_rolling_quota_rest_and_concurrency(self):
        now = [1000.]
        limiter = AdmissionGate(Policy(limit=2, window=60, rest=10), clock=lambda: now[0])
        self.assertTrue(limiter.admit("a")[0])
        self.assertEqual(limiter.admit("b")[1]["reason"], "busy")
        limiter.release(True)
        self.assertEqual(limiter.admit("b")[1]["reason"], "cooldown")
        now[0] += 10
        self.assertTrue(limiter.admit("a")[0])
        limiter.release(True)
        self.assertEqual(limiter.snapshot("a")["remaining"], 0)
        self.assertEqual(limiter.admit("a")[1]["reason"], "quota")
        now[0] += 10
        self.assertTrue(limiter.admit("b")[0])
        limiter.release(False)
        now[0] += 40
        self.assertTrue(limiter.admit("a")[0])

    def test_bounded_client_tracking(self):
        now = [0.]
        limiter = AdmissionGate(Policy(limit=2, window=10, rest=0, max_clients=2), clock=lambda: now[0])
        for key in ("a", "b"):
            self.assertTrue(limiter.admit(key)[0])
            limiter.release(False)
        self.assertEqual(limiter.admit("c")[1]["reason"], "capacity")
        now[0] += 10
        self.assertTrue(limiter.admit("c")[0])


class TestSecurityAPI(unittest.TestCase):
    def setUp(self):
        self.original_policy = gate.policy
        with gate.lock:
            gate.hits.clear()
            gate.busy = False
            gate.rest_until = 0
            gate.policy = Policy(limit=2, window=60, rest=0)
        self.client = TestClient(app, base_url="http://localhost")
        self.form = dict(x=0, y=0, crop_width=700, crop_height=900, width_mm=35, height_mm=45, dpi=300)
        self.headers = {"X-Photo-Request":"1"}
    def tearDown(self):
        with gate.lock:
            gate.hits.clear()
            gate.busy = False
            gate.rest_until = 0
            gate.policy = self.original_policy

    def send(self, headers=None):
        return self.client.post("/api/process", headers=self.headers if headers is None else headers,
            data=self.form, files={"photo":("photo.png", photo_bytes(), "image/png")})

    def test_headers_and_hidden_docs(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        self.assertEqual(r.headers["x-frame-options"], "DENY")
        self.assertEqual(r.headers["cache-control"], "no-store")
        self.assertIn("frame-ancestors 'none'", r.headers["content-security-policy"])
        self.assertEqual(self.client.get("/docs").status_code, 404)
        self.assertEqual(self.client.get("/openapi.json").status_code, 404)
        self.assertEqual(self.client.get("/", headers={"Host":"untrusted.example"}).status_code, 400)

    def test_missing_custom_header_and_cross_origin(self):
        self.assertEqual(self.send({}).status_code, 403)
        self.assertEqual(self.send({**self.headers,"Origin":"https://other.example"}).status_code, 403)
        self.assertEqual(self.send({**self.headers,"Sec-Fetch-Site":"cross-site"}).status_code, 403)
        self.assertEqual(self.client.get("/api/limits").json()["remaining"], 2)

    def test_declared_size_and_bad_content_type(self):
        r = self.client.post("/api/process", headers={**self.headers,
            "Content-Type":"multipart/form-data; boundary=x", "Content-Length":str(MAX_BODY_BYTES+1)}, content=b"")
        self.assertEqual(r.status_code, 413)
        self.assertEqual(self.client.post("/api/process", headers=self.headers, json={"photo":"x"}).status_code, 415)

    @patch("app.segment", side_effect=fake_segment)
    def test_server_enforced_quota(self, segment):
        self.assertEqual(self.send().status_code, 200)
        self.assertEqual(self.send().status_code, 200)
        r = self.send({**self.headers,"X-Forwarded-For":"8.8.8.8"})
        self.assertEqual(r.status_code, 429)
        self.assertGreater(int(r.headers["retry-after"]), 0)
        self.assertEqual(r.json()["limits"]["remaining"], 0)
        self.assertEqual(segment.call_count, 2)

    def test_busy_and_release(self):
        started, finish = threading.Event(), threading.Event()
        output = []
        def slow(image):
            started.set()
            if not finish.wait(5):
                raise RuntimeError("test timeout")
            return fake_segment(image)
        with patch("app.segment", side_effect=slow):
            thread = threading.Thread(target=lambda: output.append(self.send().status_code))
            thread.start()
            try:
                self.assertTrue(started.wait(5))
                r = self.send()
                self.assertEqual(r.status_code, 503)
                self.assertEqual(r.json()["limits"]["reason"], "busy")
                self.assertEqual(self.client.get("/api/limits").json()["remaining"], 1)
            finally:
                finish.set()
                thread.join(5)
            self.assertEqual(output, [200])
            self.assertTrue(self.client.get("/api/limits").json()["available"])

    @patch("app.segment", side_effect=fake_segment)
    def test_real_api_cooldown(self, segment):
        gate.policy = Policy(limit=2, window=60, rest=10)
        self.assertEqual(self.send().status_code, 200)
        r = self.send()
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["limits"]["reason"], "cooldown")
        self.assertEqual(segment.call_count, 1)

    def test_streaming_size_cap(self):
        # Deliberately omit a declared length; the receiver must still bound bytes.
        boundary = "x"
        body = (b"--x\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"a.png\"\r\n"
                b"Content-Type: image/png\r\n\r\n" + b"x" * 2000 + b"\r\n--x--\r\n")
        with patch("security.MAX_BODY_BYTES", 1024):
            r = self.client.post("/api/process", headers={**self.headers,
                "Content-Type":f"multipart/form-data; boundary={boundary}"}, content=iter([body[:500], body[500:]]))
        self.assertEqual(r.status_code, 413, r.text)
        self.assertFalse(gate.busy)


if __name__ == "__main__":
    unittest.main()
