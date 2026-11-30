"""Exercise deployment state transitions and local Caddy behavior without a live deployment."""

import gzip
import http.client
import json
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
CADDY = os.environ.get("CADDY_BIN") or shutil.which("caddy")


def compose(*args: str, **env: str) -> subprocess.CompletedProcess:
    """Render the Compose document without connecting to the Docker daemon."""
    return subprocess.run(
        ["docker", "compose", "-f", str(ROOT / "docker-compose-production.yml"), *args],
        cwd=ROOT,
        env={**os.environ, **env},
        text=True,
        capture_output=True,
        check=True,
    )


class DeploymentTest(unittest.TestCase):
    """Ensure candidates are built before replacing the running stack."""

    def setUp(self) -> None:
        """Use real Compose rendering and fake all deployment actions."""
        self.temp = tempfile.TemporaryDirectory(prefix="sbml-deploy-test-")
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.bin = self.folder / "bin"
        self.bin.mkdir()
        docker = self.bin / "docker"
        docker.write_text(
            """#!/usr/bin/env python3
import json, os, pathlib, sys
args = sys.argv[1:]
action = args[5]
path = pathlib.Path(args[4])
if action == 'config':
    config = json.loads(pathlib.Path(os.environ['CONFIG_FIXTURE']).read_text())
    for service in config['services'].values():
        service['image'] = service['image'].split(':')[0] + ':' + os.environ['SBML4HUMANS_IMAGE_TAG']
    print(json.dumps(config))
    sys.exit(0)
tag = json.loads(path.read_text())['services']['web']['image'].split(':')[-1]
with open(os.environ['ACTION_LOG'], 'a') as file:
    print(action, tag, file=file)
if action == 'build' and os.environ.get('FAIL_BUILD') == '1':
    sys.exit(1)
if action == 'up' and os.environ.get('HEALTHY_TAG', tag) != tag:
    sys.exit(1)
""",
            encoding="utf-8",
        )
        docker.chmod(0o700)
        git = self.bin / "git"
        git.write_text(
            '#!/bin/sh\nif [ "$1" = status ]; then [ "${DIRTY_CHECKOUT:-}" != 1 ] || echo \' M tracked.py\'; else echo 48b3680ff45b48595a46572eb844ecbcbdca8458; fi\n',
            encoding="utf-8",
        )
        git.chmod(0o700)
        self.log = self.folder / "commands.log"
        self.fixture = self.folder / "config.json"
        self.fixture.write_text(
            compose("config", "--format", "json").stdout, encoding="utf-8"
        )
        self.state = self.folder / "state"

    def deploy(self, *args: str, **env: str) -> subprocess.CompletedProcess:
        """Invoke production deployment against the mock daemon."""
        return subprocess.run(
            [str(ROOT / "deploy.sh"), *args],
            env={
                **os.environ,
                "PATH": f"{self.bin}:{os.environ['PATH']}",
                "ACTION_LOG": str(self.log),
                "CONFIG_FIXTURE": str(self.fixture),
                "SBML4HUMANS_DEPLOY_STATE_DIR": str(self.state),
                **env,
            },
            text=True,
            capture_output=True,
        )

    def actions(self) -> list[list[str]]:
        """Read recorded action names and deployment image tags."""
        return [
            line.split() for line in self.log.read_text(encoding="utf-8").splitlines()
        ]

    def tag(self, filename: str) -> str:
        """Return the image tag of a persisted release."""
        data = json.loads((self.state / filename).read_text(encoding="utf-8"))
        return data["services"]["web"]["image"].split(":")[-1]

    def test_failed_build_leaves_running_release_untouched(self) -> None:
        """Verify a failed build never reaches Compose up."""
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        initial = self.tag("current.json")
        self.assertEqual([item[0] for item in self.actions()], ["ps", "build", "up"])
        result = self.deploy(FAIL_BUILD="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.tag("current.json"), initial)
        self.assertEqual(self.actions()[-1][0], "build")

    def test_unhealthy_candidate_restores_previous_healthy_release(self) -> None:
        """Verify an unhealthy replacement reuses the saved image tag."""
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        initial = self.tag("current.json")
        result = self.deploy(HEALTHY_TAG=initial)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Restored the last healthy release", result.stderr)
        self.assertEqual(self.tag("current.json"), initial)
        build, candidate, restore = self.actions()[-3:]
        self.assertEqual(build, ["build", candidate[1]])
        self.assertEqual(candidate[0], "up")
        self.assertEqual(restore, ["up", initial])
        self.assertNotEqual(candidate[1], initial)

    def test_manual_rollback_uses_saved_images_without_building(self) -> None:
        """Switch back to the previous release without rebuilding."""
        self.assertEqual(self.deploy().returncode, 0)
        initial = self.tag("current.json")
        self.assertEqual(self.deploy().returncode, 0)
        current = self.tag("current.json")
        self.assertNotEqual(current, initial)
        self.assertEqual(self.tag("previous.json"), initial)
        self.assertEqual(self.deploy("--rollback").returncode, 0)
        self.assertEqual(self.tag("current.json"), initial)
        self.assertEqual(self.tag("previous.json"), current)
        self.assertEqual(self.actions()[-1], ["up", initial])

    def test_prepare_leaves_services_running_and_activate_does_not_build(self) -> None:
        """Prepare an image before cutover and activate it directly."""
        result = self.deploy("--prepare")
        self.assertEqual(result.returncode, 0, result.stderr)
        prepared = self.tag("prepared.json")
        self.assertEqual(self.actions(), [["build", prepared]])
        result = self.deploy("--activate")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse((self.state / "prepared.json").exists())
        self.assertEqual(self.tag("current.json"), prepared)
        self.assertEqual(
            self.actions(), [["build", prepared], ["ps", prepared], ["up", prepared]]
        )

    def test_dirty_checkout_is_refused_before_build(self) -> None:
        """An uncommitted change cannot be mislabeled with the approved Git revision."""
        result = self.deploy("--prepare", DIRTY_CHECKOUT="1")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("clean, committed checkout", result.stderr)
        self.assertFalse(self.log.exists())

    def test_private_binding_requires_a_single_trusted_edge(self) -> None:
        """Refuse wildcard publication or a broad trust range."""
        check = ROOT / "scripts/check-deploy-config.py"
        for binding, peer, accepted in [
            ("127.0.0.1", "", True),
            ("192.168.0.132", "192.168.0.7", True),
            ("192.168.0.132", "", False),
            ("0.0.0.0", "", False),
            ("192.168.0.132", "192.168.0.0/24", False),
        ]:
            with self.subTest(binding=binding, peer=peer):
                config = compose(
                    "config",
                    "--format",
                    "json",
                    SBML4HUMANS_WEB_BIND=binding,
                    SBML4HUMANS_EDGE_PROXY_IP=peer,
                )
                self.fixture.write_text(config.stdout, encoding="utf-8")
                result = subprocess.run(
                    ["python3", str(check), str(self.fixture)], capture_output=True
                )
                self.assertEqual(result.returncode == 0, accepted, result.stderr)

    def test_backend_address_cannot_consume_the_proxy_address(self) -> None:
        """The backend starts first and must never dynamically receive the proxy IP."""
        check = ROOT / "scripts/check-deploy-config.py"
        for address, accepted in [
            ("172.30.144.3", True),
            ("172.30.144.2", False),
            ("172.30.144.1", False),
            ("172.30.145.3", False),
        ]:
            with self.subTest(address=address):
                config = compose(
                    "config", "--format", "json", SBML4HUMANS_API_IP=address
                )
                self.fixture.write_text(config.stdout, encoding="utf-8")
                result = subprocess.run(
                    ["python3", str(check), str(self.fixture)], capture_output=True
                )
                self.assertEqual(result.returncode == 0, accepted, result.stderr)

    def test_persistent_volumes_do_not_carry_application_assets(self) -> None:
        """Keep legacy volume names and bake frontend assets into web."""
        model = json.loads(self.fixture.read_text(encoding="utf-8"))
        self.assertEqual(set(model["services"]), {"web", "backend"})
        self.assertEqual(set(model["volumes"]), {"cache", "uploads"})
        self.assertEqual(model["volumes"]["uploads"]["name"], "sbml4humans_uploads")
        self.assertEqual(model["volumes"]["cache"]["name"], "sbml4humans_cache")
        self.assertNotIn("volumes", model["services"]["web"])


class Upstream(BaseHTTPRequestHandler):
    """Echo transport identity and return an app-owned CSP for an SVG response."""

    def log_message(self, *_args: object) -> None:
        """Keep the probe's requests out of the test output."""

    def do_GET(self) -> None:
        """Return headers relevant to proxy trust."""
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        if self.path.startswith("/api/annotation_structure/"):
            self.send_header("Content-Security-Policy", "sandbox; default-src 'none'")
        body = json.dumps(
            {
                name: self.headers.get(name)
                for name in (
                    "X-Forwarded-For",
                    "X-Forwarded-Proto",
                    "X-Real-IP",
                    "Forwarded",
                )
            }
        ).encode()
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def available_port() -> int:
    """Reserve a loopback port long enough to obtain its number."""
    with socket.socket() as address:
        address.bind(("127.0.0.1", 0))
        return address.getsockname()[1]


@unittest.skipUnless(
    CADDY, "Set CADDY_BIN to a local Caddy 2.11.9 binary for proxy tests"
)
class CaddyTest(unittest.TestCase):
    """Validate checkout configs against a loopback-only synthetic upstream."""

    def setUp(self) -> None:
        """Create ephemeral assets and a disposable API server."""
        temp = tempfile.TemporaryDirectory(prefix="sbml-caddy-test-")
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.assets = self.folder / "site"
        (self.assets / "assets").mkdir(parents=True)
        (self.assets / "index.html").write_text(
            "<html>report</html>" * 250, encoding="utf-8"
        )
        (self.assets / "assets/canary.wasm").write_bytes(b"\0asm" * 512)
        self.upstream = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        thread = threading.Thread(target=self.upstream.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.upstream.server_close)
        self.addCleanup(self.upstream.shutdown)

    def run_caddy(self, filename: str, port: int, **env: str) -> Path:
        """Start the exact configuration on ephemeral loopback ports with ACME disabled by HTTP."""
        log = self.folder / f"{filename}.log"
        output = log.open("wb")
        self.addCleanup(output.close)
        proc = subprocess.Popen(
            [
                CADDY,
                "run",
                "--adapter",
                "caddyfile",
                "--config",
                str(ROOT / "caddy" / filename),
            ],
            env={
                **os.environ,
                "XDG_DATA_HOME": str(self.folder),
                "XDG_CONFIG_HOME": str(self.folder),
                **env,
            },
            stdout=output,
            stderr=output,
        )
        self.addCleanup(proc.wait, 10)
        self.addCleanup(proc.terminate)
        for _ in range(100):
            if proc.poll() is not None:
                self.fail(log.read_text(encoding="utf-8"))
            try:
                with socket.create_connection(("127.0.0.1", port), 0.1):
                    return log
            except OSError:
                time.sleep(0.05)
        raise AssertionError(
            f"{filename} did not start: {log.read_text(encoding='utf-8')}"
        )

    def app(
        self, peer: str = "127.0.0.3", trusted: str = "127.0.0.3"
    ) -> tuple[int, Path]:
        """Start the application proxy, private by construction."""
        port = available_port()
        log = self.run_caddy(
            "app.Caddyfile",
            port,
            SBML4HUMANS_APP_SITE=f"http://127.0.0.1:{port}",
            SBML4HUMANS_API_UPSTREAM=f"127.0.0.1:{self.upstream.server_port}",
            SBML4HUMANS_APP_PEER=peer,
            SBML4HUMANS_TRUSTED_EDGE=trusted,
            SBML4HUMANS_WEB_ROOT=str(self.assets),
        )
        return port, log

    def request(self, port: int, path: str, source: str = "127.0.0.1", **headers: str):
        """Return status, headers and body from a single loopback request."""
        connection = http.client.HTTPConnection(
            "127.0.0.1", port, timeout=5, source_address=(source, 0)
        )
        try:
            connection.request("GET", path, headers=headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_app_rejects_untrusted_sources_and_resolves_verified_client_addresses(
        self,
    ) -> None:
        """Enforce the peer boundary and forward a verified browser IP."""
        port, _log = self.app()
        status, _, _ = self.request(port, "/", "127.0.0.2")
        self.assertEqual(status, 403)
        status, _, body = self.request(
            port,
            "/api/health",
            **{"X-Forwarded-For": "203.0.113.9", "Forwarded": "secret"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["X-Forwarded-For"], "127.0.0.1")
        status, _, body = self.request(
            port,
            "/api/health",
            "127.0.0.3",
            **{
                "X-Forwarded-For": "203.0.113.9, 198.51.100.22",
                "X-Forwarded-Proto": "https",
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["X-Forwarded-For"], "198.51.100.22")
        self.assertEqual(json.loads(body)["X-Forwarded-Proto"], "https")

    def test_edge_serves_spa_assets_and_api_without_logging_sensitive_targets(
        self,
    ) -> None:
        """Exercise both proxy hops and inspect compressed responses and logs."""
        app, app_log = self.app(trusted="127.0.0.1")
        edge = available_port()
        edge_log = self.run_caddy(
            "edge.Caddyfile",
            edge,
            SBML4HUMANS_EDGE_ADMIN="off",
            SBML4HUMANS_EDGE_SITE=f"http://127.0.0.1:{edge}",
            SBML4HUMANS_EDGE_WWW_SITE=f"http://127.0.0.1:{available_port()}",
            SBML4HUMANS_EDGE_UPSTREAM=f"127.0.0.1:{app}",
        )
        status, headers, body = self.request(
            edge,
            "/report?upload=private-query",
            **{"Accept-Encoding": "gzip", "Referer": "private-referrer"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "no-cache")
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertIn(b"<html>report</html>", gzip.decompress(body))
        self.assertIn("'wasm-unsafe-eval'", headers["Content-Security-Policy"])
        self.assertEqual(headers["Referrer-Policy"], "no-referrer")
        status, headers, _ = self.request(edge, "/assets/canary.wasm")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/wasm")
        self.assertIn("immutable", headers["Cache-Control"])
        status, headers, _ = self.request(edge, "/assets/missing.wasm")
        self.assertEqual(status, 404)
        self.assertNotIn("immutable", headers.get("Cache-Control", ""))
        status, headers, body = self.request(
            edge,
            "/api/annotation_structure/private-path",
            **{"X-Forwarded-For": "203.0.113.9", "X-Real-IP": "203.0.113.10"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(
            headers["Content-Security-Policy"], "sandbox; default-src 'none'"
        )
        self.assertEqual(json.loads(body)["X-Forwarded-For"], "127.0.0.1")
        logs = app_log.read_text(encoding="utf-8") + edge_log.read_text(
            encoding="utf-8"
        )
        for secret in ("private-query", "private-referrer", "private-path"):
            self.assertNotIn(secret, logs)

    def test_oversize_body_is_rejected_before_being_read(self) -> None:
        """Reject oversized declared uploads without sending the body."""
        app, _log = self.app()
        with socket.create_connection(("127.0.0.1", app), 5) as connection:
            connection.sendall(
                f"POST /api/upload HTTP/1.1\r\nHost: 127.0.0.1:{app}\r\n".encode()
                + b"Content-Length: 104857601\r\nExpect: 100-continue\r\n\r\n"
            )
            self.assertIn(b" 413 ", connection.recv(8192).split(b"\r\n")[0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
