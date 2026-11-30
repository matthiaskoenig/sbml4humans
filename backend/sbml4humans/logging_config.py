"""Uvicorn access logging without model source URLs or bearer capabilities."""

import copy
import logging
import os
import re
from io import TextIOWrapper
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from sbml4humans.localstate import private_descriptor


CAPABILITY_PATH = re.compile(
    r"^(/api/(?:(?:validation/|ode/)?upload|local/(?:reports|validation|ode))/)[^/]+"
)
LOG_BYTES = 2 * 1024 * 1024
LOG_BACKUPS = 2


def redact_request_target(target: str) -> str:
    """Keep the route while removing query strings and path capabilities."""
    path = target.partition("?")[0]
    return CAPABILITY_PATH.sub(r"\1[redacted]", path)


class RedactAccessLog(logging.Filter):
    """Sanitize Uvicorn's access-format arguments before logging them."""

    def filter(self, record: logging.LogRecord) -> bool:
        """Keep the client, method, protocol and status fields."""
        args = record.args
        if (
            record.name == "uvicorn.access"
            and isinstance(args, tuple)
            and len(args) == 5
        ):
            client, method, target, protocol, status = args
            record.args = (
                client,
                method,
                redact_request_target(str(target)),
                protocol,
                status,
            )
        return True


class PrivateRotatingFileHandler(RotatingFileHandler):
    """Rotate local logs without creating group- or world-readable files."""

    def _open(self) -> TextIOWrapper:
        """Open the original log or its replacement in private append mode."""
        descriptor = private_descriptor(
            Path(self.baseFilename), os.O_WRONLY | os.O_CREAT | os.O_APPEND
        )
        return TextIOWrapper(
            os.fdopen(descriptor, "ab"), encoding="utf-8", errors="backslashreplace"
        )


def uvicorn_log_config(log_file: Path | None = None) -> dict[str, Any]:
    """Keep normal console logging or retain two private local log rotations."""
    from uvicorn.config import LOGGING_CONFIG

    config = copy.deepcopy(LOGGING_CONFIG)
    config["filters"] = {"redact": {"()": RedactAccessLog}}
    config["handlers"]["access"]["filters"] = ["redact"]
    if log_file is not None:
        config["formatters"]["local"] = {
            "format": "%(asctime)s %(levelname)s %(name)s %(message)s",
        }
        config["handlers"] = {
            "local": {
                "()": PrivateRotatingFileHandler,
                "filename": str(log_file),
                "maxBytes": LOG_BYTES,
                "backupCount": LOG_BACKUPS,
                "encoding": "utf-8",
                "formatter": "local",
                "filters": ["redact"],
            }
        }
        config["root"] = {"handlers": ["local"], "level": "INFO"}
        config["loggers"] = {
            name: {"handlers": [], "level": "INFO", "propagate": True}
            for name in ("uvicorn", "uvicorn.access", "uvicorn.error")
        }
        config["loggers"]["httpx"] = {"level": "WARNING"}
        config["loggers"]["httpx2"] = {"level": "WARNING"}
    return config
