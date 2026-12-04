"""Auto-mode merging of regions reported by several OCR readers.

Auto mode runs every installed reader on the page. A reader that does not know the
page's script produces fragments (``J=``, ``78``, a lone Hangul glyph) that used to
win or survive the merge. These tests use fake readers only: no model is loaded and
nothing is downloaded. The expectations come from real samples recorded in
``samples/`` (see ``docs/development/ENGINEERING_LOG.md``, "Auto-mode merge").
"""

from __future__ import annotations

import numpy as np
import pytest

import backend.ocr as ocr_module
from backend.config import AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE
from backend.ocr import OCREngine, OCRResult


def box(x1: int, y1: int, x2: int, y2: int) -> list[list[int]]:
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


class Rows:
    """Legacy-style reader returning several fixed (text, confidence, box) rows."""

    def __init__(self, *rows: tuple[str, float, list[list[int]]]) -> None:
        self.rows = rows

    def ocr(self, image, cls=False):
        return [[(polygon, (text, conf)) for text, conf, polygon in self.rows]]


def run_auto(monkeypatch, readers: dict[str, Rows]) -> list[OCRResult]:
    """Run auto mode with the given readers; every reader has its own model set."""
    monkeypatch.setattr(
        ocr_module, "is_reader_available", lambda lang_key: lang_key in readers
    )
    monkeypatch.setattr(ocr_module, "_reader_model_signature", lambda lang_key: (lang_key,))
    engine = OCREngine(use_gpu=False)
    engine._readers.update(readers)
    image = np.zeros((600, 600, 3), dtype=np.uint8)
    return engine.recognize(image, source_language="auto").results


def texts(results: list[OCRResult]) -> set[str]:
    return {result.text for result in results}


def languages(results: list[OCRResult]) -> dict[str, str | None]:
    return {result.text: result.language for result in results}


# --- cross-reader duplicate suppression -------------------------------------


def test_script_less_fragment_does_not_replace_the_real_line(monkeypatch):
    """Real sample ``122805``: Korean reader 'J=' 0.88 beat Japanese 0.76 over one box."""
    line = box(40, 74, 71, 167)
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("J=", 0.88, line)),
            "ja": Rows(("こね鉢！！", 0.76, box(40, 74, 71, 166))),
        },
    )
    assert texts(results) == {"こね鉢！！"}


def test_fragment_does_not_replace_the_full_sentence_on_a_chinese_page(monkeypatch):
    """Real sample ``015435``: '78' (1.00) replaced '每周干78小时，' (1.00)."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("78", 1.0, box(125, 109, 527, 182))),
            "ja": Rows(
                ("曾经在垃圾中小公司里", 1.0, box(66, 48, 626, 104)),
                ("每周干78小时，", 1.0, box(128, 113, 522, 176)),
                ("身为社畜的我。", 1.0, box(147, 182, 507, 241)),
            ),
        },
    )
    assert "每周干78小时，" in texts(results)
    assert "78" not in texts(results)


def test_kana_glyph_does_not_replace_a_korean_line(monkeypatch):
    """Real sample ``015537``: the Japanese reader read 'ユ' at 0.99 over Hangul 0.95."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(
                ("그날도", 0.95, box(166, 36, 317, 108)),
                ("평화로운 오후였다", 1.0, box(51, 201, 435, 269)),
            ),
            "ja": Rows(("ユ", 0.99, box(162, 32, 321, 112))),
        },
    )
    assert texts(results) == {"그날도", "평화로운 오후였다"}
    assert set(languages(results).values()) == {"ko"}


def test_script_less_duplicates_still_resolve_by_confidence(monkeypatch):
    """Two readers that both own nothing special keep the more confident read."""
    results = run_auto(
        monkeypatch,
        {
            "ja": Rows(
                ("44", 0.58, box(95, 125, 103, 139)),
                ("44", 0.61, box(95, 125, 103, 139)),
                ("そば用", 0.82, box(70, 74, 102, 147)),
            ),
        },
    )
    assert sorted(result.confidence for result in results if result.text == "44") == [0.61]


def test_the_owning_reader_wins_a_bare_number_over_the_wrong_reader(monkeypatch):
    """The Korean reader's weaker-script-less '44' no longer replaces the page's own."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("44", 0.60, box(95, 125, 103, 139))),
            "ja": Rows(
                ("44", 0.58, box(95, 125, 103, 139)),
                ("そば用", 0.82, box(70, 74, 102, 147)),
            ),
        },
    )
    assert sorted(result.confidence for result in results if result.text == "44") == [0.58]


# --- weak foreign-script regions ---------------------------------------------


def test_weak_hangul_on_a_chinese_page_is_dropped(monkeypatch):
    """Real sample ``015446``: a 0.38 Hangul glyph was kept and labelled Korean."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("주", 0.38, box(27, 46, 184, 242))),
            "ja": Rows(("歪頭", 0.82, box(0, 1, 365, 266))),
        },
    )
    assert texts(results) == {"歪頭"}
    assert languages(results) == {"歪頭": "zh"}


