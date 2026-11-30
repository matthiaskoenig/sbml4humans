"""Tests of the http api."""

import asyncio
import contextlib
import gzip
import json
import os
import threading
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from httpx2 import Response
from starlette.responses import StreamingResponse

from sbml4humans import __version__, annotations, api, isolation, limits, report
from sbml4humans.annotations import AnnotationResource, OntologyTerm
from sbml4humans.examples import load_examples, report_for_example
from sbml4humans.http_policy import source_clients
from sbml4humans.model import ReportResponse
from sbml4humans.resources import EXAMPLES_DIR, OMEX_ICGMODEL, REPRESSILATOR_SBML
from sbml4humans.sourcecache import SOURCE_HEADER
from sbml4humans.uploads import UploadStore, upload_store


def _strict_json(content: bytes) -> Any:
    """The JSON of a response body, refusing the tokens JSON does not define.

    Python writes an infinite float as the bare token `Infinity`, which
    `json.loads` accepts and `JSON.parse` of a browser does not.
    """

    def refuse(token: str) -> None:
        raise ValueError(f"the body carries the token {token}, which is no JSON")

    return json.loads(content, parse_constant=refuse)


def _check_error(response: Response, status: int) -> dict[str, Any]:
    """Check the public error status, redacted payload and cache policy."""
    assert response.status_code == status
    data = response.json()
    assert set(data) == {"errors", "warnings", "info"}
    assert len(data["errors"]) == 1
    assert "Traceback" not in data["errors"][0]
    assert data["warnings"] == []
    assert data["info"] == {}
    assert response.headers["cache-control"] == "no-store"
    return data


def _check_validation(data: dict[str, Any], entries: int = 1) -> None:
    """Check validation data returned by the api."""
    assert "errors" not in data
    assert set(data) == {"entries", "skipped"}
    assert data["skipped"] is None
    assert len(data["entries"]) == entries
    for entry in data["entries"].values():
        assert set(entry) == {"issues", "skipped"}
        for issue in entry["issues"]:
            assert set(issue) == {
                "rule",
                "severity",
                "category",
                "shortMessage",
                "message",
                "line",
                "column",
                "pk",
            }


def _rules(data: dict[str, Any], location: str = "./model.xml") -> set[int]:
    """The rules of the issues of an entry of validation data."""
    return {issue["rule"] for issue in data["entries"][location]["issues"]}


def _check_report(data: dict[str, Any]) -> None:
    """Check report data returned by the api."""
    assert "errors" not in data
    assert set(data) == {"uid", "manifest", "reports", "conversions"}
    assert set(data["manifest"]) == {"entries"}
    for entry in data["manifest"]["entries"]:
        assert set(entry) == {"location", "format", "master"}
    for entry in data["reports"].values():
        assert set(entry) == {"report", "debug"}
        assert set(entry["report"]) == {
            "document",
            "models",
            "externalModelDefinitions",
            "linkGraph",
            "odeSystem",
            "odeError",
        }


def test_openapi(client: TestClient) -> None:
    """The api describes itself."""
    response = client.get("/openapi.json")
    assert response.status_code == 200
    schema = response.json()
    info = schema["info"]
    assert info["title"] == "sbml4humans"
    assert info["version"] == __version__
    for path, method in [
        ("/api/examples/{example_id}", "get"),
        ("/api/file", "post"),
        ("/api/url", "get"),
        ("/api/content", "post"),
        ("/api/upload/{upload_id}", "get"),
    ]:
        content = schema["paths"][path][method]["responses"]["200"]["content"]
        assert content["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ReportResponse"
        }
    for path, method in [
        ("/api/validation/examples/{example_id}", "get"),
        ("/api/validation/file", "post"),
        ("/api/validation/url", "get"),
        ("/api/validation/content", "post"),
        ("/api/validation/upload/{upload_id}", "get"),
    ]:
        content = schema["paths"][path][method]["responses"]["200"]["content"]
        assert content["application/json"]["schema"] == {
            "$ref": "#/components/schemas/ValidationResponse"
        }


