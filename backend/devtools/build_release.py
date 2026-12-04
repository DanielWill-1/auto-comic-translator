"""Build the extension zip attached to a GitHub release.

    python -m backend.devtools.build_release   # writes dist/auto-comic-translator-extension-<version>.zip

manifest.json sits at the top of the zip, so the unzipped folder loads with "Load unpacked".
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXTENSION = ROOT / "extension"


def build(output_directory: Path) -> Path:
    version = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))["version"]
    output_directory.mkdir(parents=True, exist_ok=True)
    archive = output_directory / f"auto-comic-translator-extension-{version}.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for path in sorted(EXTENSION.rglob("*")):
            if path.is_file():
                bundle.write(path, path.relative_to(EXTENSION).as_posix())
    return archive


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist"
    print(build(target))
