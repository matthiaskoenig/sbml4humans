"""Complete Antimony model exports and confined companion resolution."""

import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import antimony
import pytest

from sbml4humans.antimony_report import _companion, convert
from sbml4humans.report import ode_for_path
from sbml4humans.resources import EXAMPLES_DIR, REPRESSILATOR_SBML


@pytest.mark.parametrize(
    "path", [REPRESSILATOR_SBML, EXAMPLES_DIR / "constraint_event.xml"]
)
def test_antimony_roundtrip_preserves_model_constructs(path: Path) -> None:
    """Reactions, rules, events, functions and units survive the complete-model conversion."""
    exported = ode_for_path(path, "antimony", trusted=True)
    assert exported.filename.endswith(".ant")
    antimony.clearPreviousLoads()
    try:
        assert antimony.loadAntimonyString(exported.content) >= 0
        result = ET.fromstring(antimony.getSBMLString(antimony.getMainModuleName()))
        original = ET.fromstring(path.read_bytes())
        # Antimony can fold named units into SBML builtin units on roundtrip.
        assert len(re.findall(r"^\s*unit\s", exported.content, re.MULTILINE)) >= len(
            original.findall(".//{*}unitDefinition")
        )
        for tag in [
            "reaction",
            "assignmentRule",
            "rateRule",
            "event",
            "functionDefinition",
        ]:
            assert len(result.findall(f".//{{*}}{tag}")) >= len(
                original.findall(f".//{{*}}{tag}")
            ), tag
    finally:
        antimony.clearPreviousLoads()
        antimony.freeAll()


@pytest.mark.parametrize(
    "source",
    [
        "https://example.org/model.xml",
        "file:///etc/passwd",
        "../../outside.xml",
        "%2Fetc/passwd",
        "child.xml?secret=1",
        "child.xml#fragment",
        r"..\outside.xml",
    ],
)
def test_converter_refuses_unadmitted_resource_access(
    source: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The converter never starts with a network or filesystem fallback reference."""
    calls: list[str] = []
    monkeypatch.setattr(antimony, "loadSBMLFile", lambda path: calls.append(path))
    xml = f'<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" xmlns:comp="http://www.sbml.org/sbml/level3/version1/comp/version1"><model id="m"/><comp:listOfExternalModelDefinitions><comp:externalModelDefinition comp:id="child" comp:source="{source}"/></comp:listOfExternalModelDefinitions></sbml>'
    with pytest.raises(ValueError):
        convert(
            json.dumps(
                {
                    "location": "./model.xml",
                    "documents": [{"location": "./model.xml", "xml": xml}],
                }
            )
        )
    assert not calls


def test_companion_normalization() -> None:
    """Only an admitted relative document can be rebound to a private converter file."""
    assert _companion("./models/body.xml", "../liver.xml") == "./liver.xml"
    assert _companion("./models/body.xml", "liver.xml") == "./models/liver.xml"


def test_admitted_external_companion_retains_its_module() -> None:
    """Valid admitted external models keep their hierarchy with no resolver fallback."""
    child = '<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" level="3" version="2"><model id="child"><listOfParameters><parameter id="k" value="1" constant="true"/></listOfParameters></model></sbml>'
    parent = '<sbml xmlns="http://www.sbml.org/sbml/level3/version2/core" xmlns:comp="http://www.sbml.org/sbml/level3/version1/comp/version1" level="3" version="2" comp:required="true"><model id="body"><comp:listOfSubmodels><comp:submodel comp:id="tissue" comp:modelRef="external"/></comp:listOfSubmodels></model><comp:listOfExternalModelDefinitions><comp:externalModelDefinition comp:id="external" comp:source="child.xml" comp:modelRef="child"/></comp:listOfExternalModelDefinitions></sbml>'
    result = convert(
        json.dumps(
            {
                "location": "./models/body.xml",
                "documents": [
                    {"location": "./models/body.xml", "xml": parent},
                    {"location": "./models/child.xml", "xml": child},
                ],
            }
        )
    )
    assert "model external()" in result
    assert "tissue: external();" in result
    assert "k = 1;" in result