def test_confident_foreign_script_text_survives_on_a_mixed_page(monkeypatch):
    """A genuine Korean line on a Chinese page must not be filtered away."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("안녕하세요 여러분", 0.93, box(10, 400, 300, 450))),
            "ja": Rows(
                ("我成了反派们的金主", 1.0, box(10, 10, 300, 60)),
                ("每周五0点更新", 1.0, box(10, 100, 300, 150)),
            ),
        },
    )
    assert languages(results)["안녕하세요 여러분"] == "ko"
    assert languages(results)["我成了反派们的金主"] == "zh"


def test_foreign_script_at_the_floor_is_kept(monkeypatch):
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("주", AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE, box(400, 400, 440, 440))),
            "ja": Rows(("歪頭歪頭歪頭", 0.9, box(0, 0, 200, 60))),
        },
    )
    assert "주" in texts(results)


def test_weak_script_less_regions_are_not_subject_to_the_floor(monkeypatch):
    """Digits and punctuation carry no script, so the floor never applies to them."""
    results = run_auto(
        monkeypatch,
        {
            "ja": Rows(
                ("お湯を沸かす", 0.95, box(0, 0, 100, 40)),
                ("44", 0.30, box(300, 300, 340, 340)),
            ),
        },
    )
    assert "44" in texts(results)


# --- page language ------------------------------------------------------------


def row(text: str, conf: float, reader: str = "ja") -> tuple:
    return (text, conf, box(0, 0, 10, 10), ocr_module._script_language(text), reader)


def test_low_confidence_junk_cannot_name_the_page():
    rows = [row("歪頭", 0.82), row("주", 0.38, "ko"), row("주", 0.38, "ko"), row("주", 0.38, "ko")]
    assert ocr_module._page_script_language(rows) == "zh"


def test_a_single_glyph_does_not_outvote_a_real_line():
    rows = [row("ユ", 0.99), row("평화로운 오후였다", 0.97, "ko")]
    assert ocr_module._page_script_language(rows) == "ko"


def test_page_language_falls_back_to_weak_rows_when_nothing_clears_the_bar():
    assert ocr_module._page_script_language([row("주", 0.2, "ko")]) == "ko"


def test_page_language_is_none_without_any_script():
    assert ocr_module._page_script_language([row("44", 0.9), row("…", 0.9)]) is None


# --- kanji-only labelling ------------------------------------------------------


def test_kanji_only_words_on_a_japanese_page_are_japanese(monkeypatch):
    """Real sample ``122337``: '社長秘書' was labelled zh and sent to the zh model."""
    results = run_auto(
        monkeypatch,
        {
            "ja": Rows(
                ("してんなー", 0.99, box(43, 8, 59, 69)),
                ("今日もビシっと", 0.94, box(57, 6, 74, 91)),
                ("社長秘書", 0.78, box(1, 41, 27, 102)),
            ),
        },
    )
    assert languages(results)["社長秘書"] == "ja"


def test_kanji_only_page_stays_chinese(monkeypatch):
    results = run_auto(
        monkeypatch, {"ja": Rows(("歪頭", 0.82, box(0, 1, 365, 266)))}
    )
    assert languages(results) == {"歪頭": "zh"}


def test_hanja_on_a_korean_page_is_korean(monkeypatch):
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(
                ("평화로운 오후였다", 1.0, box(51, 201, 435, 269)),
                ("大韓", 0.9, box(10, 10, 60, 50)),
            ),
        },
    )
    assert languages(results)["大韓"] == "ko"


# --- explicit mode is untouched -------------------------------------------------


def test_explicit_mode_keeps_confidence_only_dedup_and_never_relabels(monkeypatch):
    """Explicit ja: the higher-confidence overlapping row still wins, label stays 'ja'."""
    monkeypatch.setattr(ocr_module, "is_reader_available", lambda lang_key: True)
    engine = OCREngine(use_gpu=False)
    engine._readers["ja"] = Rows(
        ("J=", 0.88, box(40, 74, 71, 167)),
        ("こね鉢！！", 0.76, box(40, 74, 71, 166)),
        ("주", 0.20, box(300, 300, 340, 340)),
    )
    image = np.zeros((600, 600, 3), dtype=np.uint8)

    results = engine.recognize(image, source_language="ja").results

    assert texts(results) == {"J=", "주"}
    assert {result.language for result in results} == {"ja"}


@pytest.mark.parametrize("source_language", ["ko", "zh", "zh-Hant"])
def test_explicit_mode_never_filters_by_script(monkeypatch, source_language):
    monkeypatch.setattr(ocr_module, "is_reader_available", lambda lang_key: True)
    engine = OCREngine(use_gpu=False)
    engine._readers[source_language] = Rows(("ユ", 0.2, box(0, 0, 20, 20)))
    image = np.zeros((100, 100, 3), dtype=np.uint8)

    results = engine.recognize(image, source_language=source_language).results

    assert [(r.text, r.language) for r in results] == [("ユ", source_language)]


# --- weak fragments from a reader that does not own the page -------------------------


def test_wrong_reader_letter_fragments_are_dropped(monkeypatch):
    """Real samples: the Korean reader emitted 'KA', 'k_- 4', '7044+7' on Japanese pages."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(
                ("KA", 0.56, box(127, 293, 138, 315)),
                ("k_- 4", 0.55, box(110, 62, 117, 86)),
                ("7044+7", 0.54, box(81, 479, 125, 498)),
            ),
            "ja": Rows(("買っとく", 0.97, box(187, 286, 206, 332))),
        },
    )
    assert texts(results) == {"買っとく"}


