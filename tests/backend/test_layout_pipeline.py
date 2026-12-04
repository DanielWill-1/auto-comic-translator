"""Reading order in the pipeline and the HTTP contract (Phase 4.3)."""

from __future__ import annotations

import asyncio
import dataclasses
import io
import sys
from pathlib import Path

import httpx
import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))

import backend.main as main_module
from backend.cache import TranslationCache, processing_config_fingerprint
from backend.config import BubbleConfig, LayoutConfig, PipelineConfig
from backend.full_pipeline import FullPipelineResult, TranslatedRegion, full_pipeline_result_to_dict
from backend.main import app
from backend.ocr import OCRResult
from backend.pipeline import OCRPipeline
from test_layout import make_page


def make_pipeline(**layout_options) -> OCRPipeline:
    pipeline = OCRPipeline.__new__(OCRPipeline)
    pipeline.config = PipelineConfig(
        use_gpu=False,
        bubbles=BubbleConfig(enabled=False),  # these tests are about ordering, not bubbles
        layout=LayoutConfig(**layout_options),
    )
    return pipeline


def line(text, box, language="ja", confidence=0.95):
    x1, y1, x2, y2 = box
    return OCRResult(
        text=text,
        confidence=confidence,
        bbox=[[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
        language=language,
    )


def rect_of(result):
    xs = [p[0] for p in result.bbox]
    ys = [p[1] for p in result.bbox]
    return (min(xs), min(ys), max(xs), max(ys))


# --- the order lines are joined in (the regression 4.2's grouping exposed) --------------------------


def test_a_centred_caption_is_joined_top_to_bottom():
    """Real sample: lines at x 166, 46, 51 were joined by left edge, putting the first last."""
    pipeline = make_pipeline()
    merged = pipeline._merge_group(
        [
            line("여느때와 다름없는", (46, 108, 437, 195), "ko"),
            line("그날도", (166, 36, 317, 108), "ko"),
            line("평화로운 오후였다", (51, 201, 435, 269), "ko"),
        ]
    )
    assert merged.text == "그날도 여느때와 다름없는 평화로운 오후였다"


def test_the_columns_of_a_vertical_bubble_are_joined_right_to_left():
    pipeline = make_pipeline()
    merged = pipeline._merge_group(
        [line("こね鉢！！", (40, 74, 71, 167)), line("そば用", (70, 74, 102, 147))]
    )
    assert merged.text == "そば用 こね鉢！！"


def test_a_wide_horizontal_group_is_not_treated_as_vertical():
    pipeline = make_pipeline()
    merged = pipeline._merge_group(
        [line("right half", (200, 10, 400, 40), "en"), line("left half", (0, 12, 190, 42), "en")]
    )
    assert merged.text == "left half right half"


def test_merging_keeps_the_union_box_and_average_confidence():
    pipeline = make_pipeline()
    merged = pipeline._merge_group(
        [line("a", (0, 0, 10, 50), confidence=0.9), line("b", (20, 0, 30, 50), confidence=0.7)]
    )
    assert rect_of(merged) == (0, 0, 30, 50)
    assert merged.confidence == pytest.approx(0.8)


# --- ordering regions on a page --------------------------------------------------------------------------


def two_panel_image():
    return make_page(600, 800, [(20, 20, 290, 780), (320, 20, 580, 780)])


def test_regions_are_ordered_panel_by_panel_for_a_japanese_page():
    pipeline = make_pipeline()
    results = [
        line("left top", (60, 60, 120, 100)),
        line("right top", (400, 80, 460, 120)),
        line("left bottom", (60, 300, 120, 340)),
        line("right bottom", (400, 320, 460, 360)),
    ]
    ordered, layout = pipeline._order_regions(results, two_panel_image())
    assert [r.text for r in ordered] == ["right top", "right bottom", "left top", "left bottom"]
    assert layout["reading_direction"] == "rtl"
    assert len(layout["panels"]) == 2


def test_a_non_japanese_page_reads_left_to_right():
    pipeline = make_pipeline()
    results = [
        line("right", (400, 80, 460, 120), "zh"),
        line("left", (60, 60, 120, 100), "zh"),
    ]
    ordered, layout = pipeline._order_regions(results, two_panel_image())
    assert [r.text for r in ordered] == ["left", "right"]
    assert layout["reading_direction"] == "ltr"


def test_each_region_knows_its_panel():
    pipeline = make_pipeline()
    results = [line("a", (60, 60, 120, 100)), line("b", (400, 80, 460, 120))]
    ordered, layout = pipeline._order_regions(results, two_panel_image())
    panels = layout["panels"]
    for region in ordered:
        panel = panels[region.panel]
        x1, y1, x2, y2 = rect_of(region)
        assert panel["x1"] <= (x1 + x2) / 2 <= panel["x2"]
        assert panel["y1"] <= (y1 + y2) / 2 <= panel["y2"]


def test_panels_in_the_layout_are_plain_integer_rectangles():
    pipeline = make_pipeline()
    _, layout = pipeline._order_regions([line("a", (60, 60, 120, 100))], two_panel_image())
    for panel in layout["panels"]:
        assert set(panel) == {"x1", "y1", "x2", "y2"}
        assert all(type(v) is int for v in panel.values())


def test_ordering_does_not_mutate_its_input():
    pipeline = make_pipeline()
    results = [line("a", (60, 60, 120, 100)), line("b", (400, 80, 460, 120))]
    before = [dataclasses.replace(r) for r in results]
    pipeline._order_regions(results, two_panel_image())
    assert results == before


def test_with_layout_analysis_off_the_order_and_panels_are_untouched():
    pipeline = make_pipeline(enabled=False)
    results = [line("right", (400, 80, 460, 120)), line("left", (60, 60, 120, 100))]
    ordered, layout = pipeline._order_regions(results, two_panel_image())
    assert ordered == results
    assert layout is None
    assert all(r.panel is None for r in ordered)


def test_no_regions_gives_no_layout():
    assert make_pipeline()._order_regions([], two_panel_image()) == ([], None)


def test_a_failure_in_ordering_keeps_the_grouping_order_instead_of_failing(monkeypatch):
    import backend.pipeline as pipeline_module

    def explode(*args, **kwargs):
        raise RuntimeError("unexpected")

    monkeypatch.setattr(pipeline_module, "order_page", explode)
    results = [line("a", (60, 60, 120, 100)), line("b", (400, 80, 460, 120))]
    ordered, layout = make_pipeline()._order_regions(results, two_panel_image())
    assert ordered == results and layout is None


def test_a_page_with_one_panel_still_reports_it_and_orders_columns_right_to_left():
    crop = np.full((300, 300, 3), 255, dtype=np.uint8)
    results = [line("left col", (20, 20, 50, 200)), line("right col", (80, 20, 110, 200))]
    ordered, layout = make_pipeline()._order_regions(results, crop)
    assert [r.text for r in ordered] == ["right col", "left col"]
    assert len(layout["panels"]) == 1 and all(r.panel == 0 for r in ordered)


# --- the full chain: grouping, then ordering, as the pipeline runs it -----------------------------------


def test_grouping_then_ordering_gives_reading_order_end_to_end():
    pipeline = make_pipeline()
    image = two_panel_image()
    lines = [
        line("こね鉢", (60, 100, 90, 200)),
        line("そば用", (100, 100, 130, 200)),  # right column of the left panel's bubble
        line("全部", (400, 100, 430, 200)),
        line("ラーメンを", (440, 100, 470, 200)),  # right column of the right panel
    ]
    grouped = pipeline._group_text_regions(list(lines), image=image)
    ordered, _ = pipeline._order_regions(grouped, image)
    # Bubble detection is off here, so grouping is by height; the two panels' lines are far
    # apart sideways and stay separate regions. The right panel's column comes first.
    assert [r.text for r in ordered] == ["ラーメンを 全部", "そば用 こね鉢"]


# --- the HTTP contract ------------------------------------------------------------------------------------


def make_result(layout, panel):
    return FullPipelineResult(
        api_version="1",
        source_language="ja",
        target_language="en",
        image_width=600,
        image_height=800,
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
                panel=panel,
            )
        ],
        layout=layout,
    )


