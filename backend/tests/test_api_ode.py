"""The downloads of the ODE system of a model, `/api/ode/...`."""

import gzip
import logging
import os
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response

from sbml4humans import isolation, limits, report
from sbml4humans.limits import ContentTooLargeError
from sbml4humans.report import (
    OdeFile,
    ReportInterruptedError,
    ode_for_bytes,
    ode_for_path,
)
from sbml4humans.resources import EXAMPLES_DIR, OMEX_ICGMODEL, REPRESSILATOR_SBML
from sbml4humans.sourcecache import SOURCE_HEADER


EXAMPLE = "BIOMD0000000012"
# the latex document of that model, which the example and the repressilator of
# the endpoints of a request are both written as
LATEX_FILE = f"{EXAMPLE}.tex"
LATEX_CONTENT = r"\begin{document}"


def _check_download(response: Response, filename: str, contains: str) -> None:
    """The response is a file of the system, an attachment."""
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert (
        response.headers["content-disposition"] == f'attachment; filename="{filename}"'
    )
    assert contains in response.text


def _check_error(response: Response, status: int, message: str) -> None:
    """An export failure is redacted JSON rather than a downloadable attachment."""
    assert response.status_code == status
    assert response.json() == {"errors": [message], "warnings": [], "info": {}}
    assert "content-disposition" not in response.headers
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    ("fmt", "filename", "contains"),
    [
        ("antimony", "BIOMD0000000012.ant", "model *BIOMD0000000012()"),
        ("python", "BIOMD0000000012.py", "def f_dxdt("),
        ("diffrax", "BIOMD0000000012.py", "import jax"),
        ("julia", "BIOMD0000000012.jl", "function"),
        ("r", "BIOMD0000000012.R", "function("),
        ("latex", "BIOMD0000000012.tex", r"\begin{document}"),
        ("typst", "BIOMD0000000012.typ", "#set"),
        ("markdown", "BIOMD0000000012.md", "$$"),
    ],
)
def test_ode_of_example(
    client: TestClient, fmt: str, filename: str, contains: str
) -> None:
    """Every format of the system of an example."""
    response = client.get(f"/api/ode/examples/{EXAMPLE}", params={"format": fmt})
    _check_download(response, filename, contains)


def test_ode_of_example_archive_entries(client: TestClient) -> None:
    """The default and explicit locations share one archive but export distinct models."""
    url = "/api/ode/examples/icg_model"
    master = client.get(url, params={"format": "python"})
    _check_download(master, "icg_body.py", "def f_dxdt(")

    liver_params = {"format": "python", "location": "./models/icg_liver.xml"}
    liver = client.get(url, params=liver_params)
    _check_download(liver, "icg_liver.py", "def f_dxdt(")
    assert liver.content != master.content

    body = client.get(
        url, params={"format": "python", "location": "./models/icg_body_flat.xml"}
    )
    assert body.content == master.content
    assert client.get(url, params=liver_params).content == liver.content

    missing = "./models/not-present.xml"
    _check_error(
        client.get(url, params={"format": "python", "location": missing}),
        422,
        "The source or request is invalid.",
    )


def test_ode_of_curated_example_with_report_location(client: TestClient) -> None:
    """An explicit report location keeps the curated example's underlying archive selection."""
    entries = client.get(f"/api/examples/{EXAMPLE}").json()["reports"]
    assert len(entries) == 1
    location = next(iter(entries))
    url = f"/api/ode/examples/{EXAMPLE}"
    default = client.get(url, params={"format": "python"})
    selected = client.get(url, params={"format": "python", "location": location})
    _check_download(selected, f"{EXAMPLE}.py", "def f_dxdt(")
    assert selected.content == default.content


def test_ode_of_file(client: TestClient) -> None:
    """An uploaded file."""
    response = client.post(
        "/api/ode/file",
        params={"format": "python"},
        files={"source": ("model.xml", REPRESSILATOR_SBML.read_bytes())},
    )
    _check_download(response, "BIOMD0000000012.py", "def f_dxdt(")


