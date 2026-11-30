"""Reject distributions which omit the generated standalone browser application."""

from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class CustomBuildHook(BuildHookInterface):
    """Require a complete portable template for distributable wheels and sdists."""

    def initialize(self, version: str, build_data: dict[str, Any]) -> None:
        """Fail early with an actionable message if the frontend was not built."""
        if version == "editable":
            return
        template = Path(self.root) / "sbml4humans/resources/portable.html"
        if not template.is_file():
            raise RuntimeError(
                "Build the portable application first: cd frontend && npm run build:package"
            )
        text = template.read_text(encoding="utf-8")
        if (
            text.count("__SBML4HUMANS_SOURCE__") != 1
            or 'id="sbml4humans-assets"' not in text
        ):
            raise RuntimeError("The portable application template is incomplete.")