LAYOUT = {"reading_direction": "rtl", "panels": [{"x1": 0, "y1": 0, "x2": 300, "y2": 800}]}


def test_the_http_contract_adds_panel_and_layout():
    payload = full_pipeline_result_to_dict(make_result(LAYOUT, 0))
    assert payload["layout"] == LAYOUT
    assert payload["regions"][0]["panel"] == 0


def test_they_are_null_when_layout_analysis_was_off():
    payload = full_pipeline_result_to_dict(make_result(None, None))
    assert "layout" in payload and payload["layout"] is None
    assert payload["regions"][0]["panel"] is None


def test_the_cli_json_shape_is_unchanged():
    payload = full_pipeline_result_to_dict(make_result(LAYOUT, 0), legacy_bbox=True)
    assert "layout" not in payload
    assert "panel" not in payload["regions"][0]


def png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (600, 800), "white").save(buffer, format="PNG")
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


def test_translate_returns_layout_and_the_cache_keeps_it(monkeypatch, tmp_path):
    class Fake:
        calls = 0

        def run(self, image, source_language, target_language):
            Fake.calls += 1
            return make_result(LAYOUT, 0)

    monkeypatch.setattr(main_module, "get_full_pipeline", lambda: Fake())
    monkeypatch.setattr(main_module, "_translation_cache", TranslationCache(tmp_path / "c.sqlite3"))
    first, second = post(png()), post(png())
    assert first.json()["layout"] == LAYOUT
    assert second.json()["cache"]["hit"] is True
    assert second.json()["layout"] == LAYOUT and second.json()["regions"][0]["panel"] == 0
    assert Fake.calls == 1


