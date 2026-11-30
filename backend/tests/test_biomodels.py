"""Transport and bounds for the public BioModels discovery routes."""

from collections.abc import Callable

import httpx
import pytest
from fastapi.testclient import TestClient

from sbml4humans import api
from sbml4humans.biomodels import CACHE_SECONDS, MAX_RESPONSE_BYTES, BioModelsClient


ID = "BIOMD0000000012"
SUBMISSION = "MODEL6615351360"
BASE = "https://www.biomodels.org"


def client_with(
    monkeypatch: pytest.MonkeyPatch,
    handler: Callable[[httpx.Request], httpx.Response],
    clock: Callable[[], float] = lambda: 0.0,
) -> TestClient:
    """Use the production HTTP route with a controlled provider connection."""
    monkeypatch.setattr(
        api, "biomodels", BioModelsClient(httpx.MockTransport(handler), clock)
    )
    return TestClient(api.api, raise_server_exceptions=False)


def test_search_forwards_page_scope_and_literal_annotation_ids(
    monkeypatch: pytest.MonkeyPatch,
):
    """Search sends only documented parameters and retains the provider's order and count."""
    calls: list[httpx.Request] = []
    now = 0.0

    def upstream(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.url.host == "www.biomodels.org"
        assert request.url.path == "/search"
        assert (
            request.url.params["query"]
            == '(GO\\:0006919 10659856) AND curationstatus:"Non-curated"'
        )
        assert request.url.params["offset"] == "20"
        assert request.url.params["numResults"] == "20"
        assert request.url.params["format"] == "json"
        return httpx.Response(
            200,
            json={
                "matches": 45,
                "models": [
                    {
                        "id": SUBMISSION,
                        "name": " First model ",
                        "format": "SBML",
                        "url": "https://untrusted.invalid/",
                    },
                    {"id": "MODEL\\evil", "name": "invalid ID"},
                ],
            },
        )

    client = client_with(monkeypatch, upstream, lambda: now)
    params = {"q": "GO:0006919 PMID:10659856", "offset": 20, "curation": "non-curated"}
    first = client.get("/api/biomodels/search", params=params)
    assert first.status_code == 200, first.text
    assert first.json() == {
        "total": 45,
        "offset": 20,
        "pageSize": 20,
        "models": [
            {
                "id": SUBMISSION,
                "name": "First model",
                "format": "SBML",
                "url": f"{BASE}/{SUBMISSION}",
            }
        ],
    }
    assert client.get("/api/biomodels/search", params=params).json() == first.json()
    assert len(calls) == 1
    now = CACHE_SECONDS + 1
    assert client.get("/api/biomodels/search", params=params).json() == first.json()
    assert len(calls) == 2


def test_detail_validates_model_and_constructs_safe_file_routes(
    monkeypatch: pytest.MonkeyPatch,
):
    """A model preview includes curation, publication and annotations from the same ID."""

    def upstream(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == f"{BASE}/{ID}?format=json"
        return httpx.Response(
            200,
            json={
                "publicationId": ID,
                "submissionId": SUBMISSION,
                "name": " Repressilator ",
                "curationStatus": "CURATED",
                "description": "<notes><p>Model &amp; equations.</p><script>discard()</script><p>Terms of use</p></notes>",
                "format": {"name": "SBML", "version": "L2V3"},
                "publication": {
                    "type": "PubMed ID",
                    "accession": "10659856",
                    "title": "Article",
                    "year": 2000,
                },
                "modelLevelAnnotations": [
                    {
                        "resource": "GO",
                        "accession": "GO:0006919",
                        "name": "Apoptotic process",
                    },
                    {"resource": "GO", "accession": "GO:0006919", "name": "Duplicate"},
                ],
                "files": {
                    "main": [
                        {"name": "model + main.xml", "fileSize": "43901"},
                        {"name": "../../untrusted.xml", "fileSize": "1"},
                    ],
                    "additional": [{"name": "manifest.xml"}, {"name": "metadata.rdf"}],
                },
            },
        )

    client = client_with(monkeypatch, upstream)
    response = client.get(f"/api/biomodels/{ID.lower()}")
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["id"] == ID
    assert detail["curation"] == "curated"
    assert detail["description"] == "Model & equations."
    assert detail["formatVersion"] == "L2V3"
    assert detail["publication"]["url"] == "https://pubmed.ncbi.nlm.nih.gov/10659856/"
    assert detail["annotations"] == [
        {"resource": "GO", "accession": "GO:0006919", "name": "Apoptotic process"}
    ]
    download = f"{BASE}/model/download/{ID}"
    assert detail["files"] == [
        {
            "name": "model + main.xml",
            "format": "SBML",
            "url": f"{download}?filename=model+%2B+main.xml",
            "size": 43901,
        },
        {"name": "COMBINE archive", "format": "OMEX", "url": download, "size": None},
    ]


def test_non_curated_metadata_does_not_label_unrelated_xml_as_sbml(
    monkeypatch: pytest.MonkeyPatch,
):
    """A public MODEL ID can preview even when its files use unsupported formats."""
    client = client_with(
        monkeypatch,
        lambda _: httpx.Response(
            200,
            json={
                "submissionId": SUBMISSION,
                "curationStatus": "NON_CURATED",
                "format": {"name": "CellML"},
                "files": {"main": [{"name": "cell-model.xml"}]},
            },
        ),
    )
    response = client.get(f"/api/biomodels/{SUBMISSION}")
    assert response.status_code == 200
    assert response.json()["curation"] == "non-curated"
    assert response.json()["files"] == []


def test_invalid_input_never_goes_upstream(monkeypatch: pytest.MonkeyPatch):
    """Only public accession syntax and nonempty searches reach BioModels."""

    def bad_request(request: httpx.Request) -> httpx.Response:
        pytest.fail(f"unexpected provider request {request.url}")

    client = client_with(monkeypatch, bad_request)
    assert client.get("/api/biomodels/MODELbad").status_code == 422
    assert client.get("/api/biomodels/search", params={"q": "   "}).status_code == 422


@pytest.mark.parametrize(
    ("response", "status", "message"),
    [
        (httpx.Response(404), 404, "No public BioModels entry"),
        (httpx.Response(503), 503, "temporarily unavailable"),
        (
            httpx.Response(302, headers={"Location": "https://untrusted.invalid"}),
            503,
            "temporarily unavailable",
        ),
        (httpx.Response(200, content=b"<html>"), 503, "unreadable model metadata"),
        (
            httpx.Response(200, json={"submissionId": ["untrusted"]}),
            503,
            "different model",
        ),
        (
            httpx.Response(200, content=b"x" * (MAX_RESPONSE_BYTES + 1)),
            503,
            "exceeded the size limit",
        ),
    ],
)
def test_biomodels_errors_are_actionable(
    monkeypatch: pytest.MonkeyPatch, response: httpx.Response, status: int, message: str
):
    """Unknown IDs, upstream outages, unexpected redirects and large responses stay distinct."""
    client = client_with(monkeypatch, lambda _: response)
    result = client.get(f"/api/biomodels/{ID}")
    assert result.status_code == status
    assert message in result.json()["errors"][0]
    assert result.json()["info"] == {}
    assert result.headers["cache-control"] == "no-store"
