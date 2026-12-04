"""Per-request OCR profile ("Fast mode" in the popup).

Fake pipelines and fake ``paddleocr`` only: no model is loaded and nothing is
downloaded.
"""

from __future__ import annotations

import asyncio
import io
import sys
from types import ModuleType

import httpx
import pytest
from PIL import Image

import backend.config as config
import backend.main as main_module
import backend.ocr as ocr_module
from backend.cache import TranslationCache
from backend.main import app
from backend.ocr import (
    OCREngine,
    _paddlex_model_directories,
    active_ocr_profile,
    use_ocr_profile,
)
from tests.backend.test_cache import api_result


def png(color="white") -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (120, 90), color).save(buffer, format="PNG")
    return buffer.getvalue()


def post(path, image, **data):
    async def send():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            return await client.post(
                path,
                files={"image": ("page.png", image, "image/png")},
                data={"source_language": "ja", "target_language": "en", **data},
            )

    return asyncio.run(send())


def get(path):
    async def send():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            return await client.get(path)

    return asyncio.run(send())


class ProfileRecordingPipeline:
    """Records which profile was in effect inside the worker thread."""

    def __init__(self):
        self.profiles: list[str] = []

    def run(self, image, source_language, target_language):
        self.profiles.append(active_ocr_profile())
        return api_result(source_language=source_language)


@pytest.fixture
def pipeline(monkeypatch, tmp_path):
    recorder = ProfileRecordingPipeline()
    monkeypatch.setattr(main_module, "get_full_pipeline", lambda: recorder)
    monkeypatch.setattr(
        main_module, "_translation_cache", TranslationCache(tmp_path / "cache.sqlite3")
    )
    return recorder


# --- the context-scoped override ----------------------------------------------------


def test_the_override_applies_inside_the_block_only():
    assert active_ocr_profile() == "accurate"
    with use_ocr_profile("fast"):
        assert active_ocr_profile() == "fast"
        with use_ocr_profile("accurate"):
            assert active_ocr_profile() == "accurate"
        assert active_ocr_profile() == "fast"
    assert active_ocr_profile() == "accurate"


def test_none_means_the_server_default(monkeypatch):
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")
    with use_ocr_profile(None):
        assert active_ocr_profile() == "fast"


def test_an_unknown_profile_is_rejected_and_nothing_leaks():
    with pytest.raises(ValueError, match="Unknown OCR profile"):
        with use_ocr_profile("turbo"):
            pass
    assert active_ocr_profile() == "accurate"


def test_the_override_is_restored_after_an_exception():
    with pytest.raises(RuntimeError):
        with use_ocr_profile("fast"):
            raise RuntimeError("boom")
    assert active_ocr_profile() == "accurate"


def test_the_override_reaches_worker_threads_and_stays_per_task():
    async def scenario():
        async def request(profile):
            with use_ocr_profile(profile):
                await asyncio.sleep(0)
                return await asyncio.to_thread(active_ocr_profile)

        return await asyncio.gather(request("fast"), request("accurate"), request(None))

    assert asyncio.run(scenario()) == ["fast", "accurate", "accurate"]


# --- readers are cached per profile ----------------------------------------------------


def install_fake_paddleocr3(monkeypatch, tmp_path, profiles=("accurate", "fast")):
    built: list[str] = []

    class FakePaddleOCR:
        def __init__(self, **kwargs):
            built.append(kwargs["text_detection_model_name"])

    package = ModuleType("paddleocr")
    package.__version__ = "3.7.0"
    package.PaddleOCR = FakePaddleOCR
    monkeypatch.setitem(sys.modules, "paddleocr", package)
    monkeypatch.setenv("PADDLE_PDX_CACHE_HOME", str(tmp_path))
    for profile in profiles:
        for language in ("japan", "korean"):
            for _, directory in _paddlex_model_directories(language, tmp_path, profile):
                directory.mkdir(parents=True, exist_ok=True)
                for name in ("inference.yml", "inference.json", "inference.pdiparams"):
                    (directory / name).write_bytes(b"local model")
    return built


def test_each_profile_gets_its_own_reader_and_both_coexist(monkeypatch, tmp_path):
    built = install_fake_paddleocr3(monkeypatch, tmp_path)
    engine = OCREngine(use_gpu=False)

    default_reader = engine._get_reader("ja")
    with use_ocr_profile("fast"):
        fast_reader = engine._get_reader("ja")
        assert engine._get_reader("ja") is fast_reader, "built once per profile"
    assert engine._get_reader("ja") is default_reader

    assert default_reader is not fast_reader
    assert built == ["PP-OCRv6_medium_det", "PP-OCRv6_small_det"]
    assert set(engine._readers) == {"ja", "fast:ja"}


def test_the_default_profile_keeps_the_plain_reader_key(monkeypatch, tmp_path):
    """`/ready` and the tests inspect `_readers` by plain language key."""
    install_fake_paddleocr3(monkeypatch, tmp_path)
    engine = OCREngine(use_gpu=False)
    engine._get_reader("ja")
    assert "ja" in engine._readers

    with use_ocr_profile("accurate"):
        assert engine._reader_key("ja") == "ja"


def test_when_the_server_default_is_fast_accurate_gets_the_prefixed_key(
    monkeypatch, tmp_path
):
    install_fake_paddleocr3(monkeypatch, tmp_path)
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")
    engine = OCREngine(use_gpu=False)
    engine._get_reader("ja")
    with use_ocr_profile("accurate"):
        engine._get_reader("ja")
    assert set(engine._readers) == {"ja", "accurate:ja"}


