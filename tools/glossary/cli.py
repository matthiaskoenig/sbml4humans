"""Write and check the glossary outputs."""

import json
import sys
from collections.abc import Callable
from pathlib import Path

from . import config
from .anchors import ReferenceAnchors
from .config import DETAILS_PATH, GLOSSARY_DIR, JSON_PATH, REFERENCE_DIR
from .details import render_details, render_json
from .model import GlossaryError
from .pages import reference_pages
from .validation import Glossary


def _files(glossary: Glossary) -> dict[Path, str]:
    """Every generated file with its content, relative to the repository root."""
    reference = ReferenceAnchors(glossary)
    files: dict[Path, str] = {
        JSON_PATH: json.dumps(render_json(glossary), indent=2, ensure_ascii=False)
        + "\n",
        DETAILS_PATH: json.dumps(
            render_details(glossary, reference=reference), indent=2, ensure_ascii=False
        )
        + "\n",
    }
    for name, page in reference_pages(glossary, reference=reference).items():
        files[REFERENCE_DIR / name] = page
    return files


def write(glossary: Glossary, root: Path) -> list[Path]:
    """Write the json and the reference pages below the root.

    Args:
        glossary: the glossary to render.
        root: the repository root, or a temporary directory for the check.

    Returns:
        The written files, relative to the root.
    """
    files = _files(glossary)
    for relative, content in files.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    return sorted(files)


def check(root: Path, glossary: Glossary | None = None) -> None:
    """Check that the committed files are the files the glossary generates.

    Args:
        root: the repository root.
        glossary: the glossary, read from `root` when it is not given.

    Raises:
        GlossaryError: with the list of the files which are not current.
    """
    glossary = glossary or Glossary.from_directory(root / GLOSSARY_DIR)
    files = _files(glossary)
    stale = [
        str(relative)
        for relative, content in sorted(files.items())
        if not (root / relative).is_file()
        or (root / relative).read_text(encoding="utf-8") != content
    ]
    generated = {root / relative for relative in files}
    stale += [
        str(page.relative_to(root))
        for page in sorted((root / REFERENCE_DIR).glob("*.md"))
        if page not in generated
    ]
    if stale:
        raise GlossaryError(
            "\n".join(
                [
                    "the generated files are not current, run "
                    "`uv run --project python python -m tools.glossary`:",
                    *stale,
                ]
            )
        )


def main(argv: list[str]) -> int:
    """Write the generated files, or check that they are current.

    Args:
        argv: the command line, `--check` checks instead of writing.

    Returns:
        The exit code, 1 when a file is stale or an explanation is missing.
    """
    root = config.REPO_ROOT
    try:
        glossary = Glossary.from_directory(root / GLOSSARY_DIR)
    except GlossaryError as error:
        print(error, file=sys.stderr)
        return 1

    if "--check" in argv[1:]:
        checks: tuple[Callable[[], None], ...] = (
            lambda: check(root, glossary),
            lambda: glossary.validate_coverage(root),
            lambda: glossary.validate_labels(),
            lambda: glossary.validate_technical(),
            lambda: glossary.validate_types(),
            lambda: glossary.validate_required(),
            lambda: glossary.validate_links(root),
            lambda: glossary.validate_navigation(root),
        )
        problems: list[str] = []
        for validate in checks:
            try:
                validate()
            except GlossaryError as error:
                problems.append(str(error))
        if problems:
            print("\n\n".join(problems), file=sys.stderr)
            return 1
        print("the glossary covers the report and the generated files are current")
        return 0

    for relative in write(glossary, root):
        print(f"written {relative}")
    return 0
