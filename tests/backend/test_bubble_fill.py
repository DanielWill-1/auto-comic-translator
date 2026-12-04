"""The colour that may be painted over a region's source text (Phase 4.7).

Synthetic scenes only; no model is loaded.
"""

from __future__ import annotations

import dataclasses

import cv2
import numpy as np
import pytest

from backend.bubbles import bubble_fill_color, detect_bubbles
from backend.config import BubbleConfig
from backend.full_pipeline import FullPipelineResult, TranslatedRegion, full_pipeline_result_to_dict
from test_bubble_pipeline import line, make_pipeline
from test_bubbles import BLACK, WHITE, canvas, put_text


def scene(fill=WHITE, ink=BLACK, outline=BLACK):
    """An elliptical bubble of one colour with text in it; returns image, box, area."""
    image = canvas(500, 400)
    cv2.ellipse(image, (250, 200), (200, 130), 0, 0, 360, outline, 4, cv2.LINE_AA)
    cv2.ellipse(image, (250, 200), (197, 127), 0, 0, 360, fill, -1, cv2.LINE_AA)
    box = put_text(image, "HELLO WORLD", 160, 186, color=ink)
    area = {"x1": 120, "y1": 120, "x2": 380, "y2": 280}
    return image, box, area


def rgb(value: str):
    return tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))


@pytest.mark.parametrize(
    "fill, ink",
    [(WHITE, BLACK), ((250, 226, 200), BLACK), ((25, 25, 35), WHITE)],
    ids=["white", "tinted", "dark"],
)
def test_a_flat_bubble_gives_its_own_colour(fill, ink):
    image, box, area = scene(fill, ink, outline=(90, 160, 90))
    value = bubble_fill_color(image, box, area)
    assert value is not None
    assert max(abs(a - b) for a, b in zip(rgb(value), fill)) <= 2


def test_it_works_with_the_area_the_detector_finds():
    image, box, _ = scene()
    (area,) = detect_bubbles(image, [box])
    assert bubble_fill_color(image, box, area) == "#ffffff"


def test_a_gradient_is_refused():
    image, box, area = scene()
    ramp = np.tile(np.linspace(120, 255, 500).astype(np.uint8), (400, 1))
    image = np.dstack([ramp] * 3).copy()
    put_text(image, "HELLO WORLD", 160, 186)
    assert bubble_fill_color(image, box, area) is None


def test_screentone_is_refused():
    image = canvas(500, 400, WHITE)
    for y in range(0, 400, 6):
        for x in range(0, 500, 6):
            cv2.circle(image, (x, y), 2, (60, 60, 60), -1)
    box = put_text(image, "HELLO WORLD", 160, 186)
    assert bubble_fill_color(image, box, {"x1": 120, "y1": 120, "x2": 380, "y2": 280}) is None


def test_text_over_a_drawing_is_refused_even_with_a_clean_surround():
    image, box, area = scene()
    x1, y1, x2, y2 = box
    cv2.rectangle(image, (x1 + 4, y1 + 4), (x2 - 4, y2 - 4), (70, 90, 110), -1)
    assert bubble_fill_color(image, box, area) is None


def test_nothing_outside_the_area_is_looked_at():
    image, box, _ = scene()
    x1, y1, x2, y2 = box
    area = {"x1": x1 - 10, "y1": y1 - 10, "x2": x2 + 10, "y2": y2 + 10}
    image[: area["y1"]] = 0
    image[area["y2"] :] = 40
    image[:, : area["x1"]] = 90
    image[:, area["x2"] :] = 200
    assert bubble_fill_color(image, box, area) == "#ffffff"


def test_no_room_around_the_text_means_no_colour():
    image, box, _ = scene()
    x1, y1, x2, y2 = box
    assert bubble_fill_color(image, box, {"x1": x1, "y1": y1, "x2": x2, "y2": y2}) is None


@pytest.mark.parametrize("area", [{}, {"x1": "a", "y1": 0, "x2": 5, "y2": 5}, None])
def test_a_broken_area_never_raises(area):
    image, box, _ = scene()
    assert bubble_fill_color(image, box, area) is None


def test_the_pipeline_attaches_the_colour_to_regions_with_a_bubble():
    image, box, _ = scene()
    (region,) = make_pipeline()._group_text_regions([line("HELLO", box)], image=image)
    assert region.bubble is not None and region.bubble_fill == "#ffffff"
    (off,) = make_pipeline(enabled=False)._group_text_regions([line("HELLO", box)], image=image)
    assert off.bubble is None and off.bubble_fill is None


def test_the_colour_is_an_additive_nullable_response_field():
    box = [[1, 1], [9, 1], [9, 9], [1, 9]]
    region = TranslatedRegion("a", "b", 0.9, box, 1.0, bubble_fill="#ffffff")
    result = FullPipelineResult(
        "1", "ja", "en", 20, 20, 1.0, 1.0, 2.0, 2,
        [region, dataclasses.replace(region, bubble_fill=None)],
    )
    values = [r["bubble_fill"] for r in full_pipeline_result_to_dict(result)["regions"]]
    assert values == ["#ffffff", None]
    assert "bubble_fill" not in full_pipeline_result_to_dict(result, legacy_bbox=True)["regions"][0]


def test_the_thresholds_are_part_of_the_cache_fingerprint():
    from backend.cache import processing_config_fingerprint
    from backend.config import PipelineConfig

    plain = processing_config_fingerprint(PipelineConfig(use_gpu=False))
    changed = processing_config_fingerprint(
        PipelineConfig(use_gpu=False, bubbles=BubbleConfig(fill_tolerance=20.0))
    )
    assert plain != changed
