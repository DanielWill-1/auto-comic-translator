"""Reading order (Phase 4.3): text lines, panels, and regions on a page.

Synthetic pages with known answers; no model is loaded.
"""

from __future__ import annotations

import time

import cv2
import numpy as np
import pytest

from backend.config import LayoutConfig
from backend.layout import (
    PanelNode,
    assign_to_panels,
    detect_panels,
    is_vertical_text,
    order_boxes,
    order_page,
)

# --- order_boxes: lines inside a bubble or caption ---------------------------------------------


def test_stacked_horizontal_lines_read_top_to_bottom_whatever_their_left_edges():
    """Real caption (Korean sample): centred lines have left edges 166, 46, 51; the first
    line used to be joined last because it was sorted by left edge."""
    lines = [(46, 108, 437, 195), (166, 36, 317, 108), (51, 201, 435, 269)]
    assert order_boxes(lines, rtl=False) == [1, 0, 2]


def test_vertical_columns_read_right_to_left():
    columns = [(40, 74, 71, 167), (70, 74, 102, 147)]  # real: こね鉢！！ (left), そば用 (right)
    assert order_boxes(columns, rtl=True) == [1, 0]


def test_columns_read_left_to_right_when_not_rtl():
    assert order_boxes([(0, 0, 20, 100), (40, 0, 60, 100)], rtl=False) == [0, 1]
    assert order_boxes([(40, 0, 60, 100), (0, 0, 20, 100)], rtl=False) == [1, 0]


def test_three_columns_of_different_lengths():
    columns = [(10, 20, 30, 150), (50, 10, 70, 90), (90, 30, 110, 170)]
    assert order_boxes(columns, rtl=True) == [2, 1, 0]


def test_a_column_split_into_stacked_lines_stays_together_and_in_order():
    boxes = [(60, 100, 90, 160), (60, 10, 90, 90), (10, 10, 40, 160)]
    assert order_boxes(boxes, rtl=True) == [1, 0, 2]


def test_two_rows_of_two_columns():
    boxes = [(10, 10, 40, 80), (60, 10, 90, 80), (10, 120, 40, 190), (60, 120, 90, 190)]
    assert order_boxes(boxes, rtl=True) == [1, 0, 3, 2]
    assert order_boxes(boxes, rtl=False) == [0, 1, 2, 3]


def test_boxes_that_merely_touch_are_still_separated():
    """OCR boxes are tight, so neighbouring lines often share an edge."""
    assert order_boxes([(0, 50, 100, 100), (0, 0, 100, 50)], rtl=False) == [1, 0]
    assert order_boxes([(50, 0, 100, 100), (0, 0, 50, 100)], rtl=True) == [0, 1]


def test_boxes_that_overlap_both_ways_fall_back_to_a_deterministic_sort():
    boxes = [(0, 0, 100, 100), (50, 50, 150, 150), (20, 30, 120, 130)]
    rtl_order = order_boxes(boxes, rtl=True)
    ltr_order = order_boxes(boxes, rtl=False)
    assert sorted(rtl_order) == [0, 1, 2] and sorted(ltr_order) == [0, 1, 2]
    assert order_boxes(boxes, rtl=True) == rtl_order, "must be deterministic"
    assert rtl_order[0] == 1, "rightmost first when reading right to left"
    assert ltr_order[0] == 0, "topmost first when reading left to right"


def test_empty_and_single_inputs():
    assert order_boxes([], rtl=True) == []
    assert order_boxes([(0, 0, 5, 5)], rtl=False) == [0]


def test_order_is_always_a_permutation_and_stable_across_runs():
    rng = np.random.default_rng(11)
    for _ in range(300):
        count = int(rng.integers(1, 12))
        boxes = []
        for _ in range(count):
            x, y = float(rng.integers(0, 400)), float(rng.integers(0, 600))
            boxes.append((x, y, x + float(rng.integers(5, 120)), y + float(rng.integers(5, 160))))
        for rtl in (True, False):
            result = order_boxes(boxes, rtl)
            assert sorted(result) == list(range(count))
            assert order_boxes(boxes, rtl) == result


def test_degenerate_boxes_do_not_break_ordering():
    boxes = [(10, 10, 10, 10), (0, 0, 0, 50), (5, 5, 50, 5), (20, 20, 30, 30)]
    assert sorted(order_boxes(boxes, True)) == [0, 1, 2, 3]


