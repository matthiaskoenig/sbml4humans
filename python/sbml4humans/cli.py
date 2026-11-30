"""Command-line interface for portable model reports."""

import argparse

from sbml4humans import __version__, show


def main() -> None:
    """Write a portable report and optionally open the browser."""
    parser = argparse.ArgumentParser(
        description="Explore a model in a standalone HTML report."
    )
    parser.add_argument("source", help="SBML, CellML, gzip or COMBINE archive")
    parser.add_argument("--output", "-o", help="Destination HTML file")
    parser.add_argument(
        "--companion",
        action="append",
        default=[],
        help="Explicit loose comp companion file",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Write the report without opening a browser",
    )
    parser.add_argument("--version", action="version", version=__version__)
    args = parser.parse_args()
    try:
        destination = show(
            args.source,
            args.output,
            companions=args.companion,
            open_browser=not args.no_browser,
        )
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f"{error}\n")
    print(destination)