def test_cors(client: TestClient) -> None:
    """Browsers from any origin may call the api."""
    response = client.get("/api/examples", headers={"Origin": "https://example.org"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "*"


def test_cors_error_response(client: TestClient) -> None:
    """An error payload also carries the CORS headers of the request origin."""
    response = client.get(
        "/api/examples/nope", headers={"Origin": "https://example.org"}
    )
    assert response.headers["access-control-allow-origin"] == "*"
    _check_error(response, 404)


def test_cors_validation_error_response(client: TestClient) -> None:
    """A validation error payload also carries the CORS headers of the request origin."""
    response = client.get("/api/url", headers={"Origin": "https://example.org"})
    assert response.headers["access-control-allow-origin"] == "*"
    _check_error(response, 422)


def test_examples(client: TestClient) -> None:
    """The example list contains the metadata without server paths."""
    response = client.get("/api/examples")
    assert response.status_code == 200
    examples = response.json()["examples"]
    assert len(examples) >= 40
    example = next(e for e in examples if e["id"] == "icg_model")
    assert set(example) == {"id", "name", "description", "packages"}
    assert example["packages"] == ["OMEX"]


def test_example(client: TestClient) -> None:
    """The report of an example is created."""
    response = client.get("/api/examples/icg_model")
    assert response.status_code == 200
    data = response.json()
    _check_report(data)
    assert len(data["reports"]) == 3


def test_an_infinite_value_reaches_the_frontend(client: TestClient) -> None:
    """The api sends an infinite value as the constant the report reads.

    The decision belongs to the whole report: an unbounded flux is the common
    case of a constraint based model, and `null` is what an attribute the file
    does not set at all sends.
    """
    response = client.get("/api/examples/fbc_bounds_v1 (fbc_bounds_v1.xml)")
    assert response.status_code == 200
    report = next(iter(_strict_json(response.content)["reports"].values()))["report"]
    bounds = {b["id"]: b["value"] for b in report["models"][0]["listOfFluxBounds"]}
    assert bounds["v1_ub"] == "Infinity"
    assert bounds["v1_lb"] == 0.0

    response = client.get("/api/examples/fbc_example (fbc_example.xml)")
    parameters = {
        p["id"]: p["value"]
        for p in next(iter(_strict_json(response.content)["reports"].values()))[
            "report"
        ]["models"][0]["listOfParameters"]
    }
    assert parameters["ub_inf"] == "Infinity"
    assert parameters["lb_inf"] == "-Infinity"


def test_a_report_of_a_request_is_the_json_of_its_child(client: TestClient) -> None:
    """A report endpoint answers the JSON of its child, which wrote it once.

    The endpoints dumped the response to a dictionary through its JSON, which
    FastAPI validated into the response model again and wrote a second time:
    three passes over a report of 100 MB. The JSON of a report of a request is
    written once now, by pydantic in the child which built it, which applies
    the configuration of the model: camelCase keys and the constants of a
    double which JSON has no literal for as strings.
    """
    content = (EXAMPLES_DIR / "fbc_bounds_v1.xml").read_bytes()
    response = client.post("/api/content", content=content)
    data = next(iter(_strict_json(response.content)["reports"].values()))["report"]
    assert "linkGraph" in data
    bounds = {b["id"]: b["value"] for b in data["models"][0]["listOfFluxBounds"]}
    assert bounds["v1_ub"] == "Infinity"


def _without_request(data: dict[str, Any]) -> dict[str, Any]:
    """The report data without what differs between two requests."""
    data = {**data, "uid": None}
    data["reports"] = {
        location: {**entry, "debug": None}
        for location, entry in data["reports"].items()
    }
    return data


def test_example_is_the_json_fastapi_writes(client: TestClient) -> None:
    """The kept JSON of an example is the JSON FastAPI writes for its report."""
    example = "fbc_bounds_v1 (fbc_bounds_v1.xml)"
    metadata = load_examples()[example]
    app = FastAPI()

    @app.get("/report", response_model=ReportResponse, response_model_by_alias=True)
    def report() -> ReportResponse:
        """The report of the example as a report endpoint returns it."""
        return report_for_example(metadata)

    kept = client.get(f"/api/examples/{example}")
    written = TestClient(app).get("/report")
    assert _without_request(_strict_json(kept.content)) == _without_request(
        _strict_json(written.content)
    )


def test_example_is_built_once(client: TestClient) -> None:
    """The report of an example is built on the first request for it alone."""
    api.example_report_gzip.cache_clear()
    example = "BIOMD0000000012 (BIOMD0000000012_urn.xml)"
    first = client.get(f"/api/examples/{example}").json()
    second = client.get(f"/api/examples/{example}").json()
    assert first == second
    cached = api.example_report_gzip.cache_info()
    assert cached.misses == 1
    assert cached.currsize == 1


def test_example_without_gzip(client: TestClient) -> None:
    """A client which does not accept gzip receives the plain JSON of an example."""
    response = client.get(
        "/api/examples/icg_model", headers={"Accept-Encoding": "identity"}
    )
    assert "content-encoding" not in response.headers
    assert "Accept-Encoding" in response.headers["vary"].split(", ")
    gzipped = client.get("/api/examples/icg_model", headers={"Accept-Encoding": "gzip"})
    assert "Accept-Encoding" in gzipped.headers["vary"].split(", ")
    _check_report(_strict_json(response.content))


@pytest.mark.parametrize(
    ("method", "path", "kwargs"),
    [
        ("get", "/api/examples/icg_model", {}),
        ("get", "/api/examples", {}),
        ("post", "/api/content", {"content": REPRESSILATOR_SBML.read_bytes()}),
    ],
)
def test_gzip(
    client: TestClient, method: str, path: str, kwargs: dict[str, Any]
) -> None:
    """A large response is gzipped for a client which accepts it."""
    response = client.request(
        method, path, headers={"Accept-Encoding": "gzip"}, **kwargs
    )
    assert response.headers["content-encoding"] == "gzip"
    assert response.num_bytes_downloaded < len(response.content)
    assert "errors" not in response.json()


def test_gzip_error_response(client: TestClient) -> None:
    """A large input path does not inflate the public error body."""
    response = client.get(
        "/api/examples/" + "x" * 2000,
        headers={"Accept-Encoding": "gzip", "Origin": "https://example.org"},
    )
    assert "content-encoding" not in response.headers
    assert response.headers["access-control-allow-origin"] == "*"
    _check_error(response, 404)


def test_example_with_special_characters(client: TestClient) -> None:
    """Example ids with spaces and parentheses are resolved."""
    response = client.get("/api/examples/BIOMD0000000012 (BIOMD0000000012_urn.xml)")
    assert response.status_code == 200
    _check_report(response.json())


def test_example_missing(client: TestClient) -> None:
    """An unknown example results in an error payload."""
    response = client.get("/api/examples/does_not_exist")
    data = _check_error(response, 404)
    assert data["errors"] == ["The requested source does not exist or has expired."]


def test_file_sbml(client: TestClient) -> None:
    """An uploaded SBML file is reported."""
    with REPRESSILATOR_SBML.open("rb") as f:
        response = client.post("/api/file", files={"source": ("model.xml", f)})
    assert response.status_code == 200
    _check_report(response.json())


def test_file_omex(client: TestClient) -> None:
    """An uploaded (binary) archive is reported."""
    with OMEX_ICGMODEL.open("rb") as f:
        response = client.post("/api/file", files={"source": ("model.omex", f)})
    assert response.status_code == 200
    data = response.json()
    _check_report(data)
    assert len(data["reports"]) == 3


def test_file_invalid(client: TestClient) -> None:
    """Invalid content results in an error payload."""
    response = client.post("/api/file", files={"source": ("model.xml", b"garbage")})
    _check_error(response, 422)


def test_file_missing(client: TestClient) -> None:
    """A request without file results in an error payload."""
    response = client.post("/api/file", files={"other": ("model.xml", b"<sbml/>")})
    data = _check_error(response, 422)
    assert data["errors"] == ["Invalid request parameters."]


def test_content(client: TestClient) -> None:
    """Pasted SBML content is reported."""
    response = client.post("/api/content", content=REPRESSILATOR_SBML.read_bytes())
    assert response.status_code == 200
    _check_report(response.json())


def test_content_without_a_reaction_id_keeps_its_report_without_a_traceback(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    """An input sbmlsim-core cannot typeset remains a report and logs one warning."""
    content = (EXAMPLES_DIR / "minimal_model.xml").read_bytes()
    assert b'<reaction id="J0"' in content
    content = content.replace(b'<reaction id="J0"', b"<reaction", 1)
    response = client.post("/api/content", content=content)
    assert response.status_code == 200
    _check_report(response.json())
    report = next(iter(response.json()["reports"].values()))["report"]
    assert report["odeSystem"] is None
    assert report["odeError"] == "The id '' is not an SId and cannot be typeset."
    assert len(report["models"][0]["listOfReactions"]) == 1
    warnings = [r for r in caplog.records if "ODE system" in r.getMessage()]
    assert warnings
    assert all(r.levelname == "WARNING" and r.exc_info is None for r in warnings)
    assert "Traceback" not in " ".join(r.getMessage() for r in warnings)


def test_content_invalid(client: TestClient) -> None:
    """Invalid content results in an error payload."""
    response = client.post("/api/content", content=b"garbage")
    _check_error(response, 422)


def test_url(
    client: TestClient, mock_model_download: Callable[[Path], list[str]]
) -> None:
    """A model behind a url is downloaded and reported."""
    urls = mock_model_download(OMEX_ICGMODEL)
    response = client.get("/api/url", params={"url": "https://example.org/model.omex"})
    assert response.status_code == 200
    assert urls == ["https://example.org/model.omex"]
    _check_report(response.json())
    assert len(response.headers[SOURCE_HEADER]) == 22


def test_url_failing(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    """An upstream exception does not echo its source URL."""

    def failed_download(url: str) -> contextlib.AbstractContextManager[Path]:
        raise ConnectionError(f"could not download {url}")

    monkeypatch.setattr(api, "download_path", failed_download)
    response = client.get("/api/url", params={"url": "https://example.org/missing"})
    data = _check_error(response, 502)
    assert data["errors"] == [
        "The source service could not provide the requested content."
    ]
    assert "https://example.org/missing" not in response.text


def test_url_missing_parameter(client: TestClient) -> None:
    """The url parameter is required."""
    response = client.get("/api/url")
    _check_error(response, 422)


def test_annotation_resource_is_typed(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The resource is answered in camelCase and may be cached by the browser for a day."""
    value = AnnotationResource(
        resource="GO:0006096",
        identifier="GO:0006096",
        pattern_match=True,
        ontology=OntologyTerm(label="glycolytic process", ols_url="https://ols/x"),
    )
    monkeypatch.setattr(annotations.resource_cache(), "get", lambda resource: value)
    response = client.get("/api/annotation_resource", params={"resource": "GO:0006096"})
    assert response.status_code == 200
    body = response.json()
    assert body["patternMatch"] is True
    assert body["ontology"]["olsUrl"] == "https://ols/x"
    assert response.headers["cache-control"] == "public, max-age=86400"


def test_annotation_resource_with_errors_is_not_cached(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A resource whose web service failed must not stay in the browser."""
    value = AnnotationResource(resource="GO:1", errors=["OLS down"])
    monkeypatch.setattr(annotations.resource_cache(), "get", lambda resource: value)
    response = client.get("/api/annotation_resource", params={"resource": "GO:1"})
    assert response.headers["cache-control"] == "no-store"


def test_annotation_resource_with_warnings_is_cached_ten_minutes(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A resource the web services do not know stays in the browser ten minutes."""
    value = AnnotationResource(
        resource="CHEBI:999999999", warnings=["Term 'CHEBI:999999999' is not on ChEBI."]
    )
    monkeypatch.setattr(annotations.resource_cache(), "get", lambda resource: value)
    response = client.get(
        "/api/annotation_resource", params={"resource": "CHEBI:999999999"}
    )
    assert response.headers["cache-control"] == "public, max-age=600"


def test_annotation_resource_too_long(client: TestClient) -> None:
    """A resource longer than 2,000 characters is refused by the error contract."""
    response = client.get("/api/annotation_resource", params={"resource": "x" * 2001})
    data = _check_error(response, 422)
    assert data["errors"] == ["The source or request is invalid."]


def test_annotation_resource_unknown_collection(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An unknown collection is answered by the error contract."""

    def unknown_collection(resource: str) -> AnnotationResource:
        raise ValueError(f"Unknown collection in {resource}")

    monkeypatch.setattr(annotations.resource_cache(), "get", unknown_collection)
    response = client.get(
        "/api/annotation_resource",
        params={"resource": "https://identifiers.org/notacollection:1"},
    )
    _check_error(response, 422)


def test_annotation_structure(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The structure is an svg which cannot run a script."""

    async def structure(chebi: str) -> bytes:
        assert chebi == "CHEBI:15377"
        return b"<svg/>"

    monkeypatch.setattr(api, "lookup_structure", structure)
    response = client.get("/api/annotation_structure/CHEBI:15377")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/svg+xml"
    assert response.headers["content-security-policy"].startswith("sandbox")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.content == b"<svg/>"


@pytest.mark.parametrize(
    "chebi", ["CHEBI:abc", "15377", "CHEBI:1%2F..", "CHEBI:1234567890", "CHEBI:1%0A"]
)
def test_annotation_structure_invalid(client: TestClient, chebi: str) -> None:
    """An id which is not `CHEBI:<number>` has no structure."""
    response = client.get(f"/api/annotation_structure/{chebi}")
    assert response.status_code == 404
    if "%2F" not in chebi:  # a slash is no route at all, the router answers
        assert response.headers["cache-control"] == "no-store"


def test_annotation_structure_missing(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A compound without a structure answers 404."""

    async def missing_structure(chebi: str) -> None:
        assert chebi == "CHEBI:1"

    monkeypatch.setattr(api, "lookup_structure", missing_structure)
    response = client.get("/api/annotation_structure/CHEBI:1")
    assert response.status_code == 404
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:1/model.xml",
        "http://localhost:1/model.xml",
        "http://169.254.169.254/latest/meta-data/",
        "file:///etc/passwd",
    ],
)
def test_url_of_the_internal_network_is_refused(client: TestClient, url: str) -> None:
    """The server downloads from public addresses alone, nothing of its network."""
    response = client.get("/api/url", params={"url": url})
    data = _check_error(response, 403)
    assert "not downloaded" in data["errors"][0]


def _chunks(content: bytes) -> Iterator[bytes]:
    """The content in chunks, which is sent without a content length."""
    for k in range(0, len(content), 256):
        yield content[k : k + 256]


@pytest.mark.parametrize("chunked", [False, True])
def test_the_size_of_a_body_is_limited(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, chunked: bool
) -> None:
    """Pasted content and an upload beyond `MAX_CONTENT_SIZE` are refused."""
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", 1024)
    content = REPRESSILATOR_SBML.read_bytes()
    assert len(content) > 1024
    response = client.post(
        "/api/content", content=_chunks(content) if chunked else content
    )
    data = _check_error(response, 413)
    assert "limit of 1024 bytes" in data["errors"][0]
    # the response of an error carries the CORS headers like any other
    response = client.post(
        "/api/file",
        files={"source": ("model.xml", content)},
        headers={"Origin": "https://example.org"},
    )
    assert response.headers["access-control-allow-origin"] == "*"
    data = _check_error(response, 413)
    assert "limit of 1024 bytes" in data["errors"][0]
    # an upload without content length is refused while it is read
    boundary = "sbml4humans-test"
    body = (
        (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="source"; filename="model.xml"\r\n'
            "Content-Type: application/xml\r\n\r\n"
        ).encode()
        + content
        + f"\r\n--{boundary}--\r\n".encode()
    )
    response = client.post(
        "/api/file",
        content=_chunks(body),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    data = _check_error(response, 413)
    assert "limit of 1024 bytes" in data["errors"][0]


def test_a_body_within_the_limit_is_reported(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The limit counts the body, a chunked one as well."""
    content = REPRESSILATOR_SBML.read_bytes()
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", len(content))
    _check_report(client.post("/api/content", content=_chunks(content)).json())


@pytest.fixture
def uploads(tmp_path: Path) -> Iterator[UploadStore]:
    """A store of uploads in a temporary directory for the api."""
    store = UploadStore(tmp_path / "uploads")
    api.api.dependency_overrides[upload_store] = lambda: store
    yield store
    api.api.dependency_overrides.pop(upload_store)


def test_upload(client: TestClient, uploads: UploadStore) -> None:
    """An upload is stored, and its report is read by its id."""
    with OMEX_ICGMODEL.open("rb") as f:
        response = client.post("/api/upload", files={"source": ("model.omex", f)})
    assert response.status_code == 200
    data = response.json()
    assert set(data) == {"id", "expires"}
    assert uploads.get(data["id"]) == OMEX_ICGMODEL.read_bytes()

    report = client.get(f"/api/upload/{data['id']}")
    assert report.status_code == 200
    _check_report(report.json())
    assert len(report.json()["reports"]) == 3


def test_upload_invalid(client: TestClient, uploads: UploadStore) -> None:
    """An upload which cannot be reported is an error and not stored."""
    response = client.post("/api/upload", files={"source": ("model.xml", b"garbage")})
    _check_error(response, 422)
    assert list(uploads.directory.iterdir()) == []


def test_upload_too_large(
    client: TestClient, uploads: UploadStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An upload above the limit of the content is an error and not stored."""
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", 1024)
    response = client.post("/api/upload", files={"source": ("model.xml", b"x" * 2048)})
    data = _check_error(response, 413)
    assert "larger than" in data["errors"][0]
    assert list(uploads.directory.iterdir()) == []


def test_upload_unknown(client: TestClient, uploads: UploadStore) -> None:
    """An unknown or expired upload is reported as missing."""
    response = client.get("/api/upload/unknown_id_of_22_chars")
    data = _check_error(response, 404)
    assert data["errors"] == ["The requested source does not exist or has expired."]


def test_cleanup_continues_after_a_failure(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A failure of one cleanup is logged and the next cleanup runs."""
    monkeypatch.setattr(api, "CLEANUP_INTERVAL", 0.01)
    calls: list[int] = []

    class FailingOnce:
        """A store whose first cleanup fails."""

        def remove_expired(self) -> int:
            """Fail at the first call."""
            calls.append(1)
            if len(calls) == 1:
                raise PermissionError("not allowed")
            return 0

    async def run() -> None:
        task = asyncio.create_task(api.remove_expired_uploads(FailingOnce()))  # ty: ignore[invalid-argument-type]
        await asyncio.sleep(0.2)
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task

    asyncio.run(run())
    assert len(calls) > 1
    assert "not allowed" in caplog.text


# -------------------------------------------------------------------------------------
# the report of a request, which a child process builds
# -------------------------------------------------------------------------------------
def _crashing_child(job: report.ReportJob) -> Iterator[tuple[str, bytes]]:
    """End the child process before it reports, as a document of libsbml can.

    `multiprocessing` pickles the function of a child by its name, so the child
    imports this module and runs this replacement of `report.report_gzip`.
    """
    os._exit(1)


def _reports_admitted() -> int:
    """The reports the server admitted, running or waiting for a child."""
    return isolation._admitted.get(isolation.REPORT_BUDGET.name, 0)


def test_a_report_is_answered_gzipped(client: TestClient) -> None:
    """The gzipped JSON of the child is the body of the response."""
    response = client.post(
        "/api/content",
        content=REPRESSILATOR_SBML.read_bytes(),
        headers={"Accept-Encoding": "gzip"},
    )
    assert response.headers["content-encoding"] == "gzip"
    # the CORS middleware names `Origin` in `Vary` of every response as well
    assert "Accept-Encoding" in response.headers["vary"].split(", ")
    # httpx decompresses the body
    assert ReportResponse.model_validate(response.json()).reports


def test_a_client_without_gzip_reads_plain_json(client: TestClient) -> None:
    """A client which does not accept gzip reads the JSON of the same report.

    The plain response names `Accept-Encoding` in `Vary` as the gzipped one
    does, which the identity responder of the gzip middleware adds to every
    body of at least `GZIP_MINIMUM_SIZE` (the report of the repressilator is
    far larger): without that header a caching proxy in front of the server
    may hand the gzipped body of another client to one which cannot read it.
    """
    content = REPRESSILATOR_SBML.read_bytes()
    plain = client.post(
        "/api/content", content=content, headers={"Accept-Encoding": "identity"}
    )
    gzipped = client.post(
        "/api/content", content=content, headers={"Accept-Encoding": "gzip"}
    )
    assert "content-encoding" not in plain.headers
    assert gzipped.headers["content-encoding"] == "gzip"
    assert len(plain.content) > api.GZIP_MINIMUM_SIZE
    assert "Accept-Encoding" in plain.headers["vary"].split(", ")
    assert ReportResponse.model_validate(plain.json()).reports
    # the expanded JSON is the one the gzipped bytes hold, which httpx expands
    assert _without_request(_strict_json(plain.content)) == _without_request(
        _strict_json(gzipped.content)
    )


def test_a_report_without_gzip_is_not_expanded_on_the_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The JSON of a report is expanded in a thread, never on the event loop.

    The largest report expands from 5.8 MB to 109 MB, which would stall every
    other request of the worker while it runs, the watchers of the clients
    which left among them.
    """
    expand = gzip.GzipFile.read
    threads: list[int] = []

    def spy(reader: gzip.GzipFile, size: int = -1) -> bytes:
        """Expand the JSON and record the thread it was expanded in."""
        threads.append(threading.get_ident())
        assert 0 < size <= 64 * 1024
        return expand(reader, size)

    packed = gzip.compress(b'{"uid": "the report"}')
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/content",
        "query_string": b"",
        "headers": [(b"accept-encoding", b"identity")],
    }

    async def answer() -> tuple[bytes, int]:
        """The response of the report, and the thread of the event loop."""
        response = await api.report_response(Request(scope), packed)
        assert isinstance(response, StreamingResponse)
        chunks = [
            chunk.encode() if isinstance(chunk, str) else bytes(chunk)
            async for chunk in response.body_iterator
        ]
        return b"".join(chunks), threading.get_ident()

    monkeypatch.setattr(gzip.GzipFile, "read", spy)
    response, loop = asyncio.run(answer())
    assert response == b'{"uid": "the report"}'
    assert threads and all(thread != loop for thread in threads)


def test_every_report_endpoint_answers_the_same_report(
    client: TestClient,
    uploads: UploadStore,
    mock_model_download: Callable[[Path], list[str]],
    spy_children: list[int],
) -> None:
    """One document is one report through content, file, url and upload.

    Every one of the four reads it in a child process, and the upload once
    more before the store keeps it: nothing of an untrusted source is read in
    the process of the server.
    """
    content = REPRESSILATOR_SBML.read_bytes()

    mock_model_download(REPRESSILATOR_SBML)
    upload_id = client.post(
        "/api/upload", files={"source": ("model.xml", content)}
    ).json()["id"]
    answers = [
        client.post("/api/content", content=content),
        client.post("/api/file", files={"source": ("model.xml", content)}),
        client.get("/api/url", params={"url": "https://example.org/model.xml"}),
        client.get(f"/api/upload/{upload_id}"),
    ]
    # the uid and the times of the debug data differ between two reads
    reports = [_without_request(_strict_json(answer.content)) for answer in answers]
    _check_report(reports[0])
    assert reports[1:] == reports[:-1]
    # The upload's first report is reused, so opening it starts no second child.
    assert len(spy_children) == len(answers)


def test_a_report_beyond_the_admission_is_busy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A server full of reports answers a further one at once as busy.

    A busy report is an error of the contract: the report is the answer of its
    request, where a busy validation is one part of a page the frontend shows
    without it.
    """
    monkeypatch.setattr(isolation.REPORT_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.REPORT_BUDGET, "waiting", 0)
    with isolation.admission(isolation.REPORT_BUDGET) as admitted:
        assert admitted
        response = client.post("/api/content", content=REPRESSILATOR_SBML.read_bytes())
    data = _check_error(response, 503)
    assert response.headers["retry-after"] == "5"
    assert data["errors"][0] == (
        "The server is busy with other reports, try again in a moment."
    )


def test_a_busy_report_of_a_url_downloads_nothing(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    mock_model_download: Callable[[Path], list[str]],
) -> None:
    """A report is admitted before its source is downloaded.

    A client which loops over large urls would otherwise cost a full server
    the download of every report it refuses.
    """
    urls = mock_model_download(REPRESSILATOR_SBML)
    monkeypatch.setattr(isolation.REPORT_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.REPORT_BUDGET, "waiting", 0)
    url = "https://example.org/model.xml"
    with isolation.admission(isolation.REPORT_BUDGET) as admitted:
        assert admitted
        response = client.get("/api/url", params={"url": url})
    data = _check_error(response, 503)
    assert "busy" in data["errors"][0]
    assert response.headers["retry-after"] == "5"
    assert urls == []


def test_a_report_which_crashes_is_an_error_body(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A document which ends the process which reads it is an error of its request."""
    monkeypatch.setattr(report, "report_gzip", _crashing_child)
    response = client.post("/api/content", content=REPRESSILATOR_SBML.read_bytes())
    data = _check_error(response, 422)
    assert data["errors"][0] == (
        "The document could not be reported: the process which read it ended "
        "unexpectedly."
    )


def test_an_upload_whose_report_crashes_is_not_kept(
    client: TestClient, uploads: UploadStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An upload is vetted by the child before the store keeps it."""
    monkeypatch.setattr(report, "report_gzip", _crashing_child)
    response = client.post(
        "/api/upload", files={"source": ("model.xml", REPRESSILATOR_SBML.read_bytes())}
    )
    data = _check_error(response, 422)
    assert "ended unexpectedly" in data["errors"][0]
    assert list(uploads.directory.iterdir()) == []


def test_a_report_of_an_example_builds_once_in_a_bounded_child(
    client: TestClient, spy_children: list[int]
) -> None:
    """Public example requests keep isolation even though their input is trusted."""
    api.example_report_gzip.cache_clear()
    assert client.get("/api/examples/annotation (annotation.xml)").status_code == 200
    assert len(spy_children) == 1
    assert client.get("/api/examples/annotation (annotation.xml)").status_code == 200
    assert len(spy_children) == 1


def test_a_report_whose_client_leaves_frees_its_admission(
    monkeypatch: pytest.MonkeyPatch,
    spy_children: list[int],
    live_server: int,
    post_and_leave: Callable[..., None],
    eventually: Callable[..., bool],
) -> None:
    """A report waiting for a child ends when its client disconnects."""
    monkeypatch.setattr(isolation.REPORT_BUDGET, "concurrency", 1)
    # another request holds the one child
    semaphore = isolation._semaphore(isolation.REPORT_BUDGET)
    semaphore.acquire()
    try:
        post_and_leave(
            live_server,
            "/api/content",
            REPRESSILATOR_SBML.read_bytes(),
            lambda: _reports_admitted() == 1,
        )
        assert eventually(lambda: _reports_admitted() == 0, 3.0)
    finally:
        semaphore.release()
    assert spy_children == []


# -------------------------------------------------------------------------------------
# one primary key per element
# -------------------------------------------------------------------------------------
def _pks(report: dict[str, Any]) -> list[str]:
    """Every pk the report of one entry carries, in the order it writes them."""
    found: list[str] = []

    def walk(value: Any) -> None:
        if isinstance(value, dict):
            pk = value.get("pk")
            if isinstance(pk, str):
                found.append(pk)
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(report["models"])
    return found


def _report_of_content(client: TestClient, content: str) -> dict[str, Any]:
    """The report of the one entry of a document posted to `/api/content`."""
    response = client.post("/api/content", content=content.encode("utf-8"))
    assert response.status_code == 200
    data = _strict_json(response.content)
    _check_report(data)
    return next(iter(data["reports"].values()))["report"]


def _reactants(identifier: str) -> str:
    """A reaction of three reactants, the third of them carrying `identifier`.

    Two of the references are about `S1`, so the second of them is keyed by
    its occurrence, `J0.reactant.S1.1`, and the third carries that key as an
    identifier of its own.
    """
    return (
        '<sbml xmlns="http://www.sbml.org/sbml/level3/version1/core" level="3" '
        'version="1"><model id="m"><listOfCompartments>'
        '<compartment id="c" constant="true"/></listOfCompartments>'
        '<listOfSpecies><species id="S1" compartment="c" hasOnlySubstanceUnits="false" '
        'boundaryCondition="false" constant="false"/>'
        '<species id="S2" compartment="c" hasOnlySubstanceUnits="false" '
        'boundaryCondition="false" constant="false"/></listOfSpecies>'
        '<listOfReactions><reaction id="J0" reversible="false"><listOfReactants>'
        '<speciesReference species="S1" constant="true" stoichiometry="1"/>'
        '<speciesReference species="S1" constant="true" stoichiometry="1"/>'
        f'<speciesReference {identifier} species="S2" constant="true" '
        'stoichiometry="1"/>'
        "</listOfReactants></reaction></listOfReactions></model></sbml>"
    )


@pytest.mark.parametrize(
    "identifier", ['metaid="J0.reactant.S1.1"', 'id="S1.1"'], ids=["metaid", "id"]
)
def test_a_derived_key_does_not_take_the_identifier_of_a_sibling(
    client: TestClient, identifier: str
) -> None:
    """A reference keyed by its occurrence never takes the identifier of another.

    The key of the second reference about `S1` is `J0.reactant.S1.1`, which a
    sibling may carry as its metaid: a metaid is an XML `ID`, which allows the
    dot an SId does not, so the two shared one pk and the link graph of the
    model held one node for them (issue #135). The id `S1.1` of the example of
    that issue is no such collision, since the key of a reference carries its
    reaction and its side, and it is kept here to hold that apart.
    """
    report = _report_of_content(client, _reactants(identifier))
    (reaction,) = report["models"][0]["listOfReactions"]
    pks = [sr["pk"] for sr in reaction["listOfReactants"]]
    assert len(set(pks)) == 3, pks
    nodes = report["linkGraph"]["nodes"]
    assert [pk for pk in pks if pk in nodes] == pks
    assert len(set(_pks(report))) == len(_pks(report))


def test_two_bare_elements_of_one_list_are_two_elements(client: TestClient) -> None:
    """Two byte identical elements without an identifier keep two pks.

    The digest of the xml keyed an element whose parent gave it no key, and the
    digest of two byte identical reactions is one digest, so the two were one
    element to the inspector and the link graph of the model held one node for
    them (issue #135).
    """
    report = _report_of_content(
        client,
        '<sbml xmlns="http://www.sbml.org/sbml/level3/version1/core" level="3" '
        'version="1"><model id="m"><listOfReactions>'
        '<reaction reversible="false"/><reaction reversible="false"/>'
        "</listOfReactions></model></sbml>",
    )
    pks = [r["pk"] for r in report["models"][0]["listOfReactions"]]
    assert len(set(pks)) == 2, pks
    nodes = report["linkGraph"]["nodes"]
    assert [pk for pk in pks if pk in nodes] == pks
    assert len(set(_pks(report))) == len(_pks(report))


# -------------------------------------------------------------------------------------
# validation
# -------------------------------------------------------------------------------------
VALIDATION_EXAMPLE = "validation (validation.xml)"
COMP_DELETION = EXAMPLES_DIR / "comp_deletion.xml"


def test_validation_of_an_example(client: TestClient) -> None:
    """The issues of an example are answered per entry, on the pks of its report."""
    response = client.get(f"/api/validation/examples/{VALIDATION_EXAMPLE}")
    assert response.status_code == 200
    data = response.json()
    _check_validation(data)
    report = client.get(f"/api/examples/{VALIDATION_EXAMPLE}").json()
    assert list(data["entries"]) == list(report["reports"])
    entry = next(iter(data["entries"].values()))
    assert entry["skipped"] is None
    pks = {(issue["rule"], issue["pk"]) for issue in entry["issues"]}
    assert (10601, "validation/Model:validation") in pks
    assert (10712, "validation/Compartment:cell") in pks
    assert (10703, "validation/Parameter:k1") in pks


def test_validation_of_an_example_is_kept(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An example is validated once, its validation does not change."""
    calls: list[str] = []
    validation_for_example = api.validation_for_example

    def spy(example: Any) -> Any:
        calls.append(example.id)
        return validation_for_example(example)

    monkeypatch.setattr(api, "validation_for_example", spy)
    api.example_validations.clear()
    for _ in range(2):
        response = client.get("/api/validation/examples/species (species.xml)")
        _check_validation(response.json())
    assert calls == ["species (species.xml)"]


def test_validation_of_an_example_with_a_timeout_is_not_kept(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A validation which was ended by its limits is tried again next time."""
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "timeout", 0.2)
    api.example_validations.clear()
    # another validation holds the one child
    semaphore = isolation._semaphore(isolation.VALIDATION_BUDGET)
    with semaphore:
        response = client.get("/api/validation/examples/species (species.xml)")
    assert response.status_code == 503
    assert response.headers["retry-after"] == "5"
    data = response.json()
    assert data["skipped"] == "busy"
    monkeypatch.undo()
    data = client.get("/api/validation/examples/species (species.xml)").json()
    assert next(iter(data["entries"].values()))["skipped"] is None


def test_validation_of_an_example_is_trusted(client: TestClient) -> None:
    """An example reads the files next to it, like its report."""
    data = client.get("/api/validation/examples/comp_deletion (comp_deletion.xml)")
    data = data.json()
    _check_validation(data, entries=2)
    assert 1090101 not in _rules(data, "./comp_deletion.xml")


def test_validation_of_a_missing_example(client: TestClient) -> None:
    """An unknown example results in an error payload."""
    response = client.get("/api/validation/examples/does_not_exist")
    data = _check_error(response, 404)
    assert data["errors"] == ["The requested source does not exist or has expired."]


def test_validation_of_a_file(client: TestClient) -> None:
    """An uploaded file is validated untrusted: nothing next to it is read."""
    with COMP_DELETION.open("rb") as f:
        response = client.post(
            "/api/validation/file", files={"source": ("comp_deletion.xml", f)}
        )
    data = response.json()
    _check_validation(data)
    assert 1090101 in _rules(data)


def test_validation_of_an_archive(client: TestClient) -> None:
    """Every SBML entry of an archive is validated, keyed like its report."""
    with OMEX_ICGMODEL.open("rb") as f:
        response = client.post("/api/validation/file", files={"source": ("m.omex", f)})
    data = response.json()
    _check_validation(data, entries=3)
    with OMEX_ICGMODEL.open("rb") as f:
        report = client.post("/api/file", files={"source": ("m.omex", f)}).json()
    assert list(data["entries"]) == list(report["reports"])


def test_validation_of_content(client: TestClient) -> None:
    """Pasted content is validated untrusted."""
    response = client.post(
        "/api/validation/content", content=COMP_DELETION.read_bytes()
    )
    data = response.json()
    _check_validation(data)
    assert 1090101 in _rules(data)


def test_validation_of_content_without_a_model(client: TestClient) -> None:
    """A document without a model is an error, as for its report."""
    content = (
        b'<?xml version="1.0" encoding="UTF-8"?><sbml xmlns="http://www.sbml.org/'
        b'sbml/level3/version1/core" level="3" version="1"></sbml>'
    )
    response = client.post("/api/validation/content", content=content)
    data = _check_error(response, 422)
    assert data["errors"] == ["The source or request is invalid."]


def test_validation_of_invalid_content(client: TestClient) -> None:
    """Content which is no SBML is an error."""
    response = client.post("/api/validation/content", content=b"garbage")
    _check_error(response, 422)


def test_validation_of_content_beyond_the_limit(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The body of a validation is limited like the body of a report."""
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", 1024)
    response = client.post("/api/validation/content", content=b"x" * 2048)
    data = _check_error(response, 413)
    assert "larger than" in data["errors"][0]


def test_validation_of_content_beyond_the_decompression_limit(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The child decompresses gzip within the limits the server has."""
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", 4096)
    content = gzip.compress(COMP_DELETION.read_bytes())
    assert len(content) < 4096 < len(gzip.decompress(content))
    response = client.post("/api/validation/content", content=content)
    data = _check_error(response, 413)
    assert "4096 bytes" in data["errors"][0]


def test_validation_of_an_archive_beyond_the_limits(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The child checks an archive with the limits the server has."""
    monkeypatch.setattr(limits, "MAX_ARCHIVE_ENTRIES", 1)
    with OMEX_ICGMODEL.open("rb") as f:
        response = client.post("/api/validation/file", files={"source": ("m.omex", f)})
    data = _check_error(response, 413)
    assert "more than 1 entries" in data["errors"][0]


def test_validation_of_a_url(
    client: TestClient, mock_model_download: Callable[[Path], list[str]]
) -> None:
    """A model behind a url is downloaded and validated untrusted."""
    urls = mock_model_download(COMP_DELETION)
    url = "https://example.org/comp_deletion.xml"
    report = client.get("/api/url", params={"url": url})
    assert report.status_code == 200
    response = client.get(
        "/api/validation/url",
        params={"url": url, "snapshot": report.headers[SOURCE_HEADER]},
    )
    assert response.status_code == 200
    data = response.json()
    assert urls == [url]
    _check_validation(data)
    assert 1090101 in _rules(data)


def test_validation_of_a_url_of_the_internal_network(client: TestClient) -> None:
    """Validation without an admitted source is rejected without making a request."""
    url = "http://127.0.0.1:1/model.xml"
    response = client.get("/api/validation/url", params={"url": url})
    _check_error(response, 422)


def test_validation_of_an_upload(client: TestClient, uploads: UploadStore) -> None:
    """An upload is validated untrusted by its id."""
    with COMP_DELETION.open("rb") as f:
        response = client.post("/api/upload", files={"source": ("model.xml", f)})
    upload_id = response.json()["id"]
    data = client.get(f"/api/validation/upload/{upload_id}").json()
    _check_validation(data)
    assert 1090101 in _rules(data)


def test_validation_of_an_unknown_upload(
    client: TestClient, uploads: UploadStore
) -> None:
    """An unknown or expired upload is reported as missing."""
    response = client.get("/api/validation/upload/unknown_id_of_22_chars")
    data = _check_error(response, 404)
    assert data["errors"] == ["The requested source does not exist or has expired."]


def test_a_skipped_validation_is_answered(client: TestClient) -> None:
    """A document beyond the budget is answered with its reason."""
    submodels = "".join(
        f'<comp:submodel comp:id="s{i}" comp:modelRef="d"/>' for i in range(1000)
    )
    species = "".join(
        f'<species id="x{k}" compartment="c" initialAmount="1" '
        'hasOnlySubstanceUnits="true" boundaryCondition="false" constant="false"/>'
        for k in range(20)
    )
    content = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<sbml xmlns="http://www.sbml.org/sbml/level3/version1/core" '
        'xmlns:comp="http://www.sbml.org/sbml/level3/version1/comp/version1" '
        'level="3" version="1" comp:required="true">'
        f'<model id="m"><comp:listOfSubmodels>{submodels}</comp:listOfSubmodels>'
        '</model><comp:listOfModelDefinitions><comp:modelDefinition id="d">'
        '<listOfCompartments><compartment id="c" constant="true"/>'
        f"</listOfCompartments><listOfSpecies>{species}</listOfSpecies>"
        "</comp:modelDefinition></comp:listOfModelDefinitions></sbml>"
    )
    data = client.post("/api/validation/content", content=content.encode()).json()
    _check_validation(data)
    assert data["entries"]["./model.xml"]["skipped"] == "expandedSize"


def test_a_validation_beyond_the_admission_is_busy_at_once(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A server full of validations answers a further one at once as busy."""
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "waiting", 0)
    with isolation.admission(isolation.VALIDATION_BUDGET) as admitted:
        assert admitted
        response = client.post(
            "/api/validation/content", content=REPRESSILATOR_SBML.read_bytes()
        )
    # no waiting place is left, so the request could only wait for the held
    # child, which this test never frees: the answer is the proof of no wait
    assert response.status_code == 503
    assert response.headers["retry-after"] == "5"
    assert response.json() == {"entries": {}, "skipped": "busy"}


def test_busy_url_validation_does_not_lease_the_source(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    mock_model_download: Callable[[Path], list[str]],
) -> None:
    """Validation admission precedes looking up the exact retained source."""
    urls = mock_model_download(COMP_DELETION)
    url = "https://example.org/comp_deletion.xml"
    report = client.get("/api/url", params={"url": url})
    assert report.status_code == 200
    parameters = {"url": url, "snapshot": report.headers[SOURCE_HEADER]}
    leased: list[str] = []

    def lease(
        model_url: str, snapshot: str, variant: str
    ) -> contextlib.AbstractContextManager[Path]:
        leased.append(snapshot)
        return contextlib.nullcontext(COMP_DELETION)

    monkeypatch.setattr(api, "snapshot_path", lease)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "waiting", 0)
    with isolation.admission(isolation.VALIDATION_BUDGET) as admitted:
        assert admitted
        response = client.get("/api/validation/url", params=parameters)
    assert response.status_code == 503
    assert response.headers["retry-after"] == "5"
    assert response.json() == {"entries": {}, "skipped": "busy"}
    assert leased == []
    assert urls == [url]


def test_the_forkserver_is_started_with_the_api(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The children of the first validation do not wait for the forkserver."""
    started: list[bool] = []
    monkeypatch.setattr(isolation, "start_forkserver", lambda: started.append(True))
    with TestClient(api.api, raise_server_exceptions=False):
        assert started == [True]


def test_reports_are_answered_while_validations_are_saturated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Validations never hold a thread of the other endpoints.

    The threadpool of the other endpoints is one thread here, the one child is
    held by the test: two validations waiting for it leave the thread free for
    a report, and a third validation is busy at once. The two waiting ones get
    no child before their timeout and are busy as well.
    """
    from anyio import to_thread

    # The four requests in this test probe the independent server budgets.
    monkeypatch.setattr(source_clients, "concurrency", 4)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "waiting", 1)
    timeout = 3.0
    monkeypatch.setattr(isolation.VALIDATION_BUDGET, "timeout", timeout)
    content = REPRESSILATOR_SBML.read_bytes()

    async def one_thread() -> None:
        to_thread.current_default_thread_limiter().total_tokens = 1

    def validations_admitted() -> int:
        return isolation._admitted.get(isolation.VALIDATION_BUDGET.name, 0)

    semaphore = isolation._semaphore(isolation.VALIDATION_BUDGET)
    with (
        semaphore,
        TestClient(api.api, raise_server_exceptions=False) as local_client,
    ):
        assert local_client.portal is not None
        local_client.portal.call(one_thread)
        answers: list[Response] = []

        def validate() -> None:
            answers.append(
                local_client.post("/api/validation/content", content=content)
            )

        threads = [threading.Thread(target=validate) for _ in range(2)]
        for thread in threads:
            thread.start()
        try:
            waited = time.perf_counter()
            while validations_admitted() < 2 and time.perf_counter() - waited < 10:
                time.sleep(0.01)
            assert validations_admitted() == 2

            start = time.perf_counter()
            report = local_client.post("/api/content", content=content)
            busy = local_client.post("/api/validation/content", content=content)
            elapsed = time.perf_counter() - start
            _check_report(report.json())
            assert busy.status_code == 503
            assert busy.json() == {"entries": {}, "skipped": "busy"}
            # The report and the busy validation return before the queued validations time out.
            assert elapsed < timeout
        finally:
            for thread in threads:
                thread.join()
    assert len(answers) == 2
    for response in answers:
        assert response.status_code == 503
        assert response.json() == {"entries": {}, "skipped": "busy"}