# --- vertical or horizontal text ---------------------------------------------------------------


def test_tall_narrow_boxes_are_vertical_text():
    assert is_vertical_text([(0, 0, 20, 100), (30, 0, 50, 90)]) is True


def test_wide_flat_boxes_are_horizontal_text():
    assert is_vertical_text([(0, 0, 200, 30), (0, 40, 180, 70)]) is False


def test_the_larger_share_of_text_area_decides():
    big_horizontal = (0, 0, 400, 100)
    small_vertical = [(0, 200, 10, 240), (20, 200, 30, 240)]
    assert is_vertical_text([big_horizontal, *small_vertical]) is False
    big_vertical = (0, 0, 100, 400)
    small_horizontal = [(0, 500, 40, 510), (0, 520, 40, 530)]
    assert is_vertical_text([big_vertical, *small_horizontal]) is True


def test_square_boxes_and_no_boxes_are_not_vertical():
    assert is_vertical_text([(0, 0, 50, 50)]) is False
    assert is_vertical_text([]) is False


# --- panels --------------------------------------------------------------------------------------


def make_page(width, height, rects, background=255, fill=90, border=0):
    """A page with `rects` as panels: filled with texture so they count as artwork."""
    page = np.full((height, width, 3), background, dtype=np.uint8)
    for x1, y1, x2, y2 in rects:
        cv2.rectangle(page, (x1, y1), (x2, y2), (fill, fill, fill), -1)
        for y in range(y1 + 6, y2, 14):
            cv2.line(page, (x1, y), (x2, y + 8), (min(255, fill + 110),) * 3, 2)
        cv2.rectangle(page, (x1, y1), (x2, y2), (border,) * 3, 3)
    return page


def panel_rects(tree, rtl):
    return [tuple(int(v) for v in rect) for rect in tree.leaves(rtl)]


def close(rect, expected, tolerance=14):
    return all(abs(a - b) <= tolerance for a, b in zip(rect, expected))


TOP = (20, 20, 580, 330)
BOTTOM_LEFT = (20, 360, 290, 780)
BOTTOM_RIGHT = (320, 360, 580, 780)


def test_a_wide_panel_over_two_narrow_ones_reads_right_to_left_for_manga():
    page = make_page(600, 800, [TOP, BOTTOM_LEFT, BOTTOM_RIGHT])
    tree = detect_panels(page)
    rects = panel_rects(tree, rtl=True)
    assert len(rects) == 3
    assert close(rects[0], TOP) and close(rects[1], BOTTOM_RIGHT) and close(rects[2], BOTTOM_LEFT)


def test_the_same_page_reads_left_to_right_otherwise():
    page = make_page(600, 800, [TOP, BOTTOM_LEFT, BOTTOM_RIGHT])
    rects = panel_rects(detect_panels(page), rtl=False)
    assert close(rects[1], BOTTOM_LEFT) and close(rects[2], BOTTOM_RIGHT)


def test_a_webtoon_strip_is_read_top_to_bottom_in_either_direction():
    rects_in = [(40, 20, 560, 300), (40, 340, 560, 620), (40, 660, 560, 960)]
    page = make_page(600, 1000, rects_in)
    for rtl in (True, False):
        rects = panel_rects(detect_panels(page), rtl)
        assert len(rects) == 3
        assert [r[1] for r in rects] == sorted(r[1] for r in rects)


def test_four_panels_in_a_grid():
    grid = [(20, 20, 290, 380), (320, 20, 580, 380), (20, 420, 290, 780), (320, 420, 580, 780)]
    page = make_page(600, 800, grid)
    rects = panel_rects(detect_panels(page), rtl=True)
    assert len(rects) == 4
    assert close(rects[0], grid[1]) and close(rects[1], grid[0])
    assert close(rects[2], grid[3]) and close(rects[3], grid[2])


def test_dark_gutters_work_too():
    page = make_page(600, 800, [TOP, BOTTOM_LEFT, BOTTOM_RIGHT], background=0, fill=170, border=255)
    assert len(panel_rects(detect_panels(page), rtl=True)) == 3


def test_a_dark_browser_bar_along_the_top_is_not_mistaken_for_the_page():
    """Real screenshots have one; sampling the page border mistook it for the background."""
    page = make_page(600, 800, [TOP, BOTTOM_LEFT, BOTTOM_RIGHT])
    page[:14] = (30, 32, 60)
    page[-12:] = (30, 32, 60)
    assert len(panel_rects(detect_panels(page), rtl=True)) == 3


