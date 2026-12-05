"""Run the full pipeline over the sample pages and snapshot what a reader would get.

Used after every milestone to see what changed on real pages: region count, reading order,
panels, bubbles, translation statuses, translated text and timings. It is not an accuracy
score (the samples have no ground truth); it makes differences visible.

    python -m backend.devtools.eval_samples                       # all of samples/
    python -m backend.devtools.eval_samples --only 122805 015537  # pages whose path contains these
    python -m backend.devtools.eval_samples --compare data/eval/before.json

Snapshots are written to data/eval/ (ignored by git). Local models only; no cache.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff", ".webp"}
# Sample folder name -> OCR source language. Anything else is read in auto mode.
FOLDER_LANGUAGES = {"japanese": "ja", "korean": "ko", "chinese": "zh"}


def find_pages(root: Path, only: list[str] | None = None) -> list[Path]:
    pages = sorted(
        path
        for path in root.rglob("*")
        if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS
    )
    if only:
        pages = [p for p in pages if any(part in p.as_posix() for part in only)]
    return pages


def language_for(path: Path, override: str | None = None) -> str:
    return override or FOLDER_LANGUAGES.get(path.parent.name.lower(), "auto")


def page_record(name: str, language: str, payload: dict[str, Any], seconds: float) -> dict[str, Any]:
    """The parts of an API payload worth comparing between runs."""
    layout = payload.get("layout") or {}
    return {
        "page": name,
        "language": language,
        "direction": layout.get("reading_direction"),
        "panels": len(layout.get("panels") or []),
        "ocr_ms": round(payload.get("ocr_time_ms", 0.0)),
        "translation_ms": round(payload.get("translation_time_ms", 0.0)),
        "seconds": round(seconds, 2),
        "regions": [
            {
                "text": region.get("original_text", ""),
                "translation": region.get("translated_text", ""),
                "status": region.get("translation_status"),
                "panel": region.get("panel"),
                "bubble": region.get("bubble") is not None,
                "bbox": region.get("bbox"),
            }
            for region in payload.get("regions", [])
        ],
    }


def summarize(pages: list[dict[str, Any]]) -> dict[str, Any]:
    regions = [region for page in pages for region in page["regions"]]
    return {
        "pages": len(pages),
        "regions": len(regions),
        "fallbacks": sum(1 for r in regions if r["status"] != "ok"),
        "bubbles": sum(1 for r in regions if r["bubble"]),
        "seconds": round(sum(page["seconds"] for page in pages), 1),
        "ocr_ms": sum(page["ocr_ms"] for page in pages),
        "translation_ms": sum(page["translation_ms"] for page in pages),
    }


def differences(before: list[dict[str, Any]], after: list[dict[str, Any]]) -> list[str]:
    """Human-readable changes in output (timings are ignored here)."""
    lines: list[str] = []
    old = {page["page"]: page for page in before}
    new = {page["page"]: page for page in after}
    for name in sorted(set(old) - set(new)):
        lines.append(f"{name}: missing from this run")
    for name in sorted(set(new) - set(old)):
        lines.append(f"{name}: new page")
    for name in sorted(set(old) & set(new)):
        a, b = old[name], new[name]
        changed: list[str] = []
        if a["panels"] != b["panels"] or a["direction"] != b["direction"]:
            changed.append(
                f"  layout {a['direction']}/{a['panels']} -> {b['direction']}/{b['panels']}"
            )
        a_texts = [r["text"] for r in a["regions"]]
        b_texts = [r["text"] for r in b["regions"]]
        if a_texts != b_texts:
            changed.append(f"  regions {len(a_texts)} -> {len(b_texts)} (text or order changed)")
            changed.extend(f"    - {t}" for t in a_texts if t not in b_texts)
            changed.extend(f"    + {t}" for t in b_texts if t not in a_texts)
        # A page can hold several regions with the same text: pair them in order.
        by_text: dict[str, list[dict[str, Any]]] = {}
        for r in a["regions"]:
            by_text.setdefault(r["text"], []).append(r)
        for region in b["regions"]:
            matches = by_text.get(region["text"])
            if not matches:
                continue
            previous = matches.pop(0)
            for key in ("translation", "status", "bubble", "panel"):
                if previous[key] != region[key]:
                    changed.append(f"  {region['text']}: {key} {previous[key]!r} -> {region[key]!r}")
        if changed:
            lines.append(f"{name}:")
            lines.extend(changed)
    return lines


def run(pages: list[Path], override: str | None) -> list[dict[str, Any]]:
    # Imported here so that --help and the pure helpers work without loading any model.
    from backend.config import PipelineConfig
    from backend.full_pipeline import FullPipeline, full_pipeline_result_to_dict

    import cv2
    import numpy as np

    pipeline = FullPipeline(PipelineConfig(use_gpu=False))
    records = []
    for path in pages:
        data = np.fromfile(str(path), dtype=np.uint8)
        decoded = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if decoded is None:
            print(f"skipped (unreadable): {path}")
            continue
        image = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGB)
        language = language_for(path, override)
        started = time.perf_counter()
        result = pipeline.run(image, source_language=language, target_language="en")
        seconds = time.perf_counter() - started
        name = path.relative_to(PROJECT_ROOT).as_posix() if path.is_relative_to(PROJECT_ROOT) else path.as_posix()
        record = page_record(name, language, full_pipeline_result_to_dict(result), seconds)
        records.append(record)
        print_page(record)
    return records


def print_page(record: dict[str, Any]) -> None:
    print(
        f"\n## {record['page']}  [{record['language']}]  {record['seconds']}s "
        f"(ocr {record['ocr_ms']} ms, translation {record['translation_ms']} ms)  "
        f"direction={record['direction']} panels={record['panels']}"
    )
    for number, region in enumerate(record["regions"], 1):
        flags = f"p{region['panel']}{' B' if region['bubble'] else '  '}"
        mark = "" if region["status"] == "ok" else f" [{region['status']}]"
        print(f"  {number:3} {flags} {region['text'][:40]!r} -> {region['translation'][:60]!r}{mark}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=Path, default=PROJECT_ROOT / "samples")
    parser.add_argument("--only", nargs="*", help="keep pages whose path contains any of these")
    parser.add_argument("--language", help="force one source language for every page")
    parser.add_argument("--output", type=Path, help="snapshot path (default data/eval/<time>.json)")
    parser.add_argument("--compare", type=Path, help="print output changes against a snapshot")
    args = parser.parse_args(argv)

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    pages = find_pages(args.root, args.only)
    if not pages:
        print(f"No pictures found in {args.root}. Put your own in samples/ (see samples/README.md),")
        print("or use the openly licensed ones: --root tests/manual/comics")
        return 1

    records = run(pages, args.language)
    snapshot = {"summary": summarize(records), "pages": records}
    output = args.output or PROJECT_ROOT / "data" / "eval" / f"{time.strftime('%Y%m%d-%H%M%S')}.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(snapshot, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"\nsummary: {snapshot['summary']}")
    print(f"snapshot: {output}")

    if args.compare:
        previous = json.loads(args.compare.read_text(encoding="utf-8"))
        names = {record["page"] for record in records}
        before = previous["pages"]
        if args.only:
            before = [page for page in before if page["page"] in names]
        changes = differences(before, records)
        print(f"\nchanges against {args.compare}: {'none' if not changes else ''}")
        for line in changes:
            print(line)
        print(f"timing before: {summarize(before)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
