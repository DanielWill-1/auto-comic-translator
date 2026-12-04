"""Bubble-aware grouping in the pipeline, the `bubble` field in the HTTP contract, and
the cache fingerprint (Phase 4.2). Synthetic scenes and fake pipelines only."""

from __future__ import annotations

import asyncio
import dataclasses
import io
import sys
from pathlib import Path

import cv2
import httpx
import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))

import backend.main as main_module
from backend.cache import TranslationCache, processing_config_fingerprint
from backend.config import BubbleConfig, PipelineConfig
from backend.full_pipeline import (
    FullPipelineResult,
    TranslatedRegion,
    full_pipeline_result_to_dict,
)
from backend.main import app
from backend.ocr import OCRResult
from backend.pipeline import OCRPipeline
from test_bubbles import BLACK, WHITE, canvas, put_text


def make_pipeline(**bubble_options) -> OCRPipeline:
    pipeline = OCRPipeline.__new__(OCRPipeline)
    pipeline.config = PipelineConfig(use_gpu=False, bubbles=BubbleConfig(**bubble_options))
    return pipeline


def line(text: str, box, confidence=0.95, language="ja") -> OCRResult:
    x1, y1, x2, y2 = box
    return OCRResult(
        text=text,
        confidence=confidence,
        bbox=[[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
        language=language,
    )


def rect_of(result: OCRResult):
    xs = [p[0] for p in result.bbox]
    ys = [p[1] for p in result.bbox]
    return (min(xs), min(ys), max(xs), max(ys))


def two_bubbles_scene():
    """Two bubbles side by side at the SAME height, each with two lines of text."""
    image = canvas(900, 420)
    lines = []
    for cx, words in ((230, ("ALPHA ONE", "BETA TWO")), (670, ("GAMMA THREE", "DELTA FOUR"))):
        cv2.ellipse(image, (cx, 210), (190, 150), 0, 0, 360, BLACK, 4, cv2.LINE_AA)
        cv2.ellipse(image, (cx, 210), (187, 147), 0, 0, 360, WHITE, -1, cv2.LINE_AA)
        for index, word in enumerate(words):
            box = put_text(image, word, cx - 80, 150 + index * 70, scale=0.9)
            lines.append(line(word, box))
    return image, lines


# --- grouping ---------------------------------------------------------------------------------


def test_lines_are_grouped_by_bubble_not_by_vertical_position():
    image, lines = two_bubbles_scene()
    legacy = make_pipeline()
    legacy.config.text_group_max_gap_factor = 0  # the original rule: shared height only
    old = legacy._group_by_proximity(list(lines))
    new = make_pipeline()._group_text_regions(list(lines), image=image)

    assert len(new) == 2, "one region per bubble"
    texts = sorted(region.text for region in new)
    assert any("ALPHA" in t and "BETA" in t for t in texts)
    assert any("GAMMA" in t and "DELTA" in t for t in texts)
    assert not any("ALPHA" in t and "GAMMA" in t for t in texts), "bubbles must not be merged"
    assert len(old) < len(new) or any("ALPHA" in r.text and "GAMMA" in r.text for r in old), (
        "the old rule merges across bubbles at the same height; that is what this fixes"
    )


def test_each_region_carries_the_area_of_its_bubble():
    image, lines = two_bubbles_scene()
    left, right = sorted(
        make_pipeline()._group_text_regions(list(lines), image=image), key=lambda r: rect_of(r)[0]
    )
    for region in (left, right):
        assert region.bubble is not None
        x1, y1, x2, y2 = rect_of(region)
        assert region.bubble["x1"] <= x1 and region.bubble["y1"] <= y1
        assert region.bubble["x2"] >= x2 and region.bubble["y2"] >= y2
    assert left.bubble["x2"] < right.bubble["x1"], "each area stays in its own bubble"


def test_a_merged_region_covers_all_its_lines():
    image, lines = two_bubbles_scene()
    regions = make_pipeline()._group_text_regions(list(lines), image=image)
    for region in regions:
        members = [l for l in lines if l.text in region.text]
        assert len(members) == 2
        for member in members:
            mx1, my1, mx2, my2 = rect_of(member)
            rx1, ry1, rx2, ry2 = rect_of(region)
            assert rx1 <= mx1 and ry1 <= my1 and rx2 >= mx2 and ry2 >= my2


def test_lines_with_no_bubble_fall_back_to_proximity_grouping():
    image, lines = two_bubbles_scene()
    # two lines of text drawn on pure noise, close together: no bubble can be found
    rng = np.random.default_rng(5)
    image[330:410, 300:600] = rng.integers(0, 255, size=(80, 300, 3), dtype=np.uint8)
    noise_a = put_text(image, "ART ONE", 330, 335, scale=0.7, color=WHITE)
    # within the proximity rule's 16 px of the first line's centre
    noise_b = put_text(image, "ART TWO", 330, 349, scale=0.7, color=WHITE)
    lines += [line("ART ONE", noise_a), line("ART TWO", noise_b)]

    regions = make_pipeline()._group_text_regions(list(lines), image=image)

    art = [r for r in regions if "ART" in r.text]
    assert len(art) == 1 and "ART ONE" in art[0].text and "ART TWO" in art[0].text
    assert art[0].bubble is None
    assert sum(1 for r in regions if r.bubble is not None) == 2


def test_without_an_image_the_grouping_is_exactly_the_old_one():
    _, lines = two_bubbles_scene()
    pipeline = make_pipeline()
    assert [r.text for r in pipeline._group_text_regions(list(lines))] == [
        r.text for r in pipeline._group_by_proximity(list(lines))
    ]
    assert all(r.bubble is None for r in pipeline._group_text_regions(list(lines)))


def test_with_detection_off_the_result_is_exactly_the_old_one():
    image, lines = two_bubbles_scene()
    off = make_pipeline(enabled=False)
    assert [r.text for r in off._group_text_regions(list(lines), image=image)] == [
        r.text for r in off._group_by_proximity(list(lines))
    ]
    assert all(r.bubble is None for r in off._group_text_regions(list(lines), image=image))


def test_regions_come_back_in_top_to_bottom_order():
    image, lines = two_bubbles_scene()
    regions = make_pipeline()._group_text_regions(list(lines), image=image)
    centers = [(rect_of(r)[1] + rect_of(r)[3]) / 2 for r in regions]
    assert centers == sorted(centers)


def test_no_lines_and_one_line_are_fine():
    image, lines = two_bubbles_scene()
    pipeline = make_pipeline()
    assert pipeline._group_text_regions([], image=image) == []
    (only,) = pipeline._group_text_regions([lines[0]], image=image)
    assert only.text == lines[0].text and only.bubble is not None


def test_grouping_does_not_mutate_its_input():
    image, lines = two_bubbles_scene()
    before = [dataclasses.replace(l) for l in lines]
    make_pipeline()._group_text_regions(lines, image=image)
    assert lines == before and all(l.bubble is None for l in lines)


def test_a_failure_inside_bubble_detection_falls_back_instead_of_failing(monkeypatch):
    image, lines = two_bubbles_scene()
    import backend.pipeline as pipeline_module

    def explode(*args, **kwargs):
        raise RuntimeError("unexpected")

    monkeypatch.setattr(pipeline_module, "detect_bubbles", explode)
    pipeline = make_pipeline()
    regions = pipeline._group_text_regions(list(lines), image=image)
    assert [r.text for r in regions] == [r.text for r in pipeline._group_by_proximity(list(lines))]


def test_the_existing_proximity_behaviour_is_unchanged():
    pipeline = make_pipeline()
    near = [line("one", (10, 10, 50, 30)), line("two", (60, 12, 100, 32))]
    far = [line("one", (10, 10, 50, 30)), line("two", (10, 200, 50, 220))]
    assert len(pipeline._group_by_proximity(list(near))) == 1
    assert len(pipeline._group_by_proximity(list(far))) == 2


# --- the HTTP contract ---------------------------------------------------------------------------


def make_result(bubble):
    return FullPipelineResult(
        api_version="1",
        source_language="ja",
        target_language="en",
        image_width=120,
        image_height=90,
        ocr_time_ms=1.0,
        translation_time_ms=1.0,
        total_time_ms=2.0,
        num_regions=1,
        regions=[
            TranslatedRegion(
                original_text="原文",
                translated_text="Original",
                confidence=0.9,
                bbox=[[10, 10], [50, 10], [50, 30], [10, 30]],
                translation_time_ms=1.0,
                source_language="ja",
                bubble=bubble,
            )
        ],
    )


def test_the_http_contract_adds_bubble_to_every_region():
    area = {"x1": 5, "y1": 5, "x2": 90, "y2": 60}
    (region,) = full_pipeline_result_to_dict(make_result(area))["regions"]
    assert region["bubble"] == area
    (empty,) = full_pipeline_result_to_dict(make_result(None))["regions"]
    assert "bubble" in empty and empty["bubble"] is None


def test_the_cli_json_shape_is_unchanged():
    (region,) = full_pipeline_result_to_dict(make_result({"x1": 1, "y1": 1, "x2": 2, "y2": 2}), legacy_bbox=True)["regions"]
    assert "bubble" not in region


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


def png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (120, 90), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_translate_returns_the_bubble_and_the_cache_keeps_it(monkeypatch, tmp_path):
    area = {"x1": 5, "y1": 5, "x2": 90, "y2": 60}
    calls = []

    class Fake:
        def run(self, image, source_language, target_language):
            calls.append(1)
            return make_result(area)

    monkeypatch.setattr(main_module, "get_full_pipeline", lambda: Fake())
    monkeypatch.setattr(main_module, "_translation_cache", TranslationCache(tmp_path / "c.sqlite3"))
    first, second = post(png()), post(png())
    assert first.json()["regions"][0]["bubble"] == area
    assert second.json()["cache"]["hit"] is True
    assert second.json()["regions"][0]["bubble"] == area, "a cache hit must keep the bubble"
    assert len(calls) == 1


# --- cache ---------------------------------------------------------------------------------------


def test_the_cache_fingerprint_depends_on_bubble_detection():
    on = processing_config_fingerprint(PipelineConfig(use_gpu=False))
    off = processing_config_fingerprint(PipelineConfig(use_gpu=False, bubbles=BubbleConfig(enabled=False)))
    tuned = processing_config_fingerprint(PipelineConfig(use_gpu=False, bubbles=BubbleConfig(coverage=0.9)))
    assert len({on, off, tuned}) == 3


def test_bubble_settings_are_documented_defaults():
    config = BubbleConfig()
    assert config.coverage == 0.97
    assert config.leak_factor == 40.0
    assert 0 < config.ring_uniformity <= 1