# --- cache and configuration -------------------------------------------------------------------------------


def test_the_cache_fingerprint_depends_on_layout_analysis():
    on = processing_config_fingerprint(PipelineConfig(use_gpu=False))
    off = processing_config_fingerprint(PipelineConfig(use_gpu=False, layout=LayoutConfig(enabled=False)))
    tuned = processing_config_fingerprint(PipelineConfig(use_gpu=False, layout=LayoutConfig(empty_fraction=0.05)))
    assert len({on, off, tuned}) == 3


def test_the_pipeline_version_was_bumped_so_old_orderings_are_not_reused():
    from backend.config import CACHE_PIPELINE_VERSION

    assert CACHE_PIPELINE_VERSION >= 6


def test_layout_defaults_are_the_documented_ones():
    config = LayoutConfig()
    assert config.empty_fraction == 0.03
    assert config.min_page_short_px == 360 and config.min_page_long_px == 500
    assert config.enabled is True


# --- grouping lines by height no longer joins lines that are far apart sideways ---------------------------


def test_lines_far_apart_sideways_are_not_grouped_just_for_sharing_a_height():
    """Real sample (122805): お湯を… and three noise fragments 90-230px away were one region."""
    pipeline = make_pipeline()
    lines = [
        line("お湯を…", (136, 246, 154, 301)),
        line("平", (243, 247, 263, 282)),
        line("リリ…", (366, 249, 382, 303)),
    ]
    assert sorted(r.text for r in pipeline._group_by_proximity(lines)) == sorted(["お湯を…", "平", "リリ…"])


def test_adjacent_columns_and_stacked_lines_are_still_grouped():
    pipeline = make_pipeline()
    columns = [line("そば用", (70, 74, 102, 147)), line("こね鉢", (40, 74, 71, 167))]
    assert len(pipeline._group_by_proximity(columns)) == 1
    stacked = [line("one", (50, 100, 300, 130), "en"), line("two", (60, 104, 290, 134), "en")]
    assert len(pipeline._group_by_proximity(stacked)) == 1


def test_the_gap_limit_scales_with_line_thickness():
    pipeline = make_pipeline()
    big = [line("BIG", (0, 100, 200, 160), "en"), line("TEXT", (300, 105, 500, 165), "en")]
    assert len(pipeline._group_by_proximity(big)) == 1, "a 100px gap is under 3 x 60px lines"
    small = [line("a", (0, 100, 40, 112), "en"), line("b", (300, 100, 340, 112), "en")]
    assert len(pipeline._group_by_proximity(small)) == 2


def test_a_zero_factor_restores_the_original_height_only_rule():
    pipeline = make_pipeline()
    pipeline.config.text_group_max_gap_factor = 0
    lines = [line("a", (0, 100, 40, 112), "en"), line("b", (300, 100, 340, 112), "en")]
    assert len(pipeline._group_by_proximity(lines)) == 1


def test_grouping_is_deterministic_and_never_loses_a_line():
    import random

    pipeline = make_pipeline()
    rng = random.Random(3)
    for _ in range(100):
        lines = []
        for n in range(rng.randint(1, 12)):
            x, y = rng.randint(0, 500), rng.randint(0, 400)
            lines.append(line(f"t{n}", (x, y, x + rng.randint(10, 120), y + rng.randint(10, 60)), "en"))
        first = pipeline._group_by_proximity(list(lines))
        assert [r.text for r in first] == [r.text for r in pipeline._group_by_proximity(list(lines))]
        words = sorted(w for r in first for w in r.text.split())
        assert words == sorted(l.text for l in lines)