def test_ode_of_content(client: TestClient) -> None:
    """Pasted content."""
    response = client.post(
        "/api/ode/content",
        params={"format": "markdown"},
        content=REPRESSILATOR_SBML.read_bytes(),
    )
    _check_download(response, "BIOMD0000000012.md", "$$")


def test_ode_of_url(
    client: TestClient, mock_model_download: Callable[[Path], list[str]]
) -> None:
    """The export uses the URL report's retained source without downloading again."""
    urls = mock_model_download(REPRESSILATOR_SBML)
    url = "https://example.org/model.xml"
    report = client.get("/api/url", params={"url": url})
    assert report.status_code == 200
    response = client.get(
        "/api/ode/url",
        params={"url": url, "format": "r", "snapshot": report.headers[SOURCE_HEADER]},
    )
    assert urls == [url]
    _check_download(response, "BIOMD0000000012.R", "function(")


def test_ode_of_upload(client: TestClient) -> None:
    """An upload of another tool."""
    upload = client.post(
        "/api/upload", files={"source": ("model.xml", REPRESSILATOR_SBML.read_bytes())}
    ).json()
    response = client.get(f"/api/ode/upload/{upload['id']}", params={"format": "julia"})
    _check_download(response, "BIOMD0000000012.jl", "function")


def test_ode_of_archive_entry(client: TestClient) -> None:
    """The entry of an archive is chosen by its location."""
    response = client.post(
        "/api/ode/file",
        params={"format": "python", "location": "./models/icg_body_flat.xml"},
        files={"source": ("model.omex", OMEX_ICGMODEL.read_bytes())},
    )
    assert response.status_code == 200
    assert response.headers["content-disposition"].endswith('.py"')


def test_ode_of_unknown_location(client: TestClient) -> None:
    """A location which is no SBML entry is an error."""
    response = client.post(
        "/api/ode/file",
        params={"format": "python", "location": "./missing.xml"},
        files={"source": ("model.omex", OMEX_ICGMODEL.read_bytes())},
    )
    _check_error(response, 422, "The source or request is invalid.")


def test_ode_of_unknown_format(client: TestClient) -> None:
    """A format sbmlsim-core does not write is an error."""
    response = client.get(f"/api/ode/examples/{EXAMPLE}", params={"format": "pdf"})
    _check_error(response, 422, "The source or request is invalid.")


def test_ode_of_unsupported_model(client: TestClient) -> None:
    """Code of a model with an algebraic rule is refused by sbmlsim-core, an error."""
    response = client.post(
        "/api/ode/content",
        params={"format": "python"},
        content=(EXAMPLES_DIR / "algebraic_rule.xml").read_bytes(),
    )
    _check_error(response, 422, "The source or request is invalid.")


def test_implicit_math_keeps_residuals_and_delays(client: TestClient) -> None:
    """The native report retains the complete mixed DAE/DDE Math system."""
    source = (Path(__file__).parent / "data/implicit-math.xml").read_bytes()
    response = client.post("/api/content", content=source)
    assert response.status_code == 200
    entry = next(iter(response.json()["reports"].values()))["report"]
    assert entry["odeError"] is None
    system = entry["odeSystem"]
    assert len(system["odes"]) == 2
    assert system["algebraic"][0]["lhs"] == "0"
    assert system["algebraic"][0]["variable"] == (
        "implicit/AlgebraicRule:algebraicRule.0"
    )
    assert r"\operatorname{delay}" in system["odes"][0]["lines"][0]
    assert not system["unsupported"]
    assert {item["kind"] for item in system["exportWarnings"]} == {
        "algebraic rule",
        "delay",
    }


