"""Gate final container scan results with exact, expiring exceptions."""

import argparse
import json
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit


KEYS = ("image", "type", "id", "package", "version")
METADATA = ("reviewed", "expires", "reason", "owner", "tracking")


def read(path: Path) -> Any:
    """Load a scanner result or exception ledger."""
    return json.loads(path.read_text(encoding="utf-8"))


def exceptions(path: Path, today: date) -> dict[tuple[str, ...], dict[str, str]]:
    """Reject stale, duplicative or overly broad vulnerability exceptions."""
    rows = read(path)
    if not isinstance(rows, list):
        raise TypeError("The image exception ledger must be a list.")
    checked = {}
    for row in rows:
        if (
            not isinstance(row, dict)
            or set(row) != {*KEYS, *METADATA}
            or any(
                not isinstance(value, str) or not value.strip()
                for value in row.values()
            )
        ):
            raise ValueError(
                "Each image exception needs exact identity and review metadata."
            )
        key = tuple(row[field] for field in KEYS)
        if row["image"] not in {"backend", "web"} or any("*" in value for value in key):
            raise ValueError(f"Image exception is too broad: {key}")
        reviewed = date.fromisoformat(row["reviewed"])
        expires = date.fromisoformat(row["expires"])
        if not reviewed <= today < expires <= reviewed + timedelta(days=90):
            raise ValueError(f"Expire, renew or remove the image exception: {key}")
        tracking = urlsplit(row["tracking"])
        if tracking.scheme != "https" or not tracking.hostname:
            raise ValueError(f"An image exception needs an HTTPS tracking link: {key}")
        if key in checked:
            raise ValueError(f"Duplicated image exception: {key}")
        checked[key] = row
    return checked


def scan(
    report: Path, image: str, accepted: dict[tuple[str, ...], dict[str, str]]
) -> int:
    """Report each severe finding and fail unless it has an applicable exception."""
    payload = read(report)
    if payload.get("ArtifactType") != "container_image" or not isinstance(
        payload.get("Results"), list
    ):
        raise ValueError(f"Missing container scan results: {report}")
    failure = False
    print(f"{image} image scan: {payload['ArtifactName']}")
    for target in payload["Results"]:
        for finding in target.get("Vulnerabilities") or []:
            if finding["Severity"] not in {"HIGH", "CRITICAL"}:
                continue
            key = (
                image,
                target["Type"],
                finding["VulnerabilityID"],
                finding["PkgName"],
                finding["InstalledVersion"],
            )
            print(
                f"{finding['Severity']} {key[2]} {key[3]} {key[4]} "
                f"({target['Type']}: {target['Target']})"
            )
            if match := accepted.get(key):
                print(f"  Reviewed until {match['expires']} by {match['owner']}")
                print(f"  {match['reason']} ({match['tracking']})")
            else:
                failure = True
                print(
                    f"  Fix: {finding.get('FixedVersion') or 'no fixed version reported'}"
                )
                if link := finding.get("PrimaryURL"):
                    print(f"  Advisory: {link}")
    return int(failure)


def main() -> int:
    """Validate the exception ledger and optionally gate a concrete image scan."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exceptions", type=Path)
    parser.add_argument("image", nargs="?", choices=("backend", "web"))
    parser.add_argument("report", nargs="?", type=Path)
    args = parser.parse_args()
    if (args.image is None) != (args.report is None):
        parser.error("image and report must be supplied together")
    try:
        accepted = exceptions(args.exceptions, datetime.now(UTC).date())
        return scan(args.report, args.image, accepted) if args.image else 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
