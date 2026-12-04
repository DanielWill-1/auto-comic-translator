"""Download the PaddleOCR models the backend reads with. One-time setup; needs the network.

The backend itself never downloads anything, so these have to be on disk before it can read
a page. New downloads go into ``models/paddlex`` in the project. Models already complete in
PaddleX's own cache (``~/.paddlex``) are used from there, and ``PADDLE_PDX_CACHE_HOME``
overrides both.

    python -m backend.install.download_ocr_models          # the default, accurate models
    python -m backend.install.download_ocr_models --fast   # also the models "Fast mode" uses
    python -m backend.install.download_ocr_models --check  # only say what is installed
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from backend import config, ocr


def model_pairs(profiles: list[str]) -> list[tuple[str, str, str]]:
    """(language, detection model, recognition model) once per distinct pair."""
    pairs: dict[tuple[str, str], str] = {}
    for profile in profiles:
        for language in sorted(set(ocr._PADDLE_LANG_MAP.values())):
            pairs.setdefault(ocr.paddleocr3_model_names(language, profile), language)
    return [(language, det, rec) for (det, rec), language in pairs.items()]


def missing_models(language: str, names: tuple[str, str]) -> list[str]:
    root = ocr._paddlex_model_directories(language)[0][1].parent
    missing = []
    for name in names:
        try:
            ocr._require_local_paddlex_model(name, root / name)
        except FileNotFoundError:
            missing.append(name)
    return missing


def download(detection: str, recognition: str) -> None:
    """Building a reader by model name is what makes PaddleX fetch the files."""
    from paddleocr import PaddleOCR

    PaddleOCR(
        text_detection_model_name=detection,
        text_recognition_model_name=recognition,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
        enable_mkldnn=False,
        device="cpu",
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Install the local OCR models.")
    parser.add_argument("--fast", action="store_true", help="also install the Fast mode models")
    parser.add_argument("--check", action="store_true", help="report only; download nothing")
    args = parser.parse_args(argv)

    profiles = ["accurate", "fast"] if args.fast else ["accurate"]
    wanted = model_pairs(profiles)
    if not args.check and any(missing_models(lang, (det, rec)) for lang, det, rec in wanted):
        # Something has to be downloaded: put it in the project unless told otherwise.
        os.environ.setdefault("PADDLE_PDX_CACHE_HOME", str(config.PROJECT_PADDLE_HOME))
    failed: list[str] = []
    for language, detection, recognition in wanted:
        label = f"{detection} + {recognition}"
        missing = missing_models(language, (detection, recognition))
        if not missing:
            print(f"installed    {label}")
            continue
        if args.check:
            print(f"MISSING      {label}: {', '.join(missing)}")
            failed.extend(missing)
            continue
        print(f"downloading  {label} ...", flush=True)
        try:
            download(detection, recognition)
        except Exception as error:  # a setup script reports and carries on
            print(f"FAILED       {label}: {error}")
        still = missing_models(language, (detection, recognition))
        if still:
            print(f"MISSING      {label}: {', '.join(still)}")
            failed.extend(still)
        else:
            print(f"installed    {label}")

    if failed:
        hint = "Run again without --check." if args.check else "Check the network and run again."
        print(f"\n{len(set(failed))} model(s) not installed. {hint}")
        return 1
    print("\nAll requested OCR models are installed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
