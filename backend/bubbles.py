"""Phase 4.2 — speech bubble / text area detection (classical OpenCV, no ML).

OCR boxes hug the glyphs, so a renderer that only knows them has far less room than
the bubble offers, and English usually needs more room than Japanese, Korean or
Chinese. For each OCR region this finds the *available area*: the largest rectangle
that contains the text and stays inside the bubble (or caption box) around it.

How it works, and why it is colour-agnostic (bubbles are white, tinted, gradient or
dark in the sample pages):

1. Sample a thin ring just outside the text box. If the ring is not a fairly uniform
   colour, the text sits on artwork and there is no usable area: return ``None``.
2. Flood-fill outward from the ring's typical colour, in Lab, comparing each pixel
   with its neighbour so a gradient is followed; a dark outline is a large step and
   stops the fill. A global colour bound stops a slow leak through a soft edge.
3. Text pixels are holes in the fill, so the OCR boxes of text inside the bubble are
   added back and the mask is closed.
4. Reject a fill that is implausibly large for its text (it leaked into the page) or
   that reaches the edge of the search window (an open background).
5. Grow the largest rectangle that contains the text box and stays (almost entirely)
   inside the filled area. A bubble is roughly an ellipse, so this inscribed rectangle
   is what is usable, not the bubble's bounding box.

Everything is in original image pixels. Failure is always ``None``: the caller then
keeps its previous behaviour. Nothing here can raise on a bad box or a strange image.
"""

from __future__ import annotations

import logging
from typing import Sequence

import cv2
import numpy as np
from numpy.typing import NDArray

from backend.config import BubbleConfig

logger = logging.getLogger("auto-comic-translator.bubbles")

Box = tuple[int, int, int, int]  # x1, y1, x2, y2 (exclusive end), image pixels

# cv2.floodFill, 4-connected, fill the mask only, write 255 into it.
_FLOOD_FLAGS = 4 | cv2.FLOODFILL_MASK_ONLY | (255 << 8)


def _clamp_box(box: Sequence[float], width: int, height: int) -> Box | None:
    try:
        x1, y1, x2, y2 = (int(round(float(value))) for value in box)
    except (TypeError, ValueError):
        return None
    x1, x2 = max(0, min(x1, x2)), min(width, max(x1, x2))
    y1, y2 = max(0, min(y1, y2)), min(height, max(y1, y2))
    return (x1, y1, x2, y2) if x2 - x1 >= 1 and y2 - y1 >= 1 else None


def _color_distance(lab: NDArray[np.uint8], color: NDArray[np.float64]) -> NDArray[np.float64]:
    """Euclidean distance in (8-bit) Lab between every pixel and ``color``."""
    difference = lab.astype(np.float64) - color
    return np.sqrt(np.sum(difference * difference, axis=-1))


def _ring_coordinates(
    shape: tuple[int, ...], box: Box, gap: int, thickness: int
) -> tuple[NDArray[np.intp], NDArray[np.intp]] | None:
    """(x, y) of a ring ``thickness`` wide, starting ``gap`` pixels outside ``box``.

    Coordinates are in the same frame as ``box`` and clipped to ``shape``.
    """
    height, width = shape[:2]
    x1, y1, x2, y2 = box
    inner = (max(0, x1 - gap), max(0, y1 - gap), min(width, x2 + gap), min(height, y2 + gap))
    reach = gap + thickness
    outer = (max(0, x1 - reach), max(0, y1 - reach), min(width, x2 + reach), min(height, y2 + reach))
    keep = np.ones((outer[3] - outer[1], outer[2] - outer[0]), dtype=bool)
    keep[
        inner[1] - outer[1] : inner[3] - outer[1],
        inner[0] - outer[0] : inner[2] - outer[0],
    ] = False
    ys, xs = np.nonzero(keep)
    if len(ys) == 0:
        return None
    return xs + outer[0], ys + outer[1]


def _ring_pixels(
    lab: NDArray[np.uint8], box: Box, gap: int, thickness: int
) -> tuple[NDArray[np.uint8], NDArray[np.intp], NDArray[np.intp]] | None:
    """The ring's pixels and their (x, y) coordinates, in ROI coordinates."""
    coordinates = _ring_coordinates(lab.shape, box, gap, thickness)
    if coordinates is None:
        return None
    xs, ys = coordinates
    return lab[ys, xs], xs, ys


