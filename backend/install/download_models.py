"""Download the translation models into models/. One-time setup; needs the network.

    python -m backend.install.download_models          # installs whatever is missing
    python -m backend.install.download_models --force  # downloads all of them again

Running it again is safe: installed models are skipped, and an interrupted download
continues where it stopped.
"""

import argparse
import os
import shutil
import sys
from pathlib import Path

# Derive the repository root from this script's location so the downloaded
# models land in <repo>/models regardless of the current working directory.
REPO_ROOT = Path(__file__).resolve().parents[2]
MODELS_ROOT = REPO_ROOT / "models"
DOWNLOAD_CACHE = MODELS_ROOT / ".download-cache"

# transformers would otherwise also fetch a converted copy of every model in the
# background, doubling the download. The copy saved below is already safetensors.
os.environ["DISABLE_SAFETENSORS_CONVERSION"] = "1"
# Download into the project and delete it afterwards, so nothing is left elsewhere on
# the computer. Both settings must be made before transformers is imported.
OWN_CACHE = "HF_HOME" not in os.environ
if OWN_CACHE:
    os.environ["HF_HOME"] = str(DOWNLOAD_CACHE)

from transformers import MarianMTModel, MarianTokenizer  # noqa: E402

MODELS = [
    {
        "name": "Japanese",
        "model": "Helsinki-NLP/opus-mt-ja-en",
        "text": "こんにちは。元気ですか？",
        "save_path": "marian-ja-en",
    },
    {
        "name": "Korean",
        "model": "Helsinki-NLP/opus-mt-ko-en",
        "text": "안녕하세요. 오늘 기분이 어떠세요?",
        "save_path": "marian-ko-en",
    },
    {
        "name": "Chinese",
        "model": "Helsinki-NLP/opus-mt-zh-en",
        "text": "你好，今天过得怎么样？",
        "save_path": "marian-zh-en",
    },
]

REQUIRED_FILES = ("config.json", "model.safetensors", "source.spm", "target.spm", "vocab.json")


def is_installed(directory: Path) -> bool:
    return all((directory / name).is_file() for name in REQUIRED_FILES)


def install(item: dict) -> None:
    """Download one model, check that it translates, then put it in place in one step."""
    tokenizer = MarianTokenizer.from_pretrained(item["model"])
    model = MarianMTModel.from_pretrained(item["model"])

    inputs = tokenizer(item["text"], return_tensors="pt", padding=True)
    translated = model.generate(**inputs)
    result = tokenizer.decode(translated[0], skip_special_tokens=True)
    print(f"  {item['text']}  ->  {result}")

    save_dir = MODELS_ROOT / item["save_path"]
    partial = save_dir.with_name(save_dir.name + ".partial")
    shutil.rmtree(partial, ignore_errors=True)
    model.save_pretrained(str(partial))
    tokenizer.save_pretrained(str(partial))
    shutil.rmtree(save_dir, ignore_errors=True)
    partial.rename(save_dir)


def main(argv: list[str] | None = None) -> int:
    # The sample sentences are Japanese, Korean and Chinese. Without this, output
    # redirected on Windows (a log file) stops the download with UnicodeEncodeError.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="Install the local translation models.")
    parser.add_argument("--force", action="store_true", help="download installed models again")
    args = parser.parse_args(argv)

    MODELS_ROOT.mkdir(parents=True, exist_ok=True)
    failed = []
    for item in MODELS:
        if not args.force and is_installed(MODELS_ROOT / item["save_path"]):
            print(f"{item['name']}: already installed")
            continue
        print(f"{item['name']}: downloading {item['model']} (about 300 MB) ...", flush=True)
        try:
            install(item)
        except Exception as error:  # report it and still try the others
            print(f"{item['name']}: FAILED: {error}")
            failed.append(item["name"])
        else:
            print(f"{item['name']}: installed")

    if failed:
        print(f"\nNot installed: {', '.join(failed)}. Check the network and run this again.")
        return 1
    if OWN_CACHE:
        shutil.rmtree(DOWNLOAD_CACHE, ignore_errors=True)
    print("\nAll translation models are installed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
