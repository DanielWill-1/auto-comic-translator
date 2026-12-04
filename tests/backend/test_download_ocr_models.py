"""The OCR model setup script, with PaddleOCR replaced by a stand-in. No network."""

import os
import sys
import types
from pathlib import Path

import pytest

from backend import ocr
from backend.install import download_ocr_models as setup


def install(root: Path, name: str) -> None:
    directory = root / "official_models" / name
    directory.mkdir(parents=True, exist_ok=True)
    for file in ("inference.yml", "inference.pdiparams", "inference.json"):
        (directory / file).write_text("x")


@pytest.fixture
def cache(tmp_path, monkeypatch):
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", str(tmp_path))
    return tmp_path


def fake_paddle(monkeypatch, cache, built, fails=False):
    class PaddleOCR:
        def __init__(self, **options):
            built.append(options)
            if fails:
                raise OSError("no network")
            install(cache, options["text_detection_model_name"])
            install(cache, options["text_recognition_model_name"])

    monkeypatch.setitem(sys.modules, "paddleocr", types.SimpleNamespace(PaddleOCR=PaddleOCR))


def test_it_installs_exactly_the_models_the_backend_reads_with(cache, monkeypatch, capsys):
    built = []
    fake_paddle(monkeypatch, cache, built)

    assert setup.main([]) == 0

    wanted = {name for pair in ocr._PADDLEOCR3_MODEL_NAMES.values() for name in pair}
    assert {p.name for p in (cache / "official_models").iterdir()} == wanted
    # Japanese and Chinese share a model set, so it is built once.
    assert len(built) == len(set(ocr._PADDLEOCR3_MODEL_NAMES.values()))
    for language in ("korean", "japan", "ch", "chinese_cht"):
        for name, directory in ocr._paddlex_model_directories(language, profile="accurate"):
            ocr._require_local_paddlex_model(name, directory)


def test_fast_adds_the_fast_mode_models(cache, monkeypatch):
    fake_paddle(monkeypatch, cache, [])

    assert setup.main(["--fast"]) == 0

    installed = {p.name for p in (cache / "official_models").iterdir()}
    for pair in ocr._PADDLEOCR3_FAST_MODEL_NAMES.values():
        assert set(pair) <= installed


def test_running_again_downloads_nothing(cache, monkeypatch):
    built = []
    fake_paddle(monkeypatch, cache, built)
    setup.main([])
    built.clear()

    assert setup.main([]) == 0
    assert built == []


def test_check_only_reports(cache, monkeypatch, capsys):
    built = []
    fake_paddle(monkeypatch, cache, built)

    assert setup.main(["--check"]) == 1

    assert built == []
    assert "MISSING" in capsys.readouterr().out


def test_new_models_are_kept_inside_the_project(tmp_path, monkeypatch):
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", "placeholder")
    monkeypatch.delenv("PADDLE_PDX_CACHE_HOME")
    monkeypatch.setattr(setup.config, "PROJECT_PADDLE_HOME", tmp_path / "project")
    monkeypatch.setattr(Path, "home", lambda: tmp_path / "home")
    fake_paddle(monkeypatch, tmp_path / "project", [])

    assert setup.main([]) == 0

    assert os.environ["PADDLE_PDX_CACHE_HOME"] == str(tmp_path / "project")


def test_models_already_in_the_users_cache_are_not_downloaded_again(tmp_path, monkeypatch):
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", "placeholder")
    monkeypatch.delenv("PADDLE_PDX_CACHE_HOME")
    monkeypatch.setattr(setup.config, "PROJECT_PADDLE_HOME", tmp_path / "project")
    monkeypatch.setattr(Path, "home", lambda: tmp_path / "home")
    for pair in ocr._PADDLEOCR3_MODEL_NAMES.values():
        for name in pair:
            install(tmp_path / "home" / ".paddlex", name)
    built = []
    fake_paddle(monkeypatch, tmp_path / "project", built)

    assert setup.main([]) == 0

    assert built == []
    assert not (tmp_path / "project").exists()


def test_a_failed_download_is_reported_and_fails_the_script(cache, monkeypatch, capsys):
    fake_paddle(monkeypatch, cache, [], fails=True)

    assert setup.main([]) == 1

    output = capsys.readouterr().out
    assert "no network" in output
    assert "not installed" in output
