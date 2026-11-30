"""Canonical documentation URLs follow Pages project or custom-domain hosting."""

import pytest

from tools.site import configuration


@pytest.mark.parametrize(
    "site", ["https://matthiaskoenig.github.io/sbml4humans/", "https://sbml4humans.de/"]
)
def test_pages_canonical_url(site: str) -> None:
    """Use the Pages base for project and custom-domain deployments."""
    assert f'site_url = "{site}docs/"' in configuration(site)


@pytest.mark.parametrize(
    "site",
    [
        "http://example.org",
        "https://user:secret@example.org",
        "https://example.org/?x=1",
    ],
)
def test_refuse_invalid_canonical(site: str) -> None:
    """Refuse authenticated or insecure canonical URLs."""
    with pytest.raises(ValueError):
        configuration(site)