@pytest.mark.parametrize("fmt", ["markdown", "typst", "latex"])
def test_implicit_math_document_exports(client: TestClient, fmt: str) -> None:
    """Document exports include algebraic rules, delays and ordinary equations."""
    response = client.post(
        "/api/ode/content",
        params={"format": fmt},
        content=(Path(__file__).parent / "data/implicit-math.xml").read_bytes(),
    )
    assert response.status_code == 200
    assert "Algebraic rules" in response.text
    assert "delay" in response.text
    assert "Unsupported constructs" not in response.text


@pytest.mark.parametrize("fmt", ["python", "diffrax", "julia", "r"])
def test_implicit_math_executable_exports_refuse_partial_models(
    client: TestClient, fmt: str
) -> None:
    """An executable export cannot silently discard constraints or history."""
    response = client.post(
        "/api/ode/content",
        params={"format": fmt},
        content=(Path(__file__).parent / "data/implicit-math.xml").read_bytes(),
    )
    _check_error(response, 422, "The source or request is invalid.")


def test_cellml_report_validation_and_export_share_the_converted_model(
    client: TestClient,
) -> None:
    """Native CellML import keeps its provenance through reports and exports."""
    source = (Path(__file__).parent / "data/decay.cellml").read_bytes()
    response = client.post("/api/content", content=source)
    assert response.status_code == 200
    data = response.json()
    conversion = data["conversions"]["./model.xml"]
    assert conversion == {
        "sourceFormat": "CellML",
        "sourceVersion": "2.0",
        "converter": "sbml2cellml 0.6.0",
        "warnings": [],
    }
    assert data["manifest"]["entries"][-1]["format"].endswith("/cellml")
    system = data["reports"]["./model.xml"]["report"]["odeSystem"]
    assert len(system["odes"]) == 1
    validation = client.post("/api/validation/content", content=source)
    assert validation.status_code == 200
    assert "./model.xml" in validation.json()["entries"]
    code = client.post("/api/ode/content", params={"format": "python"}, content=source)
    _check_download(code, "decay.py", "def f_dxdt(")


def test_ode_of_a_model_beyond_the_expanded_size(
    client: TestClient, fan_out_document: Callable[..., bytes]
) -> None:
    """A document whose comp submodels expand beyond the budget is an error.

    The download flattens the model as the report does. The API reports a
    rejected source without including the native exception.
    """
    response = client.post(
        "/api/ode/content",
        params={"format": "python"},
        content=fan_out_document(5),
    )
    _check_error(response, 422, "The source or request is invalid.")


def test_ode_routes_are_documented(client: TestClient) -> None:
    """The routes of the downloads are part of the schema of the api."""
    paths = client.get("/openapi.json").json()["paths"]
    for path in [
        "/api/ode/examples/{example_id}",
        "/api/ode/file",
        "/api/ode/url",
        "/api/ode/content",
        "/api/ode/upload/{upload_id}",
    ]:
        assert path in paths


def test_ode_filename_is_readable_across_origins(client: TestClient) -> None:
    """A page of another origin reads the name of the file, CORS exposes it."""
    response = client.get(
        f"/api/ode/examples/{EXAMPLE}",
        params={"format": "python"},
        headers={"Origin": "https://example.org"},
    )
    assert (
        "content-disposition"
        in response.headers["access-control-expose-headers"].lower()
    )


# -------------------------------------------------------------------------------------
# the ODE file of an untrusted source, which a child process writes
# -------------------------------------------------------------------------------------
def _crashing_child(job: report.OdeJob) -> Iterator[tuple[str, OdeFile]]:
    """End the child process before it writes the file, as a document of libsbml can.

    `multiprocessing` pickles the function of a child by its name, so the child
    imports this module and runs this replacement of `report.ode_source`.
    """
    os._exit(1)


def test_the_ode_file_of_untrusted_content_runs_in_a_child(
    spy_children: list[int],
) -> None:
    """Nothing of an untrusted source is read in the process of the server."""
    ode = ode_for_bytes(REPRESSILATOR_SBML.read_bytes(), "latex")
    assert LATEX_CONTENT in ode.content
    assert ode.filename == LATEX_FILE
    assert len(spy_children) == 1


