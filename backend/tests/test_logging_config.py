"""Tests of private log retention and capability redaction."""

import logging
import os
from pathlib import Path

import pytest

from sbml4humans.localstate import read_state, write_state
from sbml4humans.logging_config import (
    PrivateRotatingFileHandler,
    RedactAccessLog,
    redact_request_target,
)


@pytest.mark.parametrize(
    ("target", "clean"),
    [
        ("/api/url?url=https%3A%2F%2Fexample.org%2Fprivate%3Fkey%3Dsecret", "/api/url"),
        ("/api/upload/abcdef?tab=1", "/api/upload/[redacted]"),
        ("/api/validation/upload/abcdef", "/api/validation/upload/[redacted]"),
        ("/api/ode/upload/abcdef?format=r", "/api/ode/upload/[redacted]"),
        ("/api/local/reports/abcdef", "/api/local/reports/[redacted]"),
        ("/api/local/validation/abcdef", "/api/local/validation/[redacted]"),
        ("/api/local/ode/abcdef?format=r", "/api/local/ode/[redacted]"),
        ("/report?local=abcdef", "/report"),
        ("/api/examples/BIOMD0000000012", "/api/examples/BIOMD0000000012"),
    ],
)
def test_report_request_targets_are_redacted(target: str, clean: str) -> None:
    """Access records retain the operation and omit capabilities and source values."""
    assert redact_request_target(target) == clean
    record = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        "",
        0,
        '%s - "%s %s HTTP/%s" %d',
        ("127.0.0.1:1", "GET", target, "1.1", 200),
        None,
    )
    assert RedactAccessLog().filter(record)
    assert record.getMessage() == f'127.0.0.1:1 - "GET {clean} HTTP/1.1" 200'


@pytest.mark.skipif(os.name != "posix", reason="POSIX log mode assertions")
def test_rotation_bounds_log_files_and_permissions(tmp_path: Path) -> None:
    """Current and rotated logs stay private and keep a fixed number of entries."""
    path = tmp_path / "server.log"
    handler = PrivateRotatingFileHandler(path, maxBytes=80, backupCount=2)
    try:
        for _ in range(20):
            handler.emit(
                logging.LogRecord("test", logging.INFO, "", 0, "example line", (), None)
            )
    finally:
        handler.close()
    files = list(tmp_path.glob("server.log*"))
    assert len(files) == 3
    assert all(item.stat().st_size < 80 for item in files)
    assert all(item.stat().st_mode & 0o777 == 0o600 for item in files)


@pytest.mark.skipif(os.name != "posix", reason="POSIX mode and link assertions")
def test_state_reader_refuses_nonprivate_files_and_links(tmp_path: Path) -> None:
    """A state file must be an ordinary private file owned by the local user."""
    state = tmp_path / "state" / "server.json"
    write_state(state, {"port": 1777})
    assert read_state(state) == {"port": 1777}
    state.chmod(0o644)
    assert read_state(state) is None
    state.chmod(0o600)
    sibling = state.with_name("copied.json")
    sibling.symlink_to(state)
    assert read_state(sibling) is None
