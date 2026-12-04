"""The first-time setup and command line scripts, as a new user runs them.

Scripts that print Japanese, Korean or Chinese must survive redirected output: on Windows a redirected stream uses the system code page (cp1252 here), which cannot
encode these scripts: found 2026-12-04 by a clean install, where the model download
stopped with UnicodeEncodeError before saving anything.
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

FAKE_TRANSFORMERS = """
import os
from pathlib import Path

class _Saved:
    @classmethod
    def from_pretrained(cls, name):
        return cls()

    def save_pretrained(self, directory):
        Path(directory).mkdir(parents=True, exist_ok=True)
        (Path(directory) / type(self).__name__).write_text("saved")
        flag = os.environ.get("DISABLE_SAFETENSORS_CONVERSION", "unset")
        (Path(directory) / "conversion-flag").write_text(flag)

class MarianTokenizer(_Saved):
    def __call__(self, text, **options):
        return {}

    def decode(self, tokens, **options):
        return "\\u3053\\u3093\\u306b\\u3061\\u306f"

class MarianMTModel(_Saved):
    def generate(self, **inputs):
        return [[0]]
"""


def run_model_download(tmp_path):
    (tmp_path / "scripts").mkdir()
    # A copy, so the script's "repository root" is the temporary folder.
    shutil.copy(ROOT / "scripts" / "download_models.py", tmp_path / "scripts")
    (tmp_path / "fake").mkdir()
    (tmp_path / "fake" / "transformers.py").write_text(FAKE_TRANSFORMERS, encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(tmp_path / "fake"), "PYTHONIOENCODING": "cp1252"}
    env.pop("DISABLE_SAFETENSORS_CONVERSION", None)

    return subprocess.run(
        [sys.executable, str(tmp_path / "scripts" / "download_models.py")],
        env=env, capture_output=True, timeout=60,
    )


def test_model_download_survives_a_cp1252_log(tmp_path):
    run = run_model_download(tmp_path)

    assert run.returncode == 0, run.stderr.decode("utf-8", "replace")
    for pair in ("ja", "ko", "zh"):
        assert (tmp_path / "models" / f"marian-{pair}-en" / "MarianMTModel").is_file()


def test_model_download_fetches_each_model_once(tmp_path):
    # Left on, transformers also downloads a converted safetensors copy of every model
    # in the background: about 0.9 GB more for files that are then saved locally anyway.
    run_model_download(tmp_path)

    flag = tmp_path / "models" / "marian-ja-en" / "conversion-flag"
    assert flag.read_text() == "1"


def test_cli_prints_source_text_into_a_cp1252_pipe():
    program = (
        "import sys; sys.path.insert(0, sys.argv[1]); import cli;"
        "cli.use_utf8_output(); print('\\u3053\\u3093\\u306b\\u3061\\u306f')"
    )
    run = subprocess.run(
        [sys.executable, "-c", program, str(ROOT)],
        env={**os.environ, "PYTHONIOENCODING": "cp1252"}, capture_output=True, timeout=120,
    )

    assert run.returncode == 0, run.stderr.decode("utf-8", "replace")
    assert run.stdout.decode("utf-8").strip() == "こんにちは"
