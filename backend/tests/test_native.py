"""Independent wire fixtures and the mandatory Rust backend contract."""

import copy
import gzip
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from pydantic import BaseModel

from sbml4humans import isolation, limits, native, report
from sbml4humans.examples import load_examples
from sbml4humans.model import SBase
from sbml4humans.resources import RESOURCES_DIR


REFERENCE = json.loads(
    (Path(__file__).parent / "fixtures/rust-contract.json").read_text()
)
SOURCES = REFERENCE["sources"]


def test_validation_admission_rejects_dtd_before_creating_a_session(
    tmp_path: Path,
) -> None:
    """A future core update must preserve the DTD boundary cited by the security review."""
    source = tmp_path / "with-dtd.xml"
    source.write_text(
        '<!DOCTYPE sbml [<!ENTITY label "example">]><sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="test" name="&label;"/></sbml>'
    )
    with pytest.raises(ValueError, match=r"(?i)dtd"):
        native.validation_source(
            source, limits.ContentLimits.current(), limits.MAX_EXPANDED_ELEMENTS
        )


def normalized(response: BaseModel) -> dict:
    """Compare the legacy wire fields; new Math and conversion fields have dedicated tests."""
    value = json.loads(response.model_dump_json(by_alias=True))
    value["uid"] = ""
    assert value.pop("conversions", {}) == {}
    for entry in value["reports"].values():
        entry["debug"]["jsonReportTime"] = ""
        if system := entry["report"]["odeSystem"]:
            system.pop("expansionPlan", None)
            system.pop("algebraic", None)
            # The legacy renderer classified DAE/DDE constructs as omissions. Their new
            # rendering and export-only warnings are tested independently in test_api_ode.
            system["unsupported"] = (
                system.pop("exportWarnings", []) + system["unsupported"]
            )
    return value