def _grow_rectangle(
    filled: NDArray[np.uint8], box: Box, coverage: float
) -> Box:
    """Largest rectangle around ``box`` whose every added strip is >= ``coverage`` filled."""
    height, width = filled.shape[:2]
    integral = cv2.integral(filled)

    def total(x1: int, y1: int, x2: int, y2: int) -> int:
        return int(
            integral[y2, x2] - integral[y1, x2] - integral[y2, x1] + integral[y1, x1]
        )

    left, top, right, bottom = box
    for step in (8, 4, 2, 1):
        changed = True
        while changed:
            changed = False
            # Round-robin over the four sides so growth is balanced, not one-sided.
            if left - step >= 0:
                area = step * (bottom - top)
                if total(left - step, top, left, bottom) >= coverage * area:
                    left -= step
                    changed = True
            if right + step <= width:
                area = step * (bottom - top)
                if total(right, top, right + step, bottom) >= coverage * area:
                    right += step
                    changed = True
            if top - step >= 0:
                area = step * (right - left)
                if total(left, top - step, right, top) >= coverage * area:
                    top -= step
                    changed = True
            if bottom + step <= height:
                area = step * (right - left)
                if total(left, bottom, right, bottom + step) >= coverage * area:
                    bottom += step
                    changed = True
    return left, top, right, bottom


# What one search window concluded.
_FOUND = "found"
_REJECT = "reject"  # no usable area: not a bubble, or a leak
_OPEN = "open"  # the fill reached the edge of the window: try a bigger one


def _detect_one(
    image: NDArray[np.uint8],
    box: Box,
    other_boxes: Sequence[Box],
    config: BubbleConfig,
) -> Box | None:
    height, width = image.shape[:2]
    x1, y1, x2, y2 = box
    box_width, box_height = x2 - x1, y2 - y1
    if box_width < config.min_box_px or box_height < config.min_box_px:
        return None

    previous_window = None
    for factor in config.margin_factors:
        margin = int(max(config.min_margin_px, factor * max(box_width, box_height)))
        window = (
            max(0, x1 - margin),
            max(0, y1 - margin),
            min(width, x2 + margin),
            min(height, y2 + margin),
        )
        if window == previous_window:
            break  # already looking at as much of the page as there is
        previous_window = window
        status, found = _detect_in_window(image, box, other_boxes, config, window)
        if status != _OPEN:
            return found
    return None