def test_availability_is_reported_per_profile(monkeypatch, tmp_path):
    install_fake_paddleocr3(monkeypatch, tmp_path, profiles=("accurate",))
    result = OCREngine(use_gpu=False).available_languages_by_profile()
    assert result["accurate"] == ["ko", "ja", "zh", "zh-Hant"]
    assert result["fast"] == []

    install_fake_paddleocr3(monkeypatch, tmp_path, profiles=("accurate", "fast"))
    assert OCREngine(use_gpu=False).available_languages_by_profile()["fast"] == [
        "ko",
        "ja",
        "zh",
        "zh-Hant",
    ]


def test_a_missing_fast_model_is_unavailable_only_under_fast(monkeypatch, tmp_path):
    install_fake_paddleocr3(monkeypatch, tmp_path)
    # Korean's two profiles share the recognition model; only the detector differs.
    _, detector_directory = _paddlex_model_directories("korean", tmp_path, "fast")[0]
    assert detector_directory.name == "PP-OCRv5_mobile_det"
    for child in detector_directory.iterdir():
        child.unlink()
    result = OCREngine(use_gpu=False).available_languages_by_profile()
    assert "ko" in result["accurate"]
    assert "ko" not in result["fast"]
    assert "ja" in result["fast"]


# --- HTTP: /translate ----------------------------------------------------------------


def test_translate_uses_the_requested_profile_inside_the_worker(pipeline):
    assert post("/translate", png(), ocr_profile="fast").status_code == 200
    assert post("/translate", png("black"), ocr_profile="accurate").status_code == 200
    assert pipeline.profiles == ["fast", "accurate"]


def test_translate_without_a_profile_uses_the_server_default(pipeline, monkeypatch):
    post("/translate", png())
    monkeypatch.setattr(config, "OCR_PROFILE", "fast")
    post("/translate", png("black"))
    assert pipeline.profiles == ["accurate", "fast"]


@pytest.mark.parametrize("value", ["", "  "])
def test_an_empty_profile_means_the_default(pipeline, value):
    assert post("/translate", png(), ocr_profile=value).status_code == 200
    assert pipeline.profiles == ["accurate"]


def test_the_profile_name_is_case_and_space_insensitive(pipeline):
    assert post("/translate", png(), ocr_profile=" FAST ").status_code == 200
    assert pipeline.profiles == ["fast"]


@pytest.mark.parametrize("value", ["turbo", "tiny", "medium", "1", "fast;drop"])
def test_an_unknown_profile_is_a_clean_400(pipeline, value):
    response = post("/translate", png(), ocr_profile=value)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "UNSUPPORTED_OCR_PROFILE"
    assert pipeline.profiles == [], "no inference may run for a rejected request"


def test_an_overlong_profile_value_is_truncated_in_the_error(pipeline):
    response = post("/translate", png(), ocr_profile="x" * 5000)
    assert response.status_code == 400
    assert len(response.json()["error"]["message"]) < 300


def test_profiles_do_not_share_cache_entries(pipeline):
    image = png()
    first_fast = post("/translate", image, ocr_profile="fast")
    second_fast = post("/translate", image, ocr_profile="fast")
    accurate = post("/translate", image, ocr_profile="accurate")
    again_accurate = post("/translate", image, ocr_profile="accurate")

    assert first_fast.json()["cache"]["hit"] is False
    assert second_fast.json()["cache"]["hit"] is True
    assert accurate.json()["cache"]["hit"] is False, "fast results must not answer accurate"
    assert again_accurate.json()["cache"]["hit"] is True
    assert pipeline.profiles == ["fast", "accurate"]


def test_the_default_and_an_explicit_default_share_a_cache_entry(pipeline):
    image = png()
    post("/translate", image)
    assert post("/translate", image, ocr_profile="accurate").json()["cache"]["hit"] is True


def test_the_profile_never_leaks_between_requests(pipeline):
    post("/translate", png(), ocr_profile="fast")
    assert active_ocr_profile() == "accurate"
    post("/translate", png("black"))
    assert pipeline.profiles == ["fast", "accurate"]


# --- HTTP: /ocr and /ready ------------------------------------------------------------


def test_ocr_endpoint_honours_the_profile(monkeypatch):
    seen = []

    class FakeOcrPipeline:
        def run_with_grouping(self, image, source_language):
            seen.append(active_ocr_profile())
            return ocr_module.OCRResponse(
                results=[],
                source_language=source_language,
                num_text_regions=0,
                average_confidence=0.0,
                processing_time_ms=0.0,
            )

        run = run_with_grouping

    monkeypatch.setattr(main_module, "get_ocr_pipeline", lambda: FakeOcrPipeline())
    assert post("/ocr", png(), ocr_profile="fast").status_code == 200
    assert post("/ocr", png()).status_code == 200
    assert seen == ["fast", "accurate"]
    assert post("/ocr", png(), ocr_profile="nope").status_code == 400


def test_ready_reports_languages_per_profile(monkeypatch, tmp_path):
    install_fake_paddleocr3(monkeypatch, tmp_path, profiles=("accurate",))
    body = get("/ready").json()
    assert body["ocr_profile"] == "accurate"
    assert set(body["ocr_profiles"]) == {"accurate", "fast"}
    assert body["ocr_profiles"]["fast"] == []
    assert "ja" in body["ocr_profiles"]["accurate"]
