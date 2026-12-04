"""oneDNN for CPU OCR: on by default, switchable, and survivable when it fails.

Fake ``paddleocr`` package only: no model is loaded.
"""

from __future__ import annotations

import sys

import numpy as np
import pytest

import backend.config as config
from backend.ocr import OCREngine
from tests.backend.test_ocr_profile import install_fake_paddleocr3, install_models

IMAGE = np.zeros((100, 100, 3), dtype=np.uint8)


@pytest.fixture
def readers(monkeypatch, tmp_path):
    """Fake readers whose inference fails while ``broken(options)`` says so."""
    options = install_fake_paddleocr3(monkeypatch, tmp_path)
    install_models(tmp_path, "japan", "accurate")
    monkeypatch.setattr(config, "OCR_PROFILE", "accurate")
    monkeypatch.setattr(config, "OCR_ONEDNN", True)
    base = sys.modules["paddleocr"].PaddleOCR
    state = {
        "options": options,
        "broken": lambda kwargs: False,
        "error": NotImplementedError("(Unimplemented) at onednn_instruction.cc"),
        "calls": 0,
    }

    class Reader(base):
        def __init__(self, **kwargs):
            super().__init__(**kwargs)
            self.kwargs = kwargs

        def ocr(self, image):
            state["calls"] += 1
            if state["broken"](self.kwargs):
                raise state["error"]
            return []

    sys.modules["paddleocr"].PaddleOCR = Reader
    return state


def mkldnn(state):
    return [options["enable_mkldnn"] for options in state["options"]]


def test_onednn_is_on_by_default_on_cpu(readers):
    OCREngine(use_gpu=False).recognize(IMAGE, source_language="ja")
    assert mkldnn(readers) == [True]
    # More than one cached shape costs gigabytes over a chapter for no speed.
    assert readers["options"][0]["mkldnn_cache_capacity"] == 1


def test_the_switch_and_a_gpu_turn_it_off(readers, monkeypatch):
    OCREngine(use_gpu=True).recognize(IMAGE, source_language="ja")
    monkeypatch.setattr(config, "OCR_ONEDNN", False)
    OCREngine(use_gpu=False).recognize(IMAGE, source_language="ja")
    assert mkldnn(readers) == [False, False]


def test_a_onednn_failure_falls_back_once_and_stays_off(readers):
    readers["broken"] = lambda kwargs: kwargs["enable_mkldnn"]
    engine = OCREngine(use_gpu=False)

    engine.recognize(IMAGE, source_language="ja")
    engine.recognize(IMAGE, source_language="ja")

    assert mkldnn(readers) == [True, False]
    assert readers["calls"] == 3


def test_when_both_attempts_fail_the_first_error_is_reported_and_onednn_stays_on(readers):
    readers["broken"] = lambda kwargs: True
    engine = OCREngine(use_gpu=False)

    with pytest.raises(NotImplementedError, match="onednn_instruction"):
        engine.recognize(IMAGE, source_language="ja")
    readers["broken"] = lambda kwargs: False
    engine.recognize(IMAGE, source_language="ja")

    # The next request reuses the original oneDNN reader.
    assert mkldnn(readers) == [True, False]
    assert readers["calls"] == 3


def test_an_unrelated_error_is_not_retried(readers):
    readers["broken"] = lambda kwargs: True
    readers["error"] = TypeError("inference failed inside reader")

    with pytest.raises(TypeError, match="inference failed inside reader"):
        OCREngine(use_gpu=False).recognize(IMAGE, source_language="ja")

    assert mkldnn(readers) == [True]
    assert readers["calls"] == 1
