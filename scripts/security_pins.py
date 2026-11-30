"""Check that workflow actions and Docker base images keep immutable references."""

import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ACTION = re.compile(r"^\s*(?:-\s+)?uses:\s*[\x22\x27]?([^\s#\x22\x27]+)")
FROM = re.compile(
    r"^\s*FROM(?:\s+--platform=\S+)?\s+(\S+)(?:\s+AS\s+(\S+))?", re.IGNORECASE
)
COPY_FROM = re.compile(r"^\s*COPY\s+--from=(\S+)", re.IGNORECASE)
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


def check_images() -> list[str]:
    """Require external stage and COPY image references to have manifest digests."""
    errors = []
    for path in [ROOT / "Dockerfile", *(ROOT / "frontend").glob("Dockerfile*")]:
        if path.name.endswith(".dockerignore"):
            continue
        stages = {"scratch"}
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if match := FROM.match(line):
                reference = match[1]
                stage = match[2]
            elif match := COPY_FROM.match(line):
                reference = match[1]
                stage = None
            else:
                continue
            if reference not in stages and not DIGEST.search(reference):
                errors.append(
                    f"{path.relative_to(ROOT)}:{number}: mutable image {reference}"
                )
            if stage is not None:
                stages.add(stage)
    return errors


def main() -> int:
    """Return a failed status for any mutable CI action or base image."""
    errors = [*check_actions(), *check_images()]
    if errors:
        print("\n".join(errors))
    else:
        print("External actions and Docker base images use immutable references.")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