def test_a_confident_fragment_from_the_wrong_reader_is_kept(monkeypatch):
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("2024", 0.95, box(300, 300, 360, 330))),
            "ja": Rows(("買っとく", 0.97, box(187, 286, 206, 332))),
        },
    )
    assert "2024" in texts(results)


def test_punctuation_only_text_from_the_wrong_reader_is_kept(monkeypatch):
    """An ellipsis can be a real silent bubble, so it is never filtered here."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("………", 0.65, box(130, 236, 141, 269)), ("?!", 0.6, box(10, 10, 30, 40))),
            "ja": Rows(("買っとく", 0.97, box(187, 286, 206, 332))),
        },
    )
    assert {"………", "?!"} <= texts(results)


def test_the_owning_readers_own_junk_is_not_touched(monkeypatch):
    """Same-reader junk is the same in explicit mode; this rule is only about the other reader."""
    results = run_auto(
        monkeypatch,
        {"ja": Rows(("買っとく", 0.97, box(187, 286, 206, 332)), ("VN", 0.7, box(242, 35, 265, 72)))},
    )
    assert {"買っとく", "VN"} <= texts(results)


def test_on_a_korean_page_the_japanese_readers_fragments_are_dropped(monkeypatch):
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("평화로운 오후였다", 1.0, box(51, 201, 435, 269))),
            "ja": Rows(("AB12", 0.6, box(400, 400, 440, 430))),
        },
    )
    assert texts(results) == {"평화로운 오후였다"}


def test_text_with_a_script_is_never_removed_by_this_rule(monkeypatch):
    """Hangul from the Korean reader on a Japanese page is judged by the script rule, not this one."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("안녕하세요 여러분", 0.7, box(10, 400, 300, 450))),
            "ja": Rows(
                ("我成了反派们的金主", 1.0, box(10, 10, 300, 60)),
                ("每周五0点更新", 1.0, box(10, 100, 300, 150)),
            ),
        },
    )
    assert "안녕하세요 여러분" in texts(results)


def test_nothing_is_filtered_when_no_reader_that_ran_owns_the_page(monkeypatch):
    """Page is Chinese but only the Japanese and Korean readers ran: nobody to trust."""
    results = run_auto(
        monkeypatch,
        {
            "ko": Rows(("KA", 0.56, box(10, 200, 30, 230))),
            "ja": Rows(("歪頭", 0.82, box(0, 1, 100, 60))),
        },
    )
    # the page is Chinese ('zh'); no reader keyed 'zh' ran, so the rule stands down
    assert "KA" in texts(results)


def test_the_foreign_reader_rule_leaves_explicit_mode_alone(monkeypatch):
    monkeypatch.setattr(ocr_module, "is_reader_available", lambda lang_key: True)
    engine = OCREngine(use_gpu=False)
    engine._readers["ko"] = Rows(("KA", 0.56, box(10, 10, 30, 40)), ("한국어", 0.9, box(60, 10, 120, 40)))
    image = np.zeros((100, 200, 3), dtype=np.uint8)
    results = engine.recognize(image, source_language="ko").results
    assert texts(results) == {"KA", "한국어"}


def test_filter_helper_is_a_no_op_without_a_page_language_or_rows():
    assert ocr_module._filter_foreign_reader_rows([], "ja") == []
    rows = [("KA", 0.5, box(0, 0, 5, 5), None, "ko")]
    assert ocr_module._filter_foreign_reader_rows(rows, None) == rows


def test_the_threshold_is_the_documented_constant():
    from backend.config import AUTO_FOREIGN_READER_MIN_CONFIDENCE

    assert AUTO_FOREIGN_READER_MIN_CONFIDENCE == 0.9
