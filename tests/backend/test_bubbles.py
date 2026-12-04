"""Speech bubble / text area detection (Phase 4.2) on synthetic scenes.

Every scene is drawn here, so the right answer is known. No model is loaded.
"""

from __future__ import annotations

import time

import cv2
import numpy as np
import pytest

from backend.bubbles import (
    detect_bubbles,
    group_lines_by_bubble,
    union_area,
)
from backend.config import BubbleConfig

WHITE = (255, 255, 255)
BLACK = (0, 0, 0)


def canvas(width: int, height: int, color=(120, 120, 120)) -> np.ndarray:
    return np.full((height, width, 3), color, dtype=np.uint8)


def put_text(image, text, left, top, scale=1.0, color=BLACK, thickness=2):
    """Draw text with its top-left near (left, top); return its tight box."""
    (width, height), baseline = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, thickness)
    cv2.putText(image, text, (left, top + height), cv2.FONT_HERSHEY_SIMPLEX, scale, color, thickness, cv2.LINE_AA)
    return (left, top, left + width, top + height + baseline // 2)


def bubble_scene(width=500, height=400, axes=(200, 130), text="HELLO WORLD", gap=None):
    # `text=""` draws a bare bubble, for scenes that add their own text.
    """A white elliptical bubble with a black outline on grey, text in its middle."""
    image = canvas(width, height)
    center = (width // 2, height // 2)
    cv2.ellipse(image, center, axes, 0, 0, 360, BLACK, 4, cv2.LINE_AA)
    cv2.ellipse(image, center, (axes[0] - 3, axes[1] - 3), 0, 0, 360, WHITE, -1, cv2.LINE_AA)
    inside = np.zeros((height, width), dtype=np.uint8)
    cv2.ellipse(inside, center, (axes[0] - 3, axes[1] - 3), 0, 0, 360, 255, -1)
    box = put_text(image, text, center[0] - 90, center[1] - 14, scale=1.0) if text else None
    return image, box, inside > 0


def area_tuple(area):
    return (area["x1"], area["y1"], area["x2"], area["y2"])


def contains(area, box):
    return area["x1"] <= box[0] and area["y1"] <= box[1] and area["x2"] >= box[2] and area["y2"] >= box[3]


def share_inside(area, mask):
    region = mask[area["y1"] : area["y2"], area["x1"] : area["x2"]]
    return float(region.mean()) if region.size else 0.0


# --- the detector on real bubble shapes -------------------------------------------------


def test_an_elliptical_bubble_gives_a_rectangle_inside_it_that_contains_the_text():
    image, box, inside = bubble_scene()
    (area,) = detect_bubbles(image, [box])
    assert area is not None
    assert contains(area, box)
    grown = (area["x2"] - area["x1"]) * (area["y2"] - area["y1"])
    assert grown > 1.5 * (box[2] - box[0]) * (box[3] - box[1]), "must offer real extra room"
    assert share_inside(area, inside) > 0.97, "the area must stay inside the bubble"


def test_the_area_does_not_cross_the_outline_into_the_page():
    image, box, inside = bubble_scene()
    (area,) = detect_bubbles(image, [box])
    outside = ~inside
    outline_and_beyond = outside[area["y1"] : area["y2"], area["x1"] : area["x2"]]
    assert outline_and_beyond.mean() < 0.03


def test_a_flat_caption_box_gives_the_whole_caption():
    image = canvas(400, 200, (40, 90, 160))
    cv2.rectangle(image, (60, 50), (340, 150), (250, 245, 220), -1)
    cv2.rectangle(image, (60, 50), (340, 150), BLACK, 3)
    box = put_text(image, "A QUIET MORNING", 90, 85, scale=0.9)
    (area,) = detect_bubbles(image, [box])
    assert area is not None and contains(area, box)
    assert area["x1"] <= 70 and area["x2"] >= 330 and area["y1"] <= 60 and area["y2"] >= 140


def test_a_dark_bubble_with_light_text_works_too():
    image = canvas(500, 400, (200, 200, 200))
    cv2.ellipse(image, (250, 200), (200, 130), 0, 0, 360, (20, 20, 30), -1, cv2.LINE_AA)
    box = put_text(image, "DARK BUBBLE", 160, 186, scale=1.0, color=(250, 250, 250))
    (area,) = detect_bubbles(image, [box])
    assert area is not None and contains(area, box)
    assert (area["x2"] - area["x1"]) > 1.5 * (box[2] - box[0])


def test_a_bubble_with_a_colour_gradient_is_followed():
    image = canvas(500, 400, (60, 60, 90))
    height, width = image.shape[:2]
    gradient = np.zeros((height, width, 3), dtype=np.uint8)
    for y in range(height):
        t = y / (height - 1)
        gradient[y, :] = (int(150 + 105 * t), int(140 + 115 * t), int(190 + 65 * t))
    ellipse = np.zeros((height, width), dtype=np.uint8)
    cv2.ellipse(ellipse, (250, 200), (210, 150), 0, 0, 360, 255, -1)
    image[ellipse > 0] = gradient[ellipse > 0]
    cv2.ellipse(image, (250, 200), (210, 150), 0, 0, 360, BLACK, 4, cv2.LINE_AA)
    box = put_text(image, "GRADIENT FILL", 150, 190, scale=1.0)
    (area,) = detect_bubbles(image, [box])
    assert area is not None and contains(area, box)
    assert (area["x2"] - area["x1"]) > 1.4 * (box[2] - box[0])


def test_text_on_noisy_artwork_has_no_area():
    rng = np.random.default_rng(3)
    image = rng.integers(0, 255, size=(300, 400, 3), dtype=np.uint8)
    box = put_text(image, "ON THE ART", 120, 130, scale=1.0, color=WHITE)
    assert detect_bubbles(image, [box]) == [None]


def test_text_on_a_halftone_pattern_has_no_area():
    image = canvas(400, 300, (255, 255, 255))
    for y in range(0, 300, 4):
        for x in range(0, 400, 4):
            cv2.circle(image, (x, y), 1, BLACK, -1)
    box = put_text(image, "SCREENTONE", 110, 130, scale=1.0)
    assert detect_bubbles(image, [box]) == [None]


def test_text_in_the_middle_of_a_big_empty_page_is_not_mistaken_for_a_bubble():
    image = canvas(1500, 1500, (255, 255, 255))
    box = put_text(image, "LOST", 700, 700, scale=0.9)
    assert detect_bubbles(image, [box]) == [None], "an open background is not a bubble"


def test_a_bubble_whose_outline_has_a_gap_does_not_leak_into_the_page():
    image = np.full((600, 900, 3), 255, dtype=np.uint8)  # white page
    cv2.ellipse(image, (450, 300), (140, 90), 0, 0, 360, BLACK, 4, cv2.LINE_AA)
    cv2.ellipse(image, (450, 300), (140, 90), 0, -10, 10, WHITE, 8)  # break the outline
    box = put_text(image, "LEAKY", 405, 288, scale=0.8)
    assert detect_bubbles(image, [box]) == [None]


def test_a_page_sized_caption_is_allowed_to_reach_the_edge_of_the_image():
    image = canvas(480, 300, (255, 255, 255))
    cv2.rectangle(image, (0, 0), (480, 30), (70, 75, 85), -1)
    box = put_text(image, "KOREAN CAPTION", 90, 120, scale=1.1)
    (area,) = detect_bubbles(image, [box])
    assert area is not None and contains(area, box)
    assert area["x1"] <= 8 and area["x2"] >= 470, "free to use the white area to the page edge"


def test_two_bubbles_side_by_side_get_separate_areas():
    image = canvas(900, 400)
    boxes = []
    for cx, word in ((230, "LEFT ONE"), (670, "RIGHT TWO")):
        cv2.ellipse(image, (cx, 200), (190, 130), 0, 0, 360, BLACK, 4, cv2.LINE_AA)
        cv2.ellipse(image, (cx, 200), (187, 127), 0, 0, 360, WHITE, -1, cv2.LINE_AA)
        boxes.append(put_text(image, word, cx - 80, 186, scale=1.0))
    left, right = detect_bubbles(image, boxes)
    assert left is not None and right is not None
    assert left["x2"] < right["x1"], "each area stays in its own bubble"
    assert contains(left, boxes[0]) and contains(right, boxes[1])


def test_two_text_blocks_in_one_bubble_find_the_same_bubble():
    image, _, _ = bubble_scene(axes=(220, 150))
    first = put_text(image, "FIRST LINE", 160, 140, scale=0.9)
    second = put_text(image, "SECOND LINE", 150, 240, scale=0.9)
    a, b = detect_bubbles(image, [first, second])
    assert a is not None and b is not None
    assert contains(a, first) and contains(b, second)


def test_a_box_at_the_edge_of_the_image_still_works():
    image = canvas(300, 200, (255, 255, 255))
    box = put_text(image, "EDGE", 0, 0, scale=0.9)
    (area,) = detect_bubbles(image, [box])
    assert area is None or contains(area, box)


# --- the guarantees, however odd the input ------------------------------------------------


@pytest.mark.parametrize(
    "box",
    [
        (10, 10, 10, 40),
        (10, 10, 40, 10),
        (40, 40, 10, 10),
        (-50, -50, -10, -10),
        (900, 900, 950, 950),
        (0, 0, 2, 2),
        ("a", "b", "c", "d"),
        (None, 1, 2, 3),
        (float("nan"), 1, 20, 30),
        (1, 2, 3),
    ],
)
def test_bad_boxes_give_none_and_never_raise(box):
    image = canvas(300, 200, (255, 255, 255))
    results = detect_bubbles(image, [box, (100, 80, 160, 110)])
    assert results[0] is None
    assert len(results) == 2


def test_the_result_is_aligned_with_the_boxes_and_empty_input_is_fine():
    image = canvas(100, 100, (255, 255, 255))
    assert detect_bubbles(image, []) == []
    assert len(detect_bubbles(image, [(5, 5, 30, 30)] * 4)) == 4


def test_detection_can_be_switched_off():
    image, box, _ = bubble_scene()
    assert detect_bubbles(image, [box], BubbleConfig(enabled=False)) == [None]


@pytest.mark.parametrize("image", [None, np.zeros((50, 50), dtype=np.uint8), np.zeros((50, 50, 4), dtype=np.uint8)])
def test_unsupported_images_give_none(image):
    assert detect_bubbles(image, [(5, 5, 30, 30)]) == [None]


def test_an_area_always_contains_its_box_across_many_random_scenes():
    rng = np.random.default_rng(20261202)
    for scene in range(60):
        width, height = int(rng.integers(300, 700)), int(rng.integers(250, 600))
        kind = scene % 4
        image = canvas(width, height, tuple(int(v) for v in rng.integers(60, 200, 3)))
        if kind in (0, 1):
            cx, cy = width // 2, height // 2
            axes = (int(rng.integers(90, width // 2 - 10)), int(rng.integers(70, height // 2 - 10)))
            cv2.ellipse(image, (cx, cy), axes, 0, 0, 360, BLACK, 4, cv2.LINE_AA)
            cv2.ellipse(image, (cx, cy), (axes[0] - 3, axes[1] - 3), 0, 0, 360, WHITE if kind == 0 else (230, 240, 255), -1)
        elif kind == 2:
            image = rng.integers(0, 255, size=(height, width, 3), dtype=np.uint8)
        boxes = []
        for _ in range(int(rng.integers(1, 5))):
            left, top = int(rng.integers(0, width - 60)), int(rng.integers(0, height - 30))
            boxes.append(put_text(image, "ab" * int(rng.integers(1, 5)), left, top, scale=float(rng.uniform(0.5, 1.1))))
        for box, area in zip(boxes, detect_bubbles(image, boxes)):
            if area is None:
                continue
            clipped = (max(0, box[0]), max(0, box[1]), min(width, box[2]), min(height, box[3]))
            assert contains(area, clipped), f"scene {scene}: {area} must contain {clipped}"
            assert 0 <= area["x1"] < area["x2"] <= width, f"scene {scene}"
            assert 0 <= area["y1"] < area["y2"] <= height, f"scene {scene}"


def test_a_page_with_many_regions_is_detected_in_reasonable_time():
    image = canvas(1000, 1500, (255, 255, 255))
    boxes = []
    for index in range(12):
        cx, cy = 250 + (index % 2) * 500, 120 + (index // 2) * 230
        cv2.ellipse(image, (cx, cy), (200, 90), 0, 0, 360, BLACK, 3, cv2.LINE_AA)
        boxes.append(put_text(image, "SOME SPEECH", cx - 80, cy - 12, scale=0.9))
    started = time.perf_counter()
    results = detect_bubbles(image, boxes)
    elapsed = time.perf_counter() - started
    assert elapsed < 3.0, f"{elapsed:.2f}s for 12 regions"
    assert sum(r is not None for r in results) >= 10


# --- grouping lines by bubble ----------------------------------------------------------------


def area(x1, y1, x2, y2):
    return {"x1": x1, "y1": y1, "x2": x2, "y2": y2}


def test_lines_whose_text_lies_in_one_bubble_are_grouped():
    boxes = [(10, 10, 30, 90), (40, 10, 60, 90), (400, 10, 420, 90)]
    areas = [area(0, 0, 80, 100), area(0, 0, 80, 100), area(390, 0, 440, 100)]
    assert group_lines_by_bubble(boxes, areas) == [[0, 1], [2]]


def test_the_rule_is_transitive():
    boxes = [(0, 0, 10, 10), (20, 0, 30, 10), (40, 0, 50, 10)]
    areas = [area(0, 0, 25, 12), area(15, 0, 45, 12), area(35, 0, 55, 12)]
    assert group_lines_by_bubble(boxes, areas) == [[0, 1, 2]]


def test_nearly_identical_areas_group_even_if_the_text_is_outside_each_others():
    boxes = [(10, 10, 20, 20), (150, 150, 160, 160)]
    areas = [area(0, 0, 200, 200), area(2, 2, 198, 198)]
    assert group_lines_by_bubble(boxes, areas) == [[0, 1]]


def test_lines_without_an_area_take_no_part():
    boxes = [(10, 10, 30, 30), (12, 12, 28, 28), (100, 100, 120, 120)]
    areas = [area(0, 0, 50, 50), None, area(90, 90, 130, 130)]
    assert group_lines_by_bubble(boxes, areas) == [[0], [2]]
    assert group_lines_by_bubble([], []) == []
    assert group_lines_by_bubble([(0, 0, 5, 5)], [None]) == []


def test_distant_bubbles_stay_separate():
    boxes = [(10, 10, 30, 30), (300, 300, 320, 320)]
    areas = [area(0, 0, 50, 50), area(290, 290, 330, 330)]
    assert group_lines_by_bubble(boxes, areas) == [[0], [1]]


def test_union_area_is_the_bounding_rectangle():
    assert union_area([area(10, 20, 50, 60), area(0, 30, 40, 90)]) == area(0, 20, 50, 90)
    assert union_area([area(1, 2, 3, 4)]) == area(1, 2, 3, 4)


# --- dense text: the centre of a text column is usually a glyph -----------------------------


def dense_column(image, left, top, width=22, height=120, stripe=3):
    """A column of tightly packed glyphs: mostly black, with thin white gaps that run
    all the way across, so they connect to the background around the column (as the gaps
    between real characters do)."""
    cv2.rectangle(image, (left, top), (left + width, top + height), BLACK, -1)
    for y in range(top + 5, top + height, 9):
        cv2.line(image, (left - 1, y), (left + width + 1, y), WHITE, stripe)
    # the box's centre pixel is a glyph pixel on purpose
    cx, cy = left + width // 2, top + height // 2
    image[cy - 1 : cy + 2, cx - 1 : cx + 2] = BLACK
    return (left, top, left + width, top + height)


def two_dense_columns_scene():
    image, _, inside = bubble_scene(axes=(210, 150), text="")
    right = dense_column(image, 300, 140)
    left = dense_column(image, 262, 140)
    assert tuple(image[(left[1] + left[3]) // 2, (left[0] + left[2]) // 2]) == BLACK
    return image, left, right, inside


def test_a_neighbouring_dense_column_in_the_same_bubble_is_recognised():
    image, left, right, inside = two_dense_columns_scene()
    a, b = detect_bubbles(image, [right, left])
    assert a is not None and b is not None
    # each area reaches over the neighbouring column instead of stopping at it
    assert a["x1"] <= left[0], f"{a} should include the column to its left {left}"
    assert b["x2"] >= right[2], f"{b} should include the column to its right {right}"


def test_dense_columns_of_one_bubble_are_grouped_together():
    image, left, right, _ = two_dense_columns_scene()
    boxes = [right, left]
    areas = detect_bubbles(image, boxes)
    assert group_lines_by_bubble(boxes, areas) == [[0, 1]]


def test_dense_columns_in_two_different_bubbles_stay_apart():
    image = canvas(900, 400)
    boxes = []
    for cx in (230, 670):
        cv2.ellipse(image, (cx, 200), (190, 150), 0, 0, 360, BLACK, 4, cv2.LINE_AA)
        cv2.ellipse(image, (cx, 200), (187, 147), 0, 0, 360, WHITE, -1, cv2.LINE_AA)
        boxes.append(dense_column(image, cx - 11, 140))
    areas = detect_bubbles(image, boxes)
    assert all(a is not None for a in areas)
    assert group_lines_by_bubble(boxes, areas) == [[0], [1]]


def test_text_on_artwork_next_to_a_bubble_is_not_pulled_into_it():
    image, _, _ = bubble_scene(axes=(200, 130))
    rng = np.random.default_rng(9)
    # a noisy artwork patch just outside the bubble, with a text box on it
    image[20:90, 20:140] = rng.integers(0, 255, size=(70, 120, 3), dtype=np.uint8)
    art = (30, 30, 120, 80)
    own = put_text(image, "IN BUBBLE", 160, 186, scale=0.9)
    inside = np.zeros(image.shape[:2], dtype=np.uint8)
    cv2.ellipse(inside, (250, 200), (197, 127), 0, 0, 360, 255, -1)
    area, art_area = detect_bubbles(image, [own, art])
    assert art_area is None
    assert area is not None and contains(area, own)
    assert area["y1"] >= art[3], "the artwork box above the bubble must not be absorbed"
    assert share_inside(area, inside > 0) > 0.97, "the area stays inside the bubble"
