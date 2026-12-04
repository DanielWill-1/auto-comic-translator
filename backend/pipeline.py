from __future__ import annotations

import dataclasses
import logging
import time
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from backend.bubbles import bubble_fill_color, detect_bubbles, group_lines_by_bubble, union_area
from backend.config import PipelineConfig
from backend.layout import is_vertical_text, order_boxes, order_page
from backend.ocr import OCREngine, OCRResponse, OCRResult
from backend.preprocessing import ImagePreprocessor

logger = logging.getLogger("auto-comic-translator.pipeline")


@dataclass(frozen=True)
class OCRStageTimings:
    preprocessing_ms: float = 0.0
    ocr_ms: float = 0.0
    grouping_ms: float = 0.0
    ocr_model_load_ms: float = 0.0


class OCRPipeline:
    def __init__(self, config: PipelineConfig | None = None) -> None:
        self.config = config or PipelineConfig()
        self._preprocessor = ImagePreprocessor(self.config.preprocessing)
        self._ocr = OCREngine(
            confidence_threshold=self.config.confidence_threshold,
            use_gpu=self.config.use_gpu,
        )

    def run(
        self,
        image: NDArray[np.uint8],
        source_language: str = "auto",
    ) -> OCRResponse:
        preprocessed = self._preprocessor.enhance(image)
        response = self._ocr.recognize(preprocessed, source_language=source_language)
        return response

    def run_with_grouping(
        self,
        image: NDArray[np.uint8],
        source_language: str = "auto",
    ) -> OCRResponse:
        response, _ = self.run_with_grouping_timed(
            image, source_language=source_language
        )
        return response

    def run_with_grouping_timed(
        self,
        image: NDArray[np.uint8],
        source_language: str = "auto",
    ) -> tuple[OCRResponse, OCRStageTimings]:
        preprocessing_start = time.perf_counter()
        preprocessed = self._preprocessor.enhance(image)
        preprocessing_ms = (time.perf_counter() - preprocessing_start) * 1000

        response = self._ocr.recognize(
            preprocessed, source_language=source_language
        )
        grouping_start = time.perf_counter()
        grouped = self._group_text_regions(response.results, image=image)
        response.results, response.layout = self._order_regions(grouped, image)
        grouping_ms = (time.perf_counter() - grouping_start) * 1000
        return response, OCRStageTimings(
            preprocessing_ms=preprocessing_ms,
            ocr_ms=response.ocr_engine_time_ms,
            grouping_ms=grouping_ms,
            ocr_model_load_ms=response.model_load_time_ms,
        )

    @staticmethod
    def _result_box(result: OCRResult) -> tuple[float, float, float, float]:
        xs = [pt[0] for pt in result.bbox]
        ys = [pt[1] for pt in result.bbox]
        return (min(xs), min(ys), max(xs), max(ys))

    def _order_regions(
        self, results: list[OCRResult], image: NDArray[np.uint8]
    ) -> tuple[list[OCRResult], dict | None]:
        """Put regions in reading order and say which panel each is in.

        The page is split into panels (see backend/layout.py) and read panel by panel:
        top to bottom, and across a row right to left for a Japanese page, left to right
        otherwise. Within a panel, vertical text reads in columns from the right. With layout
        analysis off, or on any unexpected failure, the regions keep the order grouping gave.
        """
        if not results or not self.config.layout.enabled:
            return results, None
        try:
            boxes = [self._result_box(result) for result in results]
            rtl_page = self._dominant_language(results) == "ja"
            page = order_page(boxes, image, rtl_page, self.config.layout)
            ordered = [
                dataclasses.replace(results[index], panel=page.panel_of[index])
                for index in page.order
            ]
            layout = {
                "reading_direction": page.reading_direction,
                "panels": [
                    {"x1": int(x1), "y1": int(y1), "x2": int(x2), "y2": int(y2)}
                    for x1, y1, x2, y2 in page.panels
                ],
            }
            return ordered, layout
        except Exception:  # noqa: BLE001 - ordering is a refinement; it must never fail a request
            logger.exception("reading-order analysis failed; keeping the grouping order")
            return results, None

    def _group_text_regions(
        self,
        results: list[OCRResult],
        image: NDArray[np.uint8] | None = None,
    ) -> list[OCRResult]:
        """Merge nearby OCR lines into regions.

        With the original ``image`` and bubble detection on, lines that share a speech
        bubble or text area are grouped by bubble (each region then carries that area as
        ``bubble``), and only the lines with no detectable bubble fall back to grouping
        by vertical proximity. Without an image, or with detection off, it is exactly the
        proximity grouping.
        """
        if image is not None and self.config.bubbles.enabled and results:
            try:
                return self._group_with_bubbles(results, image)
            except Exception:  # noqa: BLE001 - an optional layout hint must never fail a request
                logger.exception("bubble-aware grouping failed; using proximity grouping")
        return self._group_by_proximity(results)

    def _group_with_bubbles(
        self, results: list[OCRResult], image: NDArray[np.uint8]
    ) -> list[OCRResult]:
        boxes = []
        for result in results:
            xs = [pt[0] for pt in result.bbox]
            ys = [pt[1] for pt in result.bbox]
            boxes.append((min(xs), min(ys), max(xs), max(ys)))
        areas = detect_bubbles(image, boxes, self.config.bubbles)
        bubble_groups = group_lines_by_bubble(boxes, areas)

        merged: list[OCRResult] = []
        grouped_indices: set[int] = set()
        for indices in bubble_groups:
            grouped_indices.update(indices)
            members = [results[i] for i in indices]
            region = members[0] if len(members) == 1 else self._merge_group(members)
            area = union_area([areas[i] for i in indices])
            fill = bubble_fill_color(image, self._result_box(region), area, self.config.bubbles)
            merged.append(dataclasses.replace(region, bubble=area, bubble_fill=fill))
        # Lines with no detectable bubble keep the vertical-proximity grouping.
        leftovers = [r for i, r in enumerate(results) if i not in grouped_indices]
        merged.extend(self._group_by_proximity(leftovers))
        merged.sort(key=self._bbox_center_y)
        return merged

    def _group_by_proximity(self, results: list[OCRResult]) -> list[OCRResult]:
        if len(results) < 2:
            return results

        proximity = self.config.text_group_proximity_px
        gap_factor = self.config.text_group_max_gap_factor
        order = sorted(range(len(results)), key=lambda i: self._bbox_center_y(results[i]))
        boxes = {i: self._result_box(results[i]) for i in order}
        parent = {i: i for i in order}

        def find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        for position, i in enumerate(order):
            for j in order[position + 1 :]:
                if self._distance(results[i], results[j]) > proximity:
                    break  # sorted by height: every later line is further away
                if gap_factor > 0 and self._sideways_gap_too_wide(boxes[i], boxes[j], gap_factor):
                    continue
                parent[find(j)] = find(i)

        by_root: dict[int, list[OCRResult]] = {}
        for i in order:
            by_root.setdefault(find(i), []).append(results[i])
        groups = list(by_root.values())

        merged: list[OCRResult] = []
        for group in groups:
            if len(group) == 1:
                merged.append(group[0])
            else:
                merged.append(self._merge_group(group))
        return merged

    @staticmethod
    def _sideways_gap_too_wide(
        a: tuple[float, float, float, float],
        b: tuple[float, float, float, float],
        factor: float,
    ) -> bool:
        gap = max(0.0, max(a[0], b[0]) - min(a[2], b[2]))
        thickness = max(
            min(a[2] - a[0], a[3] - a[1]), min(b[2] - b[0], b[3] - b[1]), 1.0
        )
        return gap > factor * thickness

    @staticmethod
    def _bbox_center_y(result: OCRResult) -> float:
        ys = [pt[1] for pt in result.bbox]
        return (min(ys) + max(ys)) / 2.0

    def _distance(self, a: OCRResult, b: OCRResult) -> float:
        ay = self._bbox_center_y(a)
        by = self._bbox_center_y(b)
        return abs(ay - by)

    def _merge_group(self, group: list[OCRResult]) -> OCRResult:
        # Lines are joined in reading order: horizontal text top to bottom, vertical text in
        # columns from the right. (They used to be joined by left edge, which put the first
        # line of a centred caption last and the columns of a Japanese bubble backwards.)
        boxes = [self._result_box(r) for r in group]
        in_order = [group[i] for i in order_boxes(boxes, rtl=is_vertical_text(boxes))]
        merged_text = " ".join(r.text for r in in_order)
        merged_conf = sum(r.confidence for r in group) / len(group)
        all_pts = [pt for r in group for pt in r.bbox]
        xs = [p[0] for p in all_pts]
        ys = [p[1] for p in all_pts]
        merged_bbox = [
            [min(xs), min(ys)],
            [max(xs), min(ys)],
            [max(xs), max(ys)],
            [min(xs), max(ys)],
        ]
        return OCRResult(
            text=merged_text,
            confidence=round(merged_conf, 4),
            bbox=merged_bbox,
            # Deterministic policy for a merged multi-line region: the
            # confidence-weighted dominant language. Grouping keys off vertical
            # proximity, so a merged region is expected to be one language;
            # this picks the most confident detection if it is ever mixed.
            language=self._dominant_language(group),
        )

    @staticmethod
    def _dominant_language(results: list[OCRResult]) -> str | None:
        """Return the confidence-weighted dominant language of a region group.

        Detections contributed by the same OCR reader already share a
        ``language`` value, so weighting by confidence is a simple, stable way
        to break ties without introducing another heuristic.
        """
        scores: dict[str, float] = {}
        for r in results:
            lang = r.language
            if lang is None or lang == "auto":
                continue
            scores[lang] = scores.get(lang, 0.0) + r.confidence
        if not scores:
            return results[0].language if results else None
        return max(scores, key=lambda k: (scores[k], k))
