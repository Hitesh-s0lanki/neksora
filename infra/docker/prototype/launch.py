"""Single-instance prototype launcher. Any child exit fails the entire container."""

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen

ROOT = Path("/app")
CHILDREN = []
STOP = threading.Event()


def start(command, directory):
    child = subprocess.Popen(command, cwd=directory, start_new_session=True)
    CHILDREN.append(child)
    return child


def initialize():
    for binary, service, action in (
        ("ingestion-admin", "ingestion", "migrate"),
        ("worker-admin", "worker", "migrate"),
        ("ingestion-admin", "ingestion", "broker-init"),
        ("worker-admin", "worker", "broker-init"),
    ):
        print(f"prototype: {binary} --action {action}", flush=True)
        child = start([binary, "--action", action], ROOT / "services" / service)
        while child.poll() is None:
            if STOP.wait(0.2):
                raise RuntimeError("initialization interrupted")
        CHILDREN.remove(child)
        if child.returncode:
            raise RuntimeError(f"{binary} {action} failed")


def ready():
    if len(CHILDREN) != 4 or any(child.poll() is not None for child in CHILDREN):
        return False
    for port in (8000, 8080):
        try:
            with urlopen(f"http://127.0.0.1:{port}/readyz", timeout=8) as response:
                if response.status != 200:
                    return False
        except Exception:
            return False
    return True


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in ("/healthz", "/readyz"):
            self.send_error(404)
            return
        # Both endpoints include dependencies and worker process liveness.
        healthy = ready() and not STOP.is_set()
        body = json.dumps({"status": "ready" if healthy else "unavailable"}).encode()
        self.send_response(200 if healthy else 503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


def shutdown():
    # Each child owns a process group, including any subprocesses it spawns.
    for child in reversed(CHILDREN):
        if child.poll() is None:
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
    deadline = time.monotonic() + 20
    for child in reversed(CHILDREN):
        try:
            child.wait(timeout=max(0, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait()


def main():
    if sys.argv[1:] == ["--healthcheck"]:
        try:
            port = int(os.environ.get("PORT", "10000"))
            with urlopen(f"http://127.0.0.1:{port}/readyz", timeout=18) as response:
                return 0 if response.status == 200 else 1
        except Exception:
            return 1
    signal.signal(signal.SIGTERM, lambda *_args: STOP.set())
    signal.signal(signal.SIGINT, lambda *_args: STOP.set())
    try:
        if sys.argv[1:] == ["--initialize-only"]:
            initialize()
            return 0
        if sys.argv[1:]:
            raise ValueError("supported options: --initialize-only, --healthcheck")
        port = int(os.environ.get("PORT", "10000"))
        if not 1024 <= port <= 65535 or port in (8000, 8080, 8090):
            raise ValueError("PORT must be an unprivileged port other than 8000, 8080, 8090")
        # Always keep ingestion private behind the proxy, even with a copied local env.
        os.environ["INGESTION_ADDR"] = "127.0.0.1:8080"
        if os.environ.get("PROTOTYPE_AUTO_INIT", "true").lower() == "true":
            initialize()
        if STOP.is_set():
            return 0
        template = (ROOT / "prototype/nginx.conf.template").read_text()
        config = Path("/tmp/neksora-nginx.conf")
        config.write_text(template.replace("__PORT__", str(port)))
        start(["ingestion"], ROOT / "services/ingestion")
        start(["worker"], ROOT / "services/worker")
        start(["uvicorn", "neksora_backend.main:app", "--host", "127.0.0.1", "--port", "8000"],
              ROOT / "services/backend")
        start(["nginx", "-c", str(config), "-g", "daemon off;"], ROOT)
        server = ThreadingHTTPServer(("127.0.0.1", 8090), HealthHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        while not STOP.wait(0.2):
            if any(child.poll() is not None for child in CHILDREN):
                raise RuntimeError("a service exited; stopping container")
        return 0
    except Exception as error:
        print(f"prototype: {error}", file=sys.stderr, flush=True)
        return 1
    finally:
        shutdown()


if __name__ == "__main__":
    sys.exit(main())