def test_a_bubble_tail_crossing_the_gutter_does_not_stop_the_cut():
    page = make_page(600, 800, [TOP, BOTTOM_LEFT, BOTTOM_RIGHT])
    cv2.line(page, (300, 320), (306, 372), (0, 0, 0), 3)  # a thin stroke across the gutter
    assert len(panel_rects(detect_panels(page), rtl=True)) == 3


def test_full_bleed_artwork_is_one_panel():
    rng = np.random.default_rng(1)
    page = rng.integers(0, 255, size=(800, 600, 3), dtype=np.uint8)
    assert len(panel_rects(detect_panels(page), rtl=True)) == 1


def test_a_crop_is_one_panel_and_is_never_cut():
    crop = make_page(300, 200, [(10, 10, 140, 190), (160, 10, 290, 190)])
    tree = detect_panels(crop)
    assert tree.children == () and panel_rects(tree, True) == [(0, 0, 300, 200)]


def test_a_text_only_page_is_not_cut_between_lines():
    page = np.full((297, 486, 3), 255, dtype=np.uint8)  # the Korean caption sample's size
    for y in (40, 130, 220):
        cv2.putText(page, "TEXT LINE", (60, y), cv2.FONT_HERSHEY_SIMPLEX, 2.0, (0, 0, 0), 5)
    assert len(panel_rects(detect_panels(page), True)) == 1


def test_unusable_images_give_none():
    assert detect_panels(None) is None
    assert detect_panels(np.zeros((300, 300), dtype=np.uint8)) is None
    assert detect_panels(np.zeros((300, 300, 4), dtype=np.uint8)) is None
    assert detect_panels(np.zeros((8, 8, 3), dtype=np.uint8)) is None


def test_panels_stay_inside_the_image_and_do_not_overlap():
    rng = np.random.default_rng(5)
    for _ in range(25):
        width, height = int(rng.integers(420, 900)), int(rng.integers(520, 1300))
        cells = []
        rows = int(rng.integers(1, 4))
        y = 24
        for r in range(rows):
            h = (height - 24 * (rows + 1)) // rows
            cols = int(rng.integers(1, 3))
            w = (width - 24 * (cols + 1)) // cols
            for c in range(cols):
                cells.append((24 + c * (w + 24), y, 24 + c * (w + 24) + w, y + h))
            y += h + 24
        page = make_page(width, height, cells)
        rects = panel_rects(detect_panels(page), rtl=bool(rng.integers(0, 2)))
        assert len(rects) >= 1
        for x1, y1, x2, y2 in rects:
            assert 0 <= x1 < x2 <= width and 0 <= y1 < y2 <= height
        for i, a in enumerate(rects):
            for b in rects[i + 1 :]:
                w = min(a[2], b[2]) - max(a[0], b[0])
                h = min(a[3], b[3]) - max(a[1], b[1])
                assert not (w > 4 and h > 4), f"{a} overlaps {b}"


def test_a_big_page_is_analysed_quickly_by_working_on_a_reduction():
    page = make_page(2400, 3200, [(60, 60, 2340, 1500), (60, 1560, 1180, 3140), (1220, 1560, 2340, 3140)])
    started = time.perf_counter()
    tree = detect_panels(page)
    assert time.perf_counter() - started < 3.0
    assert len(panel_rects(tree, True)) == 3
    for x1, y1, x2, y2 in panel_rects(tree, True):
        assert x2 <= 2400 and y2 <= 3200, "coordinates are in original pixels"


def test_the_panel_tree_orders_children_by_axis():
    left = PanelNode((0, 0, 10, 10))
    right = PanelNode((20, 0, 30, 10))
    side_by_side = PanelNode((0, 0, 30, 10), 0, (left, right))
    assert side_by_side.leaves(rtl=False) == [(0, 0, 10, 10), (20, 0, 30, 10)]
    assert side_by_side.leaves(rtl=True) == [(20, 0, 30, 10), (0, 0, 10, 10)]
    stacked = PanelNode((0, 0, 10, 30), 1, (left, right))
    assert stacked.leaves(rtl=True) == stacked.leaves(rtl=False), "stacked panels are always top to bottom"


# --- panels for regions ----------------------------------------------------------------------------


