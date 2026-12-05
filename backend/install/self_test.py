"""Read and translate one bundled picture per language. The last step of setup.

    python -m backend.install.self_test

The pictures in selftest/ beside this file are plain rendered sentences, made for this check.
Nothing is downloaded and nothing is written to the translation cache.
"""

from __future__ import annotations

import sys
from pathlib import Path

PICTURES = Path(__file__).resolve().parent / "selftest"
LANGUAGES = (("ja", "Japanese"), ("ko", "Korean"), ("zh", "Chinese"))
NEXT_STEP = "Run setup again (setup.bat, or the commands in README.md). If it still fails, see docs/TROUBLESHOOTING.md."


def build_pipeline():
    from backend.config import PipelineConfig
    from backend.full_pipeline import FullPipeline

    return FullPipeline(PipelineConfig(use_gpu=False))


def main(pipeline=None) -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    import numpy as np
    from PIL import Image

    failed = []
    for code, name in LANGUAGES:
        try:
            pipeline = pipeline or build_pipeline()
            with Image.open(PICTURES / f"{code}.png") as picture:
                image = np.array(picture.convert("RGB"))[:, :, ::-1].copy()
            result = pipeline.run(image, source_language=code, target_language="en")
            translated = [r.translated_text for r in result.regions if r.translation_status == "ok"]
            if not translated:
                raise RuntimeError("no text was translated")
        except Exception as error:  # a setup check reports every language
            print(f"{name}: FAILED: {error}")
            failed.append(name)
        else:
            print(f"{name}: ok  ({' '.join(translated)[:70]})")

    if failed:
        print(f"\nSelf-test failed for {', '.join(failed)}. {NEXT_STEP}")
        return 1
    print("\nReady. All three languages translate.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