@pytest.mark.parametrize("source", SOURCES, ids=lambda source: source["path"])
def test_reports_match_the_independent_reference(source: dict) -> None:
    """Every wire field, equation and graph survives removing the old implementation."""
    path = RESOURCES_DIR / source["path"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == source["sha256"]
    expected = copy.deepcopy(source["report"])
    if source["path"] == "examples/validation.xml":
        # This intentionally invalid fixture constrains already determined quantities. The
        # old renderer skipped its residual; the new structural analysis explains the conflict.
        expected["reports"]["./validation.xml"]["report"]["odeSystem"][
            "unsupported"
        ].append({"kind": "algebraic variable matching", "element": None})
    assert normalized(report.report_for_path(path, trusted=True)) == expected


@pytest.mark.parametrize("source", SOURCES, ids=lambda source: source["path"])
def test_validation_matches_every_independent_diagnostic(source: dict) -> None:
    """Keep issue ordering, text, severity, rule numbers, positions and primary keys."""
    actual = report.validation_for_path(RESOURCES_DIR / source["path"], trusted=True)
    assert actual.model_dump(mode="json", by_alias=True) == source["validation"]


@pytest.mark.parametrize(
    "expected",
    REFERENCE["exports"],
    ids=lambda expected: expected["path"] + ":" + expected["format"],
)
def test_every_ode_format_matches_the_independent_reference(expected: dict) -> None:
    """Generated bodies match independent fixtures; the banner follows the dependency pin."""
    actual = report.ode_for_path(
        RESOURCES_DIR / expected["path"], expected["format"], trusted=True
    )
    assert actual.filename == expected["filename"]
    # The dependency pin advances the generator banner; keep all other bytes
    # checked against the independently captured fixture.
    expected_content = expected["content"].replace(
        "sbmlsim-core 0.36.0", "sbmlsim-core 0.51.0", 1
    )
    assert actual.content == expected_content


def test_all_example_metadata_matches_the_independent_reference() -> None:
    """Metadata uses Rust's lightweight reader, preserving the existing example API."""
    actual = {
        key: value.model_dump(mode="json", exclude={"file"})
        for key, value in load_examples().items()
    }
    assert actual == REFERENCE["examples"]


def objects(value: object):
    """Walk typed report objects independently of the Rust graph builder."""
    if isinstance(value, SBase):
        yield value
    if isinstance(value, BaseModel):
        for field in type(value).model_fields:
            yield from objects(getattr(value, field))
    elif isinstance(value, dict):
        for item in value.values():
            yield from objects(item)
    elif isinstance(value, list):
        for item in value:
            yield from objects(item)


@pytest.mark.parametrize("source", SOURCES, ids=lambda source: source["path"])
def test_complete_graph_contains_every_reported_object(source: dict) -> None:
    """Sidebar objects and complete graph nodes keep the same unique identities."""
    response = report.report_for_path(RESOURCES_DIR / source["path"], trusted=True)
    for entry in response.reports.values():
        keys = [item.pk for item in objects(entry.report)]
        assert len(keys) == len(set(keys))
        assert set(keys) == set(entry.report.link_graph.nodes)


@pytest.mark.parametrize("setting", ["python", "auto", "unknown"])
def test_removed_parser_setting_cannot_change_the_native_runtime(
    setting: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The retired setting has no code path; Rust provenance remains mandatory."""
    native._reader.cache_clear()
    monkeypatch.setenv("SBML4HUMANS_PARSER", setting)
    try:
        assert native._reader().HOST_CONTRACT == "host/1"
    finally:
        native._reader.cache_clear()


def test_missing_native_runtime_never_falls_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A broken install reports an actionable installation error."""
    native._reader.cache_clear()
    monkeypatch.setattr(
        native.importlib,
        "import_module",
        Mock(side_effect=ImportError("missing native runtime")),
    )
    try:
        with pytest.raises(RuntimeError, match="Reinstall"):
            native._reader()
    finally:
        native._reader.cache_clear()


def test_mismatched_native_runtime_never_loads(monkeypatch: pytest.MonkeyPatch) -> None:
    """Native code and browser reports must come from the exact application pin."""
    native._reader.cache_clear()
    monkeypatch.setattr(
        native.importlib,
        "import_module",
        Mock(return_value=SimpleNamespace(SOURCE_REVISION="old")),
    )
    try:
        with pytest.raises(RuntimeError, match="does not match"):
            native._reader()
    finally:
        native._reader.cache_clear()


def test_compressed_reports_do_not_rebuild_json_in_python(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The worker receives final compressed bytes and a small diagnostic list."""
    native._reader()
    monkeypatch.setattr(
        native.json,
        "loads",
        Mock(side_effect=AssertionError("Python decoded a report")),
    )
    path = RESOURCES_DIR / "examples/validation.xml"
    compressed = native.report_json(
        path, limits.ContentLimits.current(), 10000, gzip=True
    )
    assert gzip.decompress(compressed).startswith(b"{")


@pytest.mark.parametrize(
    "contract", [None, "equation-expansion/2", "equation-expansion/1"]
)
def test_equation_expansion_is_requested_only_from_a_matching_runtime(
    contract: str | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Keep older pinned runtimes callable while opting in to the reviewed contract."""
    core = SimpleNamespace(report_path=Mock(return_value=(b"{}", [])))
    if contract is not None:
        core.EQUATION_EXPANSION_CONTRACT = contract
    monkeypatch.setattr(native, "_reader", Mock(return_value=core))
    content = native.report_json(
        Path("model.xml"), limits.ContentLimits.current(), 10000, trusted=True
    )
    assert content == b"{}"
    options = core.report_path.call_args.kwargs
    if contract == "equation-expansion/1":
        assert options["include_expansion_plan"] is True
    else:
        assert "include_expansion_plan" not in options


def test_pinned_runtime_supplies_a_source_linked_expansion_plan() -> None:
    """Native reports carry the same source identities used by the browser expansion worker."""
    assert (
        getattr(native._reader(), "EQUATION_EXPANSION_CONTRACT", None)
        == "equation-expansion/1"
    )
    response = report.report_for_path(
        RESOURCES_DIR / "examples/linear_chain.xml", trusted=True
    )
    for entry in response.reports.values():
        system = entry.report.ode_system
        assert system is not None and system.expansion_plan is not None
        plan = json.loads(system.expansion_plan)
        assert len(plan["odes"]) == len(system.odes)
        assert len(plan["reactions"]) == len(system.reactions)
        assert plan["symbols"]
        for markup in plan["symbols"].values():
            symbol = re.search(r"\\htmlData\{pk=([^}]+)\}", markup)
            assert symbol is not None
            assert symbol.group(1) in entry.report.link_graph.nodes


def test_api_imports_no_python_sbml_engines() -> None:
    """The server and its source pipeline no longer initialize removed numeric/XML stacks."""
    code = "import sys; import sbml4humans.api; forbidden={'libsbml','lxml','numpy','pint','sbmlsim_core'}; assert not (forbidden & set(sys.modules)), forbidden & set(sys.modules)"
    subprocess.run([sys.executable, "-c", code], check=True, timeout=30)


@pytest.mark.skipif(
    sys.platform != "linux", reason="requires Linux address-space limits"
)
def test_native_source_allocation_failure_keeps_the_memory_status(
    tmp_path: Path,
) -> None:
    """Exercise the actual Rust allocator termination and its worker status."""
    path = tmp_path / "large.xml"
    with path.open("w") as stream:
        stream.write(
            '<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="m"><listOfParameters>'
        )
        for index in range(100000):
            stream.write(f'<parameter id="p{index}" value="1" constant="true"/>')
        stream.write("</listOfParameters></model></sbml>")
    code = """
import resource, sys
from pathlib import Path
from sbml4humans import native
core = native._reader()
resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
size = int(next(line.split()[1] for line in Path('/proc/self/status').read_text().splitlines() if line.startswith('VmSize:'))) * 1024
resource.setrlimit(resource.RLIMIT_AS, (size + 16 * 1024 * 1024,) * 2)
core.validation_source(sys.argv[1], trusted=False, max_expanded_elements=10000, limits={})
"""
    result = subprocess.run(
        [sys.executable, "-c", code, str(path)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode != 0
    assert (
        isolation._abnormal_end(result.returncode, result.stderr, "validation")
        == "memory"
    )
