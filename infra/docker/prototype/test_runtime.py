"""Launcher checks; nginx integration checks run inside the built image."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("launch", HERE / "launch.py")
launch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launch)


class ReadinessTests(unittest.TestCase):
    def test_exited_worker_is_unhealthy(self):
        children = [MagicMock() for _ in range(4)]
        for child in children:
            child.poll.return_value = None
        children[1].poll.return_value = 1
        with patch.object(launch, "CHILDREN", children), patch.object(launch, "urlopen") as request:
            self.assertFalse(launch.ready())
            request.assert_not_called()

    def test_dependency_failure_is_unhealthy(self):
        children = [MagicMock() for _ in range(4)]
        for child in children:
            child.poll.return_value = None
        with patch.object(launch, "CHILDREN", children), patch.object(
            launch, "urlopen", side_effect=URLError("unavailable")
        ):
            self.assertFalse(launch.ready())

    def test_initialization_stops_after_failure(self):
        child = MagicMock(returncode=1)
        child.poll.return_value = 1
        with patch.object(launch, "CHILDREN", [child]), patch.object(
            launch, "start", return_value=child
        ) as start:
            with self.assertRaises(RuntimeError):
                launch.initialize()
            self.assertEqual(start.call_count, 1)


STUB = '''#!/usr/local/bin/python
import os, sys, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
name = Path(sys.argv[0]).name
root = Path(os.environ["STUB_ROOT"])
(root / (name + ".pid")).write_text(str(os.getpid()))
if name == "worker":
    while True: time.sleep(1)
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = (name + ":" + self.path).encode()
        self.send_response(503 if self.path == "/readyz" and (root / (name + ".unready")).exists() else 200)
        self.end_headers()
        self.wfile.write(body)
    do_POST = do_GET
    do_OPTIONS = do_GET
    def log_message(self, *args): pass
HTTPServer(("127.0.0.1", 8080 if name == "ingestion" else 8000), Handler).serve_forever()
'''


@unittest.skipUnless(shutil.which("nginx"), "nginx integration runs in the Docker image")
class ContainerRoutingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        (root / "prototype").mkdir()
        shutil.copy(HERE / "nginx.conf.template", root / "prototype")
        for name in ("ingestion", "worker", "backend"):
            (root / "services" / name).mkdir(parents=True)
        binary = root / "bin"
        binary.mkdir()
        for name in ("ingestion", "worker", "uvicorn"):
            target = binary / name
            target.write_text(STUB)
            target.chmod(0o755)
        env = dict(os.environ, PATH=f"{binary}:{os.environ['PATH']}", STUB_ROOT=str(root),
                   PORT="18081", PROTOTYPE_AUTO_INIT="false")
        code = (f"import sys; sys.path.insert(0, {str(HERE)!r}); import launch; "
                f"from pathlib import Path; launch.ROOT=Path({str(root)!r}); "
                "sys.exit(launch.main())")
        self.process = subprocess.Popen([sys.executable, "-c", code], env=env)
        self.addCleanup(self.stop)
        self.root = root
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                self.fail("launcher exited during startup")
            try:
                if self.request("/readyz")[0] == 200:
                    return
            except OSError:
                pass
            time.sleep(0.1)
        self.fail("launcher did not become ready")

    def stop(self):
        if self.process.poll() is None:
            self.process.terminate()
            self.process.wait(timeout=25)

    def request(self, path, method="GET"):
        try:
            response = urlopen(Request(f"http://127.0.0.1:18081{path}", method=method), timeout=20)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.read().decode()

    def assert_children_gone(self):
        for name in ("ingestion", "worker", "uvicorn"):
            pid = int((self.root / (name + ".pid")).read_text())
            with self.assertRaises(ProcessLookupError):
                os.kill(pid, 0)

    def test_routing_readiness_and_graceful_shutdown(self):
        for path, method in (("/v1/batch", "POST"), ("/v1/batch", "OPTIONS"),
                             ("/v1/server/batch", "POST")):
            self.assertEqual(self.request(path, method), (200, f"ingestion:{path}"))
        for path in ("/v1/projects", "/v1/me", "/v1/batch/other"):
            self.assertEqual(self.request(path), (200, f"uvicorn:{path}"))
        self.assertEqual(json.loads(self.request("/healthz")[1]), {"status": "ready"})
        (self.root / "uvicorn.unready").touch()
        self.assertEqual(self.request("/readyz")[0], 503)
        self.stop()
        self.assertEqual(self.process.returncode, 0)
        self.assert_children_gone()

    def test_worker_failure_terminates_the_stack(self):
        pid = int((self.root / "worker.pid").read_text())
        os.kill(pid, signal.SIGTERM)
        self.assertEqual(self.process.wait(timeout=25), 1)
        self.assert_children_gone()


if __name__ == "__main__":
    unittest.main()
