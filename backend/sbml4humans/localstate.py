"""Where the local server of this machine is, for the server and for `show`.

The running server writes a state file with its port, its process id, its
secret and its version into the cache directory of the user, readable by that
user alone. `viewer.show` finds the server through it. The module imports
nothing of the report, so that `import sbml4humans` stays cheap.
"""

import hmac
import json
import os
import re
import stat
import tempfile
from pathlib import Path
from typing import Any

from platformdirs import user_cache_path

from sbml4humans.resources import FRONTEND_DIR


HOST = "127.0.0.1"
SECRET_HEADER = "X-SBML4Humans-Secret"
# the environment of the server process: the secret `show` hands over, and for
# tests and development another state directory and another build of the frontend
SECRET_VARIABLE = "SBML4HUMANS_SECRET"
STATE_DIR_VARIABLE = "SBML4HUMANS_STATE_DIR"
FRONTEND_VARIABLE = "SBML4HUMANS_FRONTEND"
IDENTITY_NONCE = re.compile(r"[a-f0-9]{64}")
LOCAL_REPORT_TOKEN = re.compile(r"[a-f0-9]{32}")


def identity_proof(secret: str, nonce: str, port: int, version: str) -> str:
    """Prove possession of the state secret without transmitting it."""
    message = f"sbml4humans-local/1\0{nonce}\0{port}\0{version}"
    return hmac.digest(secret.encode("utf-8"), message.encode("utf-8"), "sha256").hex()


def local_report_url(port: int, token: str) -> str:
    """Return the canonical loopback report URL."""
    return f"http://{HOST}:{port}/report?local={token}"


def private_directory(path: Path) -> None:
    """Create a user-owned directory and enforce private POSIX permissions."""
    path.mkdir(parents=True, mode=0o700, exist_ok=True)
    if path.is_symlink():
        raise PermissionError("The local server directory must not be a symbolic link.")
    if os.name == "posix":
        descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            if os.fstat(descriptor).st_uid != os.geteuid():
                raise PermissionError(
                    "The local server directory belongs to another user."
                )
            os.fchmod(descriptor, 0o700)
        finally:
            os.close(descriptor)


def private_descriptor(path: Path, flags: int) -> int:
    """Open a private regular file without following symbolic or hard links."""
    if path.is_symlink():
        raise PermissionError("A private server file must not be a symbolic link.")
    descriptor = os.open(
        path,
        flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0),
        0o600,
    )
    try:
        status = os.fstat(descriptor)
        if not stat.S_ISREG(status.st_mode) or status.st_nlink != 1:
            raise PermissionError(
                "A private server file must be a regular file with one link."
            )
        if os.name == "posix":
            if status.st_uid != os.geteuid():
                raise PermissionError("A private server file belongs to another user.")
            os.fchmod(descriptor, 0o600)
    except BaseException:
        os.close(descriptor)
        raise
    return descriptor


class FrontendMissingError(RuntimeError):
    """Raised when the package holds no build of the frontend."""

    def __init__(self, directory: Path) -> None:
        """Create the error with the command which creates the build."""
        super().__init__(
            f"sbml4humans has no build of its frontend in '{directory}'. A release "
            "from PyPI ships it; in a checkout of the repository create it with "
            "`npm ci && npm run build:package` in `frontend/`."
        )


def frontend_dir() -> Path:
    """The directory of the built frontend.

    Raises:
        FrontendMissingError: if there is no build.
    """
    directory = Path(os.environ.get(FRONTEND_VARIABLE) or FRONTEND_DIR)
    if not (directory / "index.html").is_file():
        raise FrontendMissingError(directory)
    return directory


def state_file() -> Path:
    """The file in which the running server says where it is.

    It holds the port, the process id, the secret and the version as JSON, in
    the cache directory of the user, readable by that user alone.
    """
    directory = os.environ.get(STATE_DIR_VARIABLE)
    base = Path(directory) if directory else user_cache_path("sbml4humans")
    return base / "server.json"


def write_state(path: Path, state: dict[str, Any]) -> None:
    """Write the state file, readable by the user alone from the start."""
    private_directory(path.parent)
    descriptor, name = tempfile.mkstemp(prefix=".server-", dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as f:
            json.dump(state, f)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def read_state(path: Path) -> dict[str, Any] | None:
    """The state of the file, None without a file which can be read."""
    try:
        if path.is_symlink() or path.parent.is_symlink():
            return None
        descriptor = os.open(
            path,
            os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0),
        )
        with os.fdopen(descriptor, "r", encoding="utf-8") as source:
            status = os.fstat(source.fileno())
            if not stat.S_ISREG(status.st_mode) or status.st_nlink != 1:
                return None
            if os.name == "posix" and (
                status.st_uid != os.geteuid() or stat.S_IMODE(status.st_mode) != 0o600
            ):
                return None
            state = json.load(source)
    except (OSError, ValueError):
        return None
    return state if isinstance(state, dict) else None