def _detect_in_window(
    image: NDArray[np.uint8],
    box: Box,
    other_boxes: Sequence[Box],
    config: BubbleConfig,
    window: Box,
) -> tuple[str, Box | None]:
    height, width = image.shape[:2]
    x1, y1, x2, y2 = box
    box_width, box_height = x2 - x1, y2 - y1
    rx1, ry1, rx2, ry2 = window
    roi = image[ry1:ry2, rx1:rx2]
    if roi.shape[0] < 8 or roi.shape[1] < 8:
        return _REJECT, None

    # 8-bit Lab (L scaled to 0..255), lightly blurred so JPEG noise and halftone dots
    # do not look like edges.
    lab = cv2.GaussianBlur(cv2.cvtColor(roi, cv2.COLOR_RGB2LAB), (3, 3), 0)
    local = (x1 - rx1, y1 - ry1, x2 - rx1, y2 - ry1)

    # 1. The ring just outside the text must be one fairly uniform colour.
    thickness = int(np.clip(round(0.08 * min(box_width, box_height)), 2, 6))
    ring = _ring_pixels(lab, local, config.ring_gap_px, thickness)
    if ring is None or len(ring[0]) < config.min_ring_pixels:
        return _REJECT, None
    pixels, ring_x, ring_y = ring
    typical = np.median(pixels, axis=0).astype(np.float64)
    ring_distance = _color_distance(pixels, typical)
    if np.mean(ring_distance <= config.ring_tolerance) < config.ring_uniformity:
        return _REJECT, None

    # Seed: the ring pixel closest to the typical colour (its coordinates, not a guess).
    nearest = int(np.argmin(ring_distance))
    seed = (int(ring_x[nearest]), int(ring_y[nearest]))

    # 2. Flood-fill, following gradients (neighbour-relative range), bounded overall.
    work = lab.copy()
    mask = np.zeros((lab.shape[0] + 2, lab.shape[1] + 2), dtype=np.uint8)
    lo = (config.flood_l, config.flood_ab, config.flood_ab, 0)
    cv2.floodFill(work, mask, seed, (0, 0, 0), lo, lo, _FLOOD_FLAGS)
    filled = mask[1:-1, 1:-1] == 255
    seed_color = lab[seed[1], seed[0]].astype(np.float64)
    filled &= _color_distance(lab, seed_color) <= config.max_color_distance

    # 3. Text inside the bubble is a hole in the fill: put the text boxes back. A
    # neighbouring box belongs to this bubble when the ring around it was reached by the
    # fill. (Neither its centre pixel nor its own interior is a test: in dense text the
    # centre is a glyph, and the gaps between glyphs are blurred to grey.)
    for other in (box, *other_boxes):
        ox1_, oy1_, ox2_, oy2_ = other
        wx1, wy1 = max(0, ox1_ - rx1), max(0, oy1_ - ry1)
        wx2, wy2 = min(filled.shape[1], ox2_ - rx1), min(filled.shape[0], oy2_ - ry1)
        if wx2 <= wx1 or wy2 <= wy1:
            continue
        if other != box:
            around = _ring_coordinates(
                filled.shape, (wx1, wy1, wx2, wy2), config.ring_gap_px, 3
            )
            if around is None or filled[around[1], around[0]].mean() < config.neighbor_ring_fraction:
                continue
        filled[
            max(0, wy1 - 1) : wy2 + 1,
            max(0, wx1 - 1) : wx2 + 1,
        ] = True
    filled_u8 = filled.astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (config.close_px, config.close_px))
    filled_u8 = cv2.morphologyEx(filled_u8, cv2.MORPH_CLOSE, kernel)

    # 4. Reject a fill that leaked into the page, or that is an open background.
    if int(filled_u8.sum()) > config.leak_factor * box_width * box_height:
        return _REJECT, None
    for touches_page_edge, edge in (
        (rx1 == 0, filled_u8[:, 0]),
        (rx2 == width, filled_u8[:, -1]),
        (ry1 == 0, filled_u8[0, :]),
        (ry2 == height, filled_u8[-1, :]),
    ):
        # Reaching the page's own edge is fine (a bubble can run off the crop); reaching
        # the edge of the search window means the fill kept going, so look wider.
        if not touches_page_edge and edge.mean() >= config.edge_touch_fraction:
            return _OPEN, None

    # 5. The largest rectangle around the text that stays inside the fill.
    left, top, right, bottom = _grow_rectangle(filled_u8, local, config.coverage)
    return _FOUND, (left + rx1, top + ry1, right + rx1, bottom + ry1)


def detect_bubbles(
    image: NDArray[np.uint8],
    boxes: Sequence[Sequence[float]],
    config: BubbleConfig | None = None,
) -> list[dict[str, int] | None]:
    """The available area around each OCR box, or ``None`` where there is none.

    ``image`` is RGB, ``boxes`` are ``(x1, y1, x2, y2)`` in the same pixels. The result
    is aligned with ``boxes``; each entry is ``{"x1", "y1", "x2", "y2"}``. The area
    always contains its box.
    """
    config = config or BubbleConfig()
    results: list[dict[str, int] | None] = [None] * len(boxes)
    if not config.enabled or image is None or image.ndim != 3 or image.shape[2] != 3:
        return results
    height, width = image.shape[:2]
    clamped = [_clamp_box(box, width, height) for box in boxes]
    valid = [box for box in clamped if box is not None]
    for index, box in enumerate(clamped):
        if box is None:
            continue
        try:
            found = _detect_one(image, box, [other for other in valid if other != box], config)
        except cv2.error:
            logger.warning("bubble detection failed for one region", exc_info=True)
            found = None
        if found is None:
            continue
        x1, y1, x2, y2 = found
        # By construction the area contains the box; keep that guarantee explicit.
        results[index] = {
            "x1": min(x1, box[0]),
            "y1": min(y1, box[1]),
            "x2": max(x2, box[2]),
            "y2": max(y2, box[3]),
        }
    return results


def bubble_fill_color(
    image: NDArray[np.uint8],
    box: Sequence[float],
    area: dict[str, int],
    config: BubbleConfig | None = None,
) -> str | None:
    """The colour (``#rrggbb``) that can be painted over the text in ``box``, or None.

    Phase 4.7. ``area`` is the region's available area; nothing outside it is looked at,
    because nothing outside it is painted. A colour is given only when the surroundings
    of the text are close to one flat colour. Anything else, including a failure here,
    is None: the source text is then left alone."""
    config = config or BubbleConfig()
    try:
        return _fill_color(image, box, area, config)
    except Exception:  # noqa: BLE001 - an optional rendering hint must never fail a request
        logger.warning("bubble fill colour failed for one region", exc_info=True)
        return None


