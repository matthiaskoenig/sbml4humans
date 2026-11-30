"""Check that workflow actions use immutable references."""

import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ACTION = re.compile(r"^\s*(?:-\s+)?uses:\s*[\x22\x27]?([^\s#\x22\x27]+)")
COMMIT = re.compile(r"@[a-f0-9]{40}\Z")
DIGEST = re.compile(r"@sha256:[a-f0-9]{64}\Z")


def check_actions() -> list[str]:
    """Require complete commits for externally maintained workflow actions."""
    errors = []
    for path in sorted((ROOT / ".github/workflows").glob("*.y*ml")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not (match := ACTION.match(line)):
                continue
            reference = match[1]
            if reference.startswith("./"):
                continue
            if reference.startswith("docker://"):
                valid = DIGEST.search(reference)
            else:
                valid = COMMIT.search(reference)
            if not valid:
                errors.append(
                    f"{path.relative_to(ROOT)}:{number}: mutable action {reference}"
                )
    return errors


def main() -> int:
    """Return a failed status for any mutable CI action."""
    errors = check_actions()
    if errors:
        print("\n".join(errors))
    else:
        print("External workflow actions use immutable references.")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
