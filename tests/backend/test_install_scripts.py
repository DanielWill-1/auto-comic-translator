"""The first-time setup and command line scripts, as a new user runs them.

Scripts that print Japanese, Korean or Chinese must survive redirected output: on Windows a
redirected stream uses the system code page (cp1252 here), which cannot
encode these scripts: found 2026-12-04 by a clean install, where the model download
stopped with UnicodeEncodeError before saving anything.
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

FAKE_TRANSFORMERS = """
import os
from pathlib import Path

class _Saved:
    @classmethod
    def from_pretrained(cls, name):
        if name.startswith("Helsinki-NLP/"):
            cache = Path(os.environ["HF_HOME"])
            cache.mkdir(parents=True, exist_ok=True)
            with open(cache / "fetched.txt", "a") as log:
                print(name, file=log)
            if os.environ.get("FAIL_MODEL", "none") in name:
                raise OSError("connection lost")
        return cls()

    def save_pretrained(self, directory):
        Path(directory).mkdir(parents=True, exist_ok=True)
        (Path(directory) / type(self).__name__).write_text("saved")
        for file in self.files:
            (Path(directory) / file).write_text("saved")
        flag = os.environ.get("DISABLE_SAFETENSORS_CONVERSION", "unset")
        (Path(directory) / "conversion-flag").write_text(flag)

class MarianTokenizer(_Saved):
    files = ("source.spm", "target.spm", "vocab.json")

    def __call__(self, text, **options):
        return {}

    def decode(self, tokens, **options):
        return "\\u3053\\u3093\\u306b\\u3061\\u306f"

class MarianMTModel(_Saved):
    files = ("config.json", "model.safetensors")

    def generate(self, **inputs):
        return [[0]]
"""


def run_model_download(tmp_path, **extra):
    script = tmp_path / "backend" / "install" / "download_models.py"
    script.parent.mkdir(parents=True, exist_ok=True)
    # A copy, so the script's "repository root" is the temporary folder.
    shutil.copy(ROOT / "backend" / "install" / "download_models.py", script)
    (tmp_path / "fake").mkdir(exist_ok=True)
    (tmp_path / "fake" / "transformers.py").write_text(FAKE_TRANSFORMERS, encoding="utf-8")
    env = {**os.environ, "PYTHONPATH": str(tmp_path / "fake"), "PYTHONIOENCODING": "cp1252"}
    env.pop("DISABLE_SAFETENSORS_CONVERSION", None)
    env.pop("HF_HOME", None)
    env.update(extra)

    return subprocess.run(
        [sys.executable, str(script)],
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


def test_a_finished_download_leaves_no_second_copy_behind(tmp_path):
    assert run_model_download(tmp_path).returncode == 0

    assert not (tmp_path / "models" / ".download-cache").exists()


def test_running_again_skips_what_is_installed(tmp_path):
    run_model_download(tmp_path)

    again = run_model_download(tmp_path, FAIL_MODEL="Helsinki")

    assert again.returncode == 0, again.stderr.decode("utf-8", "replace")
    assert b"already installed" in again.stdout


def test_a_failed_download_keeps_its_progress_and_can_be_resumed(tmp_path):
    failed = run_model_download(tmp_path, FAIL_MODEL="ko-en")

    assert failed.returncode == 1
    assert b"connection lost" in failed.stdout
    assert not (tmp_path / "models" / "marian-ko-en").exists()
    # The other two are still installed, and what was fetched is kept for the retry.
    assert (tmp_path / "models" / "marian-zh-en" / "model.safetensors").is_file()
    assert (tmp_path / "models" / ".download-cache").is_dir()

    assert run_model_download(tmp_path).returncode == 0
    assert (tmp_path / "models" / "marian-ko-en" / "model.safetensors").is_file()


def test_a_download_cache_the_user_chose_is_not_deleted(tmp_path):
    cache = tmp_path / "my-cache"

    assert run_model_download(tmp_path, HF_HOME=str(cache)).returncode == 0

    assert (cache / "fetched.txt").is_file()


def test_cli_prints_source_text_into_a_cp1252_pipe():
    program = (
        "import sys; sys.path.insert(0, sys.argv[1]); from backend import cli;"
        "cli.use_utf8_output(); print('\\u3053\\u3093\\u306b\\u3061\\u306f')"
    )
    run = subprocess.run(
        [sys.executable, "-c", program, str(ROOT)],
        env={**os.environ, "PYTHONIOENCODING": "cp1252"}, capture_output=True, timeout=120,
    )

    assert run.returncode == 0, run.stderr.decode("utf-8", "replace")
    assert run.stdout.decode("utf-8").strip() == "こんにちは"
