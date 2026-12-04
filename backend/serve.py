"""Run the server for everyday use, logging to the window and to data/backend.log.

start-backend.bat runs this as `python -m backend.serve`. For development with auto-reload
use `python -m backend.main`.
"""

from __future__ import annotations

import logging
import socket
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from backend.config import HOST, PORT, REPOSITORY_ROOT

LOG_PATH = REPOSITORY_ROOT / "data" / "backend.log"


def port_is_free(host: str, port: int) -> bool:
    family = socket.AF_INET6 if ":" in host else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((host, port))
        except OSError:
            return False
    return True


def configure_logging(path: Path) -> list[logging.Handler]:
    path.parent.mkdir(parents=True, exist_ok=True)
    handlers: list[logging.Handler] = [
        logging.StreamHandler(),
        RotatingFileHandler(path, maxBytes=1_000_000, backupCount=2, encoding="utf-8"),
    ]
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    for handler in handlers:
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        root.addHandler(handler)
    return handlers


def main(host: str = HOST, port: int = PORT, log_path: Path = LOG_PATH) -> int:
    if not port_is_free(host, port):
        print(f"Port {port} on {host} is already in use. Is the server already running?")
        return 1
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.kernel32.SetConsoleTitleW("Auto Comic Translator server - close to stop")

    import uvicorn

    handlers = configure_logging(log_path)
    try:
        logging.getLogger("auto-comic-translator").info(
            "Server starting on http://%s:%d  (log: %s)", host, port, log_path
        )
        # log_config=None: uvicorn's messages go through the handlers above.
        uvicorn.run("backend.main:app", host=host, port=port, log_config=None)
    except Exception:
        logging.getLogger("auto-comic-translator").exception("The server stopped with an error")
        return 1
    finally:
        for handler in handlers:
            logging.getLogger().removeHandler(handler)
            handler.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
