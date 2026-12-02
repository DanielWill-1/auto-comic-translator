"""Phase 4.3 — reading order: lines within a bubble, panels, and regions on a page.

Regions used to come back sorted by vertical position alone, and the lines inside one
group were joined left to right. Both are wrong for comics:

* Horizontal text reads top to bottom; vertical text (Japanese, traditional Chinese)
  reads in columns from right to left. Joining by left edge put a Korean caption's first
  line last and a Japanese bubble's columns backwards, so the translation read wrongly.
* A page is read panel by panel: top to bottom, and within a row right to left for
  Japanese manga, left to right otherwise. Sorting by vertical position alone interleaves
  the text of side-by-side panels.

Both use one classical idea, a recursive XY-cut: split a set of rectangles wherever an empty
gap separates them, read the pieces in order, and recurse. For text lines the gaps are
between the boxes; for a page they are the gutters between panels, found from the image.

This is exploratory (the roadmap says so): it is the simplest method that works on white or
dark gutters, it fails safe (a page with no clean gutters is one panel, which leaves the
text-box ordering to do the work), and nothing here ever raises on odd input.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Sequence

import cv2
import numpy as np
from numpy.typing import NDArray

from backend.config import LayoutConfig

logger = logging.getLogger("auto-comic-translator.layout")

Box = tuple[float, float, float, float]  # x1, y1, x2, y2


# --------------------------------------------------------------------------------------
# Reading order of boxes (text lines, or regions inside one panel)
# --------------------------------------------------------------------------------------


def _center(box: Box) -> tuple[float, float]:
    return (box[0] + box[2]) / 2, (box[1] + box[3]) / 2


def is_vertical_text(boxes: Sequence[Box], aspect: float = 1.5) -> bool:
    """Whether most of the text (by area) is set in tall narrow columns."""
    tall = wide = 0.0
    for x1, y1, x2, y2 in boxes:
        width, height = max(x2 - x1, 1e-6), max(y2 - y1, 1e-6)
        area = width * height
        if height >= aspect * width:
            tall += area
        elif width >= aspect * height:
            wide += area
    return tall > wide


def _split_on_gaps(
    indices: list[int], boxes: Sequence[Box], axis: int, shrink: float
) -> list[list[int]] | None:
    """Split ``indices`` into groups separated by an empty gap along ``axis``.

    ``axis`` 0 is x, 1 is y. Each box's extent is shrunk a little first, so boxes that merely
    touch or overlap by OCR slop still count as separated. Returns the groups in increasing
    order along the axis, or None when there is no gap.
    """
    spans = []
    for index in indices:
        lo, hi = boxes[index][axis], boxes[index][axis + 2]
        margin = (hi - lo) * shrink / 2
        spans.append((lo + margin, hi - margin, index))
    spans.sort()
    groups: list[list[int]] = [[spans[0][2]]]
    reach = spans[0][1]
    for lo, hi, index in spans[1:]:
        if lo >= reach:
            groups.append([index])
        else:
            groups[-1].append(index)
        reach = max(reach, hi)
    return groups if len(groups) > 1 else None


def order_boxes(
    boxes: Sequence[Box], rtl: bool, shrink: float = 0.15
) -> list[int]:
    """Indices of ``boxes`` in reading order, by recursive XY-cut.

    Rows are read top to bottom. Side-by-side columns are read right to left when ``rtl``
    (vertical text, or a Japanese manga page) and left to right otherwise. Boxes that cannot be
    separated by any gap fall back to a plain sort in the same direction.
    """

    def order(indices: list[int]) -> list[int]:
        if len(indices) <= 1:
            return list(indices)
        bands = _split_on_gaps(indices, boxes, 1, shrink)
        if bands:
            return [i for band in bands for i in order(band)]
        columns = _split_on_gaps(indices, boxes, 0, shrink)
        if columns:
            if rtl:
                columns.reverse()
            return [i for column in columns for i in order(column)]
        # Overlapping in both directions: no clean cut. Keep the direction, deterministically.
        centers = {i: _center(boxes[i]) for i in indices}
        if rtl:
            return sorted(indices, key=lambda i: (-centers[i][0], centers[i][1], i))
        return sorted(indices, key=lambda i: (centers[i][1], centers[i][0], i))

    return order(list(range(len(boxes))))


# --------------------------------------------------------------------------------------
# Panels
# --------------------------------------------------------------------------------------


@dataclass
class PanelNode:
    """A panel (a leaf) or a cut (children separated by a gutter)."""

    rect: Box
    axis: int | None = None  # None for a leaf; 1 = children stacked, 0 = side by side
    children: tuple["PanelNode", ...] = ()

    def leaves(self, rtl: bool) -> list[Box]:
        """The panels in reading order."""
        if not self.children:
            return [self.rect]
        ordered = list(self.children)
        if self.axis == 0 and rtl:
            ordered.reverse()
        return [leaf for child in ordered for leaf in child.leaves(rtl)]


def _ink_mask(
    gray: NDArray[np.uint8], background: int, config: LayoutConfig
) -> NDArray[np.bool_]:
    """True where a pixel differs from ``background`` by more than ``ink_delta``."""
    return np.abs(gray.astype(np.int16) - background) > config.ink_delta


def _find_gutters(
    ink: NDArray[np.bool_], rect: tuple[int, int, int, int], min_gutter: int, empty_fraction: float
) -> list[tuple[int, int, int]]:
    """Every empty gutter inside ``rect`` as (axis, start, end), thickest first.

    A gutter is a run of rows (axis 1) or columns (axis 0) that are almost free of ink. Runs
    touching the edge of the rectangle are margins, not gutters.
    """
    x1, y1, x2, y2 = rect
    sub = ink[y1:y2, x1:x2]
    found: list[tuple[int, int, int, int]] = []  # (thickness, axis, start, end)
    for axis, profile in ((1, sub.mean(axis=1)), (0, sub.mean(axis=0))):
        empty = profile <= empty_fraction
        start = None
        for position in range(len(empty) + 1):
            is_empty = position < len(empty) and empty[position]
            if is_empty and start is None:
                start = position
            elif not is_empty and start is not None:
                thickness = position - start
                if start > 0 and position < len(empty) and thickness >= min_gutter:
                    origin = y1 if axis == 1 else x1
                    found.append((thickness, axis, origin + start, origin + position))
                start = None
    found.sort(key=lambda item: (-item[0], item[1], item[2]))
    return [(axis, start, end) for _, axis, start, end in found]


def _trim_to_ink(
    ink: NDArray[np.bool_], rect: tuple[int, int, int, int]
) -> tuple[int, int, int, int] | None:
    x1, y1, x2, y2 = rect
    sub = ink[y1:y2, x1:x2]
    rows = np.flatnonzero(sub.any(axis=1))
    columns = np.flatnonzero(sub.any(axis=0))
    if len(rows) == 0 or len(columns) == 0:
        return None
    return x1 + int(columns[0]), y1 + int(rows[0]), x1 + int(columns[-1]) + 1, y1 + int(rows[-1]) + 1


def detect_panels(image: NDArray[np.uint8], config: LayoutConfig | None = None) -> PanelNode | None:
    """Split a page into panels by recursively cutting along empty gutters.

    Returns a tree whose leaves are panels (in original image pixels), or None when the
    image is unusable. A page with no clean gutter comes back as a single leaf.
    """
    config = config or LayoutConfig()
    if image is None or image.ndim != 3 or image.shape[2] != 3 or min(image.shape[:2]) < 16:
        return None
    height, width = image.shape[:2]
    if min(height, width) < config.min_page_short_px or max(height, width) < config.min_page_long_px:
        # A crop (a caption, one bubble) is not a page: one panel, nothing to cut.
        return PanelNode((0.0, 0.0, float(width), float(height)))
    scale = min(1.0, config.max_side_px / max(height, width))
    small = cv2.resize(image, (max(1, round(width * scale)), max(1, round(height * scale))), interpolation=cv2.INTER_AREA) if scale < 1 else image
    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)

    small_height, small_width = gray.shape
    long_side = max(small_height, small_width)
    min_gutter = max(3, int(config.min_gutter_fraction * long_side))
    min_panel = max(8, int(config.min_panel_fraction * long_side), int(config.min_panel_px * scale))

    def split(ink: NDArray[np.bool_]) -> PanelNode | None:
        def is_sliver(node: PanelNode) -> bool:
            return min(node.rect[2] - node.rect[0], node.rect[3] - node.rect[1]) * scale < min_panel

        def build(rect: tuple[int, int, int, int], depth: int) -> PanelNode | None:
            trimmed = _trim_to_ink(ink, rect)
            if trimmed is None:
                return None
            node_rect = _to_original(trimmed, scale, width, height)
            x1, y1, x2, y2 = trimmed
            if depth >= config.max_depth or (x2 - x1 < 2 * min_panel and y2 - y1 < 2 * min_panel):
                return PanelNode(node_rect)
            for axis, start, end in _find_gutters(ink, trimmed, min_gutter, config.empty_fraction):
                if axis == 1:
                    parts = [(x1, y1, x2, start), (x1, end, x2, y2)]
                else:
                    parts = [(x1, y1, start, y2), (end, y1, x2, y2)]
                children = [build(part, depth + 1) for part in parts]
                # A side that is only a sliver (a browser bar, a page margin) is not a panel.
                children = [c for c in children if c is not None and not is_sliver(c)]
                if len(children) >= 2:
                    return PanelNode(node_rect, axis, tuple(children))
                if len(children) == 1:
                    return children[0]
            return PanelNode(node_rect)

        return build((0, 0, small_width, small_height), 0)

    # Gutters are white on almost every page and black on a few. White is tried first; black
    # only when white finds no panels at all. (Guessing the background from the image's most
    # common grey fails whenever the panels cover most of the page, and sampling the page
    # border mistakes a dark browser bar for the page.)
    result: PanelNode | None = None
    for background in (255, 0):
        ink = cv2.medianBlur(_ink_mask(gray, background, config).astype(np.uint8), 3).astype(bool)
        tree = split(ink)
        if tree is not None and (result is None or tree.children):
            result = tree
        if tree is not None and tree.children:
            break
    return result


def _to_original(rect: tuple[int, int, int, int], scale: float, width: int, height: int) -> Box:
    x1, y1, x2, y2 = rect
    return (
        float(max(0, round(x1 / scale))),
        float(max(0, round(y1 / scale))),
        float(min(width, round(x2 / scale))),
        float(min(height, round(y2 / scale))),
    )


# --------------------------------------------------------------------------------------
# Regions on a page
# --------------------------------------------------------------------------------------


def _distance_to(box: Box, point: tuple[float, float]) -> float:
    dx = max(box[0] - point[0], 0.0, point[0] - box[2])
    dy = max(box[1] - point[1], 0.0, point[1] - box[3])
    return (dx * dx + dy * dy) ** 0.5


def assign_to_panels(boxes: Sequence[Box], panels: Sequence[Box]) -> list[int]:
    """The index of the panel each box belongs to: the one holding its centre, else the nearest."""
    assignment = []
    for box in boxes:
        center = _center(box)
        inside = [
            index
            for index, panel in enumerate(panels)
            if panel[0] <= center[0] <= panel[2] and panel[1] <= center[1] <= panel[3]
        ]
        if inside:
            # Nested/overlapping panels cannot happen from a cut tree; take the smallest to be safe.
            assignment.append(min(inside, key=lambda i: (panels[i][2] - panels[i][0]) * (panels[i][3] - panels[i][1])))
        else:
            assignment.append(min(range(len(panels)), key=lambda i: (_distance_to(panels[i], center), i)))
    return assignment


@dataclass
class PageOrder:
    """The reading order of a page's regions."""

    order: list[int]  # indices into the input boxes, in reading order
    panel_of: list[int | None]  # per input box: index into `panels`, or None
    panels: list[Box]  # panels in reading order
    reading_direction: str  # "rtl" or "ltr"