def test_every_ode_download_runs_in_a_child(
    client: TestClient,
    mock_model_download: Callable[[Path], list[str]],
    spy_children: list[int],
) -> None:
    """Content, file, url and upload each write their file in a child process."""
    content = REPRESSILATOR_SBML.read_bytes()
    urls = mock_model_download(REPRESSILATOR_SBML)
    url = "https://example.org/model.xml"
    report = client.get("/api/url", params={"url": url})
    assert report.status_code == 200
    upload_id = client.post(
        "/api/upload", files={"source": ("model.xml", content)}
    ).json()["id"]
    # Creating the URL and upload reports already ran in children.
    vetted = len(spy_children)
    responses = [
        client.post("/api/ode/content", params={"format": "latex"}, content=content),
        client.post(
            "/api/ode/file",
            params={"format": "latex"},
            files={"source": ("model.xml", content)},
        ),
        client.get(
            "/api/ode/url",
            params={
                "url": url,
                "snapshot": report.headers[SOURCE_HEADER],
                "format": "latex",
            },
        ),
        client.get(f"/api/ode/upload/{upload_id}", params={"format": "latex"}),
    ]
    for response in responses:
        _check_download(response, LATEX_FILE, LATEX_CONTENT)
    assert len(spy_children) == vetted + len(responses)
    assert urls == [url]


def test_the_ode_file_of_an_example_forks_no_child(
    client: TestClient, spy_children: list[int]
) -> None:
    """A warmed example export is returned without starting another child."""
    path = f"/api/ode/examples/{EXAMPLE}"
    parameters = {"format": "latex"}
    _check_download(client.get(path, params=parameters), LATEX_FILE, LATEX_CONTENT)
    children = len(spy_children)
    _check_download(client.get(path, params=parameters), LATEX_FILE, LATEX_CONTENT)
    assert len(spy_children) == children


