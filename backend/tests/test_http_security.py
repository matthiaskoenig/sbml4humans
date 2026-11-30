"""Public HTTP security boundaries independent of the model response schema."""

import logging

import pytest
from fastapi.testclient import TestClient

from sbml4humans.api import api
from sbml4humans.http_policy import source_clients


@pytest.mark.parametrize(
    "path",
    ["/api/content", "/api/validation/content", "/api/ode/content?format=python"],
)
def test_untrusted_dtd_is_refused_at_every_xml_operation(
    client: TestClient, path: str
) -> None:
    """The XML admission gate required by the Expat review applies to every operation."""
    source = b'<!DOCTYPE sbml [<!ENTITY label "example">]><sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="test" name="&label;"/></sbml>'
    response = client.post(path, content=source)
    assert response.status_code == 422
    assert response.json()["errors"]
    assert response.headers["cache-control"] == "no-store"


def test_private_url_error_has_http_status_without_source_secrets(
    client: TestClient, caplog
) -> None:
    """Signed source URLs never enter error metadata or application logs."""
    secret = "signed-source-secret-89421"
    with caplog.at_level(logging.INFO):
        response = client.get(
            "/api/url", params={"url": f"http://127.0.0.1/{secret}?token={secret}"}
        )
    assert response.status_code == 403
    assert response.json()["info"] == {}
    assert secret not in response.text
    assert secret not in "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("sbml4humans")
    )
    assert response.headers["cache-control"] == "no-store"


def test_url_followups_require_the_report_snapshot(client: TestClient) -> None:
    """A second request cannot silently validate or export changed URL content."""
    for path, params in (
        ("/api/validation/url", {"url": "https://example.org/model.xml"}),
        ("/api/ode/url", {"url": "https://example.org/model.xml", "format": "python"}),
    ):
        response = client.get(path, params=params)
        assert response.status_code == 422
        assert response.headers["cache-control"] == "no-store"


def test_openapi_error_shape_matches_the_actual_http_payload(
    client: TestClient,
) -> None:
    """Swagger clients must receive the documented error envelope on a bad request."""
    schema = client.get("/openapi.json").json()
    error = client.get(
        "/api/validation/url", params={"url": "https://example.org/model.xml"}
    )
    assert error.status_code == 422
    reference = schema["paths"]["/api/validation/url"]["get"]["responses"]["422"][
        "content"
    ]["application/json"]["schema"]["$ref"]
    declared = schema["components"]["schemas"][reference.rsplit("/", 1)[1]]
    assert set(declared["properties"]) == set(error.json())


def test_health_is_cheap_and_identifies_the_native_source(client: TestClient) -> None:
    """Deployment readiness does not parse an example or occupy worker admission."""
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert len(response.json()["sourceRevision"]) == 40


def test_client_fairness_ignores_spoofed_forwarding_headers(monkeypatch) -> None:
    """One peer cannot spend another peer's allowance or occupy health admission."""
    source_clients.clear()
    monkeypatch.setattr(source_clients, "burst", 1)
    with TestClient(
        api, client=("198.51.100.2", 1234), raise_server_exceptions=False
    ) as first:
        assert (
            first.get("/api/url", params={"url": "http://127.0.0.1/"}).status_code
            == 403
        )
        refused = first.get(
            "/api/url",
            params={"url": "http://127.0.0.1/"},
            headers={"X-Forwarded-For": "198.51.100.3"},
        )
        assert refused.status_code == 429
        assert refused.headers["retry-after"] == "5"
        assert first.get("/api/health").status_code == 200
    with TestClient(
        api, client=("198.51.100.3", 1234), raise_server_exceptions=False
    ) as second:
        assert (
            second.get("/api/url", params={"url": "http://127.0.0.1/"}).status_code
            == 403
        )
    source_clients.clear()


def test_private_success_is_not_stored_by_http_caches(client: TestClient) -> None:
    """Even an empty explicit validation response must not enter browser/proxy caches."""
    response = client.post("/api/validation/content", content=b"not XML")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["referrer-policy"] == "no-referrer"