def test_a_region_belongs_to_the_panel_holding_its_centre():
    panels = [(0, 0, 100, 100), (110, 0, 210, 100)]
    assert assign_to_panels([(10, 10, 40, 40), (120, 10, 150, 40)], panels) == [0, 1]


def test_a_region_in_the_gutter_goes_to_the_nearest_panel():
    panels = [(0, 0, 100, 100), (140, 0, 240, 100)]
    assert assign_to_panels([(104, 40, 114, 60)], panels) == [0]
    assert assign_to_panels([(126, 40, 136, 60)], panels) == [1]
    assert assign_to_panels([(300, 300, 320, 320)], panels) == [1]


def test_an_exact_tie_is_broken_by_panel_order():
    panels = [(0, 0, 100, 100), (120, 0, 220, 100)]
    assert assign_to_panels([(105, 40, 115, 60)], panels) == [0]


# --- a whole page ---------------------------------------------------------------------------------------


def two_panel_page():
    # a left panel and a right panel, side by side, full height
    return make_page(600, 800, [(20, 20, 290, 780), (320, 20, 580, 780)])


LEFT_HIGH = (60, 60, 120, 140)  # in the left panel, near the top
RIGHT_LOW = (400, 500, 460, 580)  # in the right panel, lower down


def test_a_manga_page_reads_the_right_panel_before_the_left_even_if_the_left_text_is_higher():
    order = order_page([LEFT_HIGH, RIGHT_LOW], two_panel_page(), rtl_page=True)
    assert order.order == [1, 0]
    assert order.reading_direction == "rtl"
    assert order.panel_of == [1, 0] or order.panel_of == [0, 1]
    assert len(order.panels) == 2


def test_the_same_page_left_to_right():
    order = order_page([LEFT_HIGH, RIGHT_LOW], two_panel_page(), rtl_page=False)
    assert order.order == [0, 1]
    assert order.reading_direction == "ltr"


def test_the_old_top_to_bottom_sort_would_have_interleaved_the_panels():
    boxes = [(60, 60, 120, 100), (400, 80, 460, 120), (60, 300, 120, 340), (400, 320, 460, 360)]
    order = order_page(boxes, two_panel_page(), rtl_page=True)
    assert order.order == [1, 3, 0, 2], "the whole right panel, then the whole left one"
    by_height = sorted(range(4), key=lambda i: boxes[i][1])
    assert by_height != order.order


def test_regions_within_a_panel_follow_vertical_text_columns():
    boxes = [(120, 200, 150, 320), (170, 200, 200, 320)]  # two columns in the left panel
    order = order_page(boxes, two_panel_page(), rtl_page=True)
    assert order.order == [1, 0]


def test_a_panel_ordering_result_is_a_permutation_with_a_panel_for_each_region():
    boxes = [(60, 60, 120, 140), (400, 500, 460, 580), (130, 300, 160, 360), (600, 10, 620, 30)]
    order = order_page(boxes, two_panel_page(), rtl_page=True)
    assert sorted(order.order) == [0, 1, 2, 3]
    assert len(order.panel_of) == 4
    assert all(p is not None and 0 <= p < len(order.panels) for p in order.panel_of)


def test_without_an_image_the_regions_are_ordered_by_their_boxes_alone():
    boxes = [(10, 200, 40, 300), (60, 200, 90, 300)]
    order = order_page(boxes, None, rtl_page=True)
    assert order.order == [1, 0]
    assert order.panels == [] and order.panel_of == [None, None]


def test_a_single_panel_page_reports_one_panel():
    crop = np.full((300, 300, 3), 255, dtype=np.uint8)
    order = order_page([(10, 10, 40, 60), (60, 10, 90, 60)], crop, rtl_page=False)
    assert order.panels == [(0.0, 0.0, 300.0, 300.0)]
    assert order.panel_of == [0, 0]


def test_layout_analysis_can_be_switched_off():
    order = order_page([LEFT_HIGH, RIGHT_LOW], two_panel_page(), True, LayoutConfig(enabled=False))
    assert order.panels == [] and order.panel_of == [None, None]
    assert sorted(order.order) == [0, 1]


def test_no_regions_is_fine():
    order = order_page([], two_panel_page(), rtl_page=True)
    assert order.order == [] and order.panel_of == []


def test_ordering_is_deterministic():
    boxes = [(60, 60, 120, 140), (400, 500, 460, 580), (130, 300, 160, 360)]
    page = two_panel_page()
    assert order_page(boxes, page, True) == order_page(boxes, page, True)
