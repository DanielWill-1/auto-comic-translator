"""Which results with fallback regions may be cached (decision D1, Phase 4.4)."""

from __future__ import annotations

import asyncio
import io

import httpx
import pytest
from PIL import Image

import backend.main as main_module
from backend.cache import TranslationCache, is_cacheable_result
from backend.full_pipeline import (
    FullPipelineResult,
    TranslatedRegion,
    fallbacks_are_repeatable,
    full_pipeline_result_to_dict,
)
from backend.main import app


def region(status="ok", reason=None, text="原文"):
    return TranslatedRegion(
        original_text=text,
        translated_text="Hello" if status == "ok" else text,
        confidence=0.9,
        bbox=[[1, 1], [20, 1], [20, 20], [1, 20]],
        translation_time_ms=1.0,
        source_language="ja",
        translation_status=status,
        fallback_reason=reason,
    )


def result(*regions):
    return FullPipelineResult(
        api_version="1",
        source_language="ja",
        target_language="en",
        image_width=40,
        image_height=40,
        ocr_time_ms=1.0,
        translation_time_ms=1.0,
        total_time_ms=2.0,
        num_regions=len(regions),
        regions=list(regions),
    )


@pytest.mark.parametrize(
    "regions, expected",
    [
        ([], True),
        ([region()], True),
        ([region(), region("fallback", "babble")], True),
        ([region("fallback", "babble")], True),
        ([region("fallback")], False),
        ([region("fallback", "babble"), region("fallback")], False),
        ([region("fallback", "something-new")], False),
    ],
)
def test_only_results_whose_fallbacks_would_repeat_qualify(regions, expected):
    assert fallbacks_are_repeatable(result(*regions)) is expected


def test_the_reason_is_internal_and_never_serialized():
    payload = full_pipeline_result_to_dict(result(region("fallback", "babble")))
    assert "fallback_reason" not in payload["regions"][0]
    assert payload["regions"][0]["translation_status"] == "fallback"


def test_a_fallback_result_is_refused_unless_declared_repeatable():
    payload = full_pipeline_result_to_dict(result(region("fallback", "babble")))
    assert is_cacheable_result(payload) is False
    assert is_cacheable_result(payload, allow_fallback=True) is True


def test_an_unknown_status_is_refused_even_then():
    payload = full_pipeline_result_to_dict(result(region()))
    payload["regions"][0]["translation_status"] = "weird"
    assert is_cacheable_result(payload, allow_fallback=True) is False


def png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (120, 120), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def post(image: bytes):
    async def send():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            return await client.post(
                "/translate",
                files={"image": ("p.png", image, "image/png")},
                data={"source_language": "ja", "target_language": "en"},
            )

    return asyncio.run(send())


def serve(monkeypatch, tmp_path, pipeline_result):
    class Fake:
        calls = 0

        def run(self, image, source_language, target_language):
            Fake.calls += 1
            return pipeline_result

    monkeypatch.setattr(main_module, "get_full_pipeline", lambda: Fake())
    monkeypatch.setattr(
        main_module, "_translation_cache", TranslationCache(tmp_path / "cache.sqlite3")
    )
    return Fake


def test_a_babble_fallback_page_is_cached_and_read_back(monkeypatch, tmp_path):
    fake = serve(monkeypatch, tmp_path, result(region(), region("fallback", "babble", "ノイズ")))
    first, second = post(png()), post(png())
    assert first.json()["cache"]["hit"] is False
    assert second.json()["cache"]["hit"] is True
    assert [r["translation_status"] for r in second.json()["regions"]] == ["ok", "fallback"]
    assert fake.calls == 1


def test_a_model_failure_is_retried_every_time(monkeypatch, tmp_path):
    fake = serve(monkeypatch, tmp_path, result(region(), region("fallback")))
    first, second = post(png()), post(png())
    assert first.json()["cache"]["hit"] is False
    assert second.json()["cache"]["hit"] is False
    assert fake.calls == 2


def test_the_marian_provider_labels_babble_and_not_a_missing_model(monkeypatch):
    from backend.translate import MarianMTProvider

    provider = MarianMTProvider()

    def missing(model_key):
        raise FileNotFoundError(model_key)

    monkeypatch.setattr(provider, "_load_model", missing)
    outcome = provider.translate(["こんにちは"], "ja", "en")[0]
    assert outcome.status == "fallback" and outcome.fallback_reason is None