def _fill_color(
    image: NDArray[np.uint8], box: Sequence[float], area: dict[str, int], config: BubbleConfig
) -> str | None:
    if image is None or image.ndim != 3 or image.shape[2] != 3:
        return None
    height, width = image.shape[:2]
    text = _clamp_box(box, width, height)
    bounds = _clamp_box((area["x1"], area["y1"], area["x2"], area["y2"]), width, height)
    if text is None or bounds is None:
        return None
    x1, y1, x2, y2 = text
    thickness = int(np.clip(round(0.08 * min(x2 - x1, y2 - y1)), 2, 6))
    reach = config.ring_gap_px + thickness
    left, top = max(bounds[0], x1 - reach), max(bounds[1], y1 - reach)
    right, bottom = min(bounds[2], x2 + reach), min(bounds[3], y2 + reach)
    roi = image[top:bottom, left:right]
    if roi.shape[0] < 8 or roi.shape[1] < 8:
        return None
    lab = cv2.GaussianBlur(cv2.cvtColor(roi, cv2.COLOR_RGB2LAB), (3, 3), 0)
    local = (x1 - left, y1 - top, x2 - left, y2 - top)
    ring = _ring_pixels(lab, local, config.ring_gap_px, thickness)
    if ring is None or len(ring[0]) < config.min_ring_pixels:
        return None
    pixels, ring_x, ring_y = ring
    typical = np.median(pixels, axis=0).astype(np.float64)
    near = _color_distance(pixels, typical) <= config.fill_tolerance
    if np.mean(near) < config.fill_uniformity:
        return None
    inside = lab[local[1] : local[3], local[0] : local[2]]
    if np.mean(_color_distance(inside, typical) <= config.fill_tolerance) < config.fill_min_background:
        return None
    # The colour itself comes from the unconverted pixels, so white stays white.
    red, green, blue = (int(round(v)) for v in np.median(roi[ring_y[near], ring_x[near]], axis=0))
    return f"#{red:02x}{green:02x}{blue:02x}"


def _center_inside(box: Box, area: dict[str, int]) -> bool:
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return area["x1"] <= cx <= area["x2"] and area["y1"] <= cy <= area["y2"]


def _area_overlap(a: dict[str, int], b: dict[str, int]) -> float:
    """Intersection over union of two available areas."""
    width = min(a["x2"], b["x2"]) - max(a["x1"], b["x1"])
    height = min(a["y2"], b["y2"]) - max(a["y1"], b["y1"])
    if width <= 0 or height <= 0:
        return 0.0
    inter = width * height
    union = (
        (a["x2"] - a["x1"]) * (a["y2"] - a["y1"])
        + (b["x2"] - b["x1"]) * (b["y2"] - b["y1"])
        - inter
    )
    return inter / union if union > 0 else 0.0


def group_lines_by_bubble(
    boxes: Sequence[Box], areas: Sequence[dict[str, int] | None]
) -> list[list[int]]:
    """Group OCR lines that sit in the same bubble.

    Only lines that have an available area take part; the rest are left to the caller's
    own grouping. Two lines are in the same bubble when one's text lies inside the
    other's area, or when their areas largely coincide (two columns of one bubble each
    find nearly the same rectangle). Groups are returned in order of their first line,
    each as a sorted list of indices.
    """
    count = len(boxes)
    parent = list(range(count))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for i in range(count):
        area_i = areas[i]
        if area_i is None:
            continue
        for j in range(i + 1, count):
            area_j = areas[j]
            if area_j is None:
                continue
            if (
                _center_inside(boxes[j], area_i)
                or _center_inside(boxes[i], area_j)
                or _area_overlap(area_i, area_j) >= 0.5
            ):
                parent[find(j)] = find(i)

    groups: dict[int, list[int]] = {}
    for index in range(count):
        if areas[index] is not None:
            groups.setdefault(find(index), []).append(index)
    return [sorted(members) for members in groups.values()]


def union_area(areas: Sequence[dict[str, int]]) -> dict[str, int]:
    """The smallest rectangle containing every area in ``areas``."""
    return {
        "x1": min(area["x1"] for area in areas),
        "y1": min(area["y1"] for area in areas),
        "x2": max(area["x2"] for area in areas),
        "y2": max(area["y2"] for area in areas),
    }
