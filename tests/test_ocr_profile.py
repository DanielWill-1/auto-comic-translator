"""OCR model profiles: ``accurate`` (default) and the opt-in ``fast`` set.

Fake ``paddleocr`` packages only: no model is loaded and nothing is downloaded.
"""

from __future__ import annotations

import sys
from types import ModuleType

import pytest

import backend.config as config
import backend.ocr as ocr_module
from backend.cache import processing_config_fingerprint
from backend.ocr import (
    OCREngine,
    _paddlex_model_directories,
    is_reader_available,
    paddleocr3_model_names,
)

ACCURATE = {
    "korean": ("PP-OCRv5_server_det", "korean_PP-OCRv5_mobile_rec"),
    "japan": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
    "ch": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
    "chinese_cht": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
}
FAST = {
    "korean": ("PP-OCRv5_mobile_det", "korean_PP-OCRv5_mobile_rec"),
    "japan": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
    "ch": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
    "chinese_cht": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
}


def install_fake_paddleocr3(monkeypatch, tmp_path):
    reader_options: list[dict] = []

    class FakePaddleOCR:
        def __init__(self, **kwargs):
            reader_options.append(kwargs)

    package = ModuleType("paddleocr")
    package.__version__ = "3.7.0"
    package.PaddleOCR = FakePaddleOCR
    monkeypatch.setitem(sys.modules, "paddleocr", package)
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", str(tmp_path))
    return reader_options


def install_models(tmp_path, language, profile):
    for _, directory in _paddlex_model_directories(language, tmp_path, profile):
        directory.mkdir(parents=True, exist_ok=True)
        for filename in ("inference.yml", "inference.json", "inference.pdiparams"):
            (directory / filename).write_bytes(b"local model")


def test_default_profile_is_accurate_and_keeps_the_original_models():
    assert config.OCR_PROFILE == "accurate"
    for language, names in ACCURATE.items():
        assert paddleocr3_model_names(language) == names
        assert paddleocr3_model_names(language, "accurate") == names


def test_fast_profile_uses_the_smaller_models():
    for language, names in FAST.items():
        assert paddleocr3_model_names(language, "fast") == names


def test_fast_profile_never_uses_the_tiny_models():
    """Measured on the bundled samples: tiny reads Japanese as garbage."""
    used = {name for names in FAST.values() for name in names}
    assert not any("tiny" in name for name in used)


@pytest.mark.parametrize("raw", ["fast", "FAST", " accurate ", "Accurate"])
def test_profile_env_is_case_and_space_insensitive(monkeypatch, raw):
    monkeypatch.setenv("ACT_OCR_PROFILE", raw)
    assert config._ocr_profile_from_env() == raw.strip().lower()


def test_profile_env_defaults_to_accurate(monkeypatch):
    monkeypatch.delenv("ACT_OCR_PROFILE", raising=False)
    assert config._ocr_profile_from_env() == "accurate"


@pytest.mark.parametrize("raw", ["tiny", "", "medium", "1"])
def test_unknown_profile_is_rejected_at_startup(monkeypatch, raw):
    monkeypatch.setenv("ACT_OCR_PROFILE", raw)
    with pytest.raises(ValueError, match="ACT_OCR_PROFILE"):
        config._ocr_profile_from_env()


def test_directories_follow_the_selected_profile(tmp_path):
    fast = _paddlex_model_directories("japan", tmp_path, "fast")
    accurate = _paddlex_model_directories("japan", tmp_path, "accurate")
    assert [name for name, _ in fast] == list(FAST["japan"])
    assert [name for name, _ in accurate] == list(ACCURATE["japan"])


def test_fast_profile_needs_its_own_local_models(monkeypatch, tmp_path):
    """Having the accurate models installed does not make the fast profile ready."""
    install_fake_paddleocr3(monkeypatch, tmp_path)
    install_models(tmp_path, "japan", "accurate")

    monkeypatch.setattr(config, "OCR_PROFILE", "accurate")
    assert is_reader_available("ja") is True

    monkeypatch.setattr(config, "OCR_PROFILE", "fast")
    assert is_reader_available("ja") is False

    install_models(tmp_path, "japan", "fast")
    assert is_reader_available("ja") is True


def test_missing_fast_models_fail_with_the_download_disabled_message(
    monkeypatch, tmp_path
):
    reader_options = install_fake_paddleocr3(monkeypatch, tmp_path)
    install_models(tmp_path, "japan", "accurate")
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")

    with pytest.raises(FileNotFoundError, match="PP-OCRv6_small_det.*downloads are disabled"):
        OCREngine(use_gpu=False)._get_reader("ja")

    assert reader_options == []


def test_reader_is_built_from_the_fast_model_directories(monkeypatch, tmp_path):
    reader_options = install_fake_paddleocr3(monkeypatch, tmp_path)
    install_models(tmp_path, "japan", "fast")
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")

    OCREngine(use_gpu=False)._get_reader("ja")

    (options,) = reader_options
    assert options["text_detection_model_name"] == "PP-OCRv6_small_det"
    assert options["text_recognition_model_name"] == "PP-OCRv6_small_rec"
    assert options["text_detection_model_dir"].endswith("PP-OCRv6_small_det")
    assert options["enable_mkldnn"] is False


def test_auto_mode_still_runs_a_shared_model_set_once_under_fast(monkeypatch, tmp_path):
    install_fake_paddleocr3(monkeypatch, tmp_path)
    for language in ("japan", "korean"):
        install_models(tmp_path, language, "fast")
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")

    engine = OCREngine(use_gpu=False)

    assert engine._auto_lang_keys() == ["ko", "ja"]
    assert ocr_module._reader_model_signature("ja") == ocr_module._reader_model_signature("zh")


def test_cache_fingerprint_changes_with_the_profile(monkeypatch):
    monkeypatch.setattr(config, "OCR_PROFILE", "accurate")
    accurate = processing_config_fingerprint()
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")
    fast = processing_config_fingerprint()
    monkeypatch.setattr(config, "OCR_PROFILE", "accurate")
    assert accurate != fast
    assert processing_config_fingerprint() == accurate