def test_an_ode_file_whose_child_crashes_is_an_error_body(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A document which ends the process which reads it is an error of its request.

    The sentence names the file the client asked for and no report.
    """
    monkeypatch.setattr(report, "ode_source", _crashing_child)
    response = client.post(
        "/api/ode/content",
        params={"format": "latex"},
        content=REPRESSILATOR_SBML.read_bytes(),
    )
    _check_error(
        response,
        422,
        "The document could not be written as an ODE system: the process which "
        "read it ended unexpectedly.",
    )


def _delayed_ode(job: report.OdeJob) -> Iterator[tuple[str, OdeFile]]:
    """Keep an actual isolated export busy independently of generator speed."""
    time.sleep(20)
    yield from report.ode_source(job)


def test_an_ode_file_which_times_out_is_an_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A file beyond the timeout of the report budget is an error the client reads."""
    monkeypatch.setattr(isolation, "MIN_CHILD_TIME", 0.1)
    monkeypatch.setattr(isolation.REPORT_BUDGET, "timeout", 1.0)
    monkeypatch.setattr(report, "ode_source", _delayed_ode)
    with pytest.raises(
        ReportInterruptedError,
        match="The ODE system took longer than the 1 seconds an ODE system may take",
    ) as raised:
        ode_for_bytes(REPRESSILATOR_SBML.read_bytes(), "latex")
    assert raised.value.interruption == "timeout"
    assert raised.value.work == "ode system"


def test_an_ode_file_beyond_the_admission_is_busy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A download shares the admission of the reports, and is busy with them.

    The sentence of a busy server names no report either: the server is busy
    with the work of other requests, reports and downloads alike.
    """
    monkeypatch.setattr(isolation.REPORT_BUDGET, "concurrency", 1)
    monkeypatch.setattr(isolation.REPORT_BUDGET, "waiting", 0)
    with isolation.admission(isolation.REPORT_BUDGET) as admitted:
        assert admitted
        response = client.post(
            "/api/ode/content",
            params={"format": "latex"},
            content=REPRESSILATOR_SBML.read_bytes(),
        )
    _check_error(
        response, 503, "The server is busy with other requests, try again in a moment."
    )
    assert response.headers["retry-after"] == "5"


def test_an_ode_file_which_fails_logs_its_time(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The time of a file is logged also when it raised, which a reader wants most."""
    content = b'<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"/>'
    with (
        caplog.at_level(logging.INFO, logger="sbml4humans.report"),
        pytest.raises(ValueError, match="No SBML model"),
    ):
        ode_for_bytes(content, "latex")
    assert f"ode system (latex) of {len(content)} bytes in " in caplog.text


def test_the_limits_of_the_server_reach_the_child_of_an_ode_file(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A child writes the file within the limits of its server, which it is given."""
    monkeypatch.setattr(limits, "MAX_CONTENT_SIZE", 1024)
    with pytest.raises(ContentTooLargeError, match="1024 bytes"):
        ode_for_bytes(gzip.compress(b" " * 4096), "latex")


def test_code_is_the_ode_system_without_simulator() -> None:
    """The code of a download holds the ODE system, `simulator` adds the integrator."""
    plain = ode_for_path(REPRESSILATOR_SBML, "python")
    assert "def f_dxdt(" in plain.content
    assert "def simulate(" not in plain.content
    full = ode_for_path(REPRESSILATOR_SBML, "python", simulator=True)
    assert "def simulate(" in full.content
    document = ode_for_path(REPRESSILATOR_SBML, "latex")
    assert r"\begin{document}" in document.content


def test_export_preserves_the_original_double_precision(client: TestClient) -> None:
    """An export must not round source values through a libSBML XML serialization."""
    source = b"""<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="precise"><listOfParameters><parameter id="p" constant="false" value="1.2345678901234567"/></listOfParameters><listOfRules><rateRule variable="p"><math xmlns="http://www.w3.org/1998/Math/MathML"><cn type="real">1.2345678901234567</cn></math></rateRule></listOfRules></model></sbml>"""
    response = client.post(
        "/api/ode/content?format=python",
        content=source,
        headers={"Content-Type": "application/xml"},
    )
    assert response.status_code == 200
    assert "1.2345678901234567" in response.text
    assert "1.23456789012346" not in response.text


@pytest.mark.parametrize(
    "fmt", ["math", "python", "markdown", "typst", "latex", "antimony"]
)
def test_exports_use_selected_canonical_model(client: TestClient, fmt: str) -> None:
    """A definition exports its own dynamics, never its parent or sibling instances."""
    source = (Path(__file__).parent / "data/standard_comp.xml").read_bytes()
    response = client.post(
        "/api/ode/content",
        params={"format": fmt, "model": "standard_decay/Model:standard_decay"},
        content=source,
    )
    assert response.status_code == 200, response.text
    if fmt == "math":
        math = response.json()
        assert math["modelPk"] == "standard_decay/Model:standard_decay"
        assert math["odeError"] is None
        assert len(math["odeSystem"]["odes"]) == 1
        assert math["odeSystem"]["odes"][0]["variable"] == "standard_decay/Parameter:x"
    else:
        assert "standard_decay" in response.headers["content-disposition"]
        assert "clock_scale" not in response.text
        assert "instance_a" not in response.text
        assert "standard_nested" not in response.text


def test_unknown_model_never_exports_the_parent(client: TestClient) -> None:
    """A wrong canonical key cannot silently change export scope."""
    source = (Path(__file__).parent / "data/standard_comp.xml").read_bytes()
    for fmt in ("math", "python", "antimony"):
        result = client.post(
            "/api/ode/content",
            params={"format": fmt, "model": "not-a-model"},
            content=source,
        )
        _check_error(result, 422, "The source or request is invalid.")