def order_page(
    boxes: Sequence[Box],
    image: NDArray[np.uint8] | None,
    rtl_page: bool,
    config: LayoutConfig | None = None,
) -> PageOrder:
    """Reading order for the regions of one page.

    With a usable image the page is split into panels and the panels are read in order
    (right to left across a row when ``rtl_page``); within a panel the regions follow the box
    XY-cut, which reads vertical text columns right to left. Without panels, or on any failure,
    the regions are ordered by the box XY-cut alone.
    """
    config = config or LayoutConfig()
    direction = "rtl" if rtl_page else "ltr"
    boxes = [tuple(float(v) for v in box) for box in boxes]  # type: ignore[misc]
    panels: list[Box] = []
    if config.enabled and image is not None and boxes:
        try:
            tree = detect_panels(image, config)
            if tree is not None:
                panels = tree.leaves(rtl_page)
        except cv2.error:
            logger.warning("panel detection failed; ordering by text boxes only", exc_info=True)
            panels = []

    if len(panels) <= 1:
        within = order_boxes(boxes, rtl_page, config.box_shrink)
        single = [panels[0]] if panels else []
        return PageOrder(within, [0 if single else None] * len(boxes), single, direction)

    assignment = assign_to_panels(boxes, panels)
    ordered: list[int] = []
    for panel_index in range(len(panels)):
        members = [i for i, assigned in enumerate(assignment) if assigned == panel_index]
        if not members:
            continue
        local = order_boxes([boxes[i] for i in members], rtl_page, config.box_shrink)
        ordered.extend(members[i] for i in local)
    return PageOrder(ordered, list(assignment), panels, direction)
