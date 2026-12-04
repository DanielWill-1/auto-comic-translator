"""The sample evaluation script's own logic (no model is loaded)."""

from __future__ import annotations

from backend.devtools.eval_samples import differences, find_pages, language_for, page_record, summarize


def payload(*regions):
    return {
        "ocr_time_ms": 10.4,
        "translation_time_ms": 5.6,
        "layout": {"reading_direction": "rtl", "panels": [{}, {}]},
        "regions": [
            {
                "original_text": text,
                "translated_text": translation,
                "translation_status": "ok",
                "panel": 0,
                "bubble": None,
                "bbox": {"x1": 0, "y1": 0, "x2": 1, "y2": 1},
            }
            for text, translation in regions
        ],
    }


def record(*regions, name="a.png"):
    return page_record(name, "ja", payload(*regions), 1.234)


def test_a_record_keeps_what_is_compared():
    page = record(("原", "Original"))
    assert (page["direction"], page["panels"], page["seconds"]) == ("rtl", 2, 1.23)
    assert page["regions"][0]["bubble"] is False


def test_a_payload_without_layout_is_fine():
    page = page_record("a.png", "ko", {"regions": []}, 0.0)
    assert page["panels"] == 0 and page["direction"] is None and page["regions"] == []


def test_identical_runs_report_no_differences_whatever_the_timing():
    slow = dict(record(("a", "A")), seconds=99.0, ocr_ms=9999)
    assert differences([record(("a", "A"))], [slow]) == []


def test_changed_order_text_translation_and_pages_are_reported():
    before = [record(("a", "A"), ("b", "B")), record(name="gone.png")]
    after = [record(("b", "B!"), ("a", "A")), record(name="new.png")]
    report = "\n".join(differences(before, after))
    assert "gone.png: missing" in report and "new.png: new page" in report
    assert "text or order changed" in report
    assert "translation 'B' -> 'B!'" in report


def test_regions_with_the_same_text_are_paired_in_order():
    page = record(("VN", "VN"), ("VN", "VN"))
    page["regions"][0]["bubble"] = True
    assert differences([page], [page]) == []


def test_summary_counts_regions_and_fallbacks():
    page = record(("a", "A"), ("b", "B"))
    page["regions"][1]["status"] = "fallback"
    summary = summarize([page])
    assert (summary["pages"], summary["regions"], summary["fallbacks"]) == (1, 2, 1)


def test_pages_are_found_by_extension_and_filtered(tmp_path):
    (tmp_path / "korean").mkdir()
    for name in ("korean/one.png", "korean/two.jpg", "korean/notes.txt"):
        (tmp_path / name).write_bytes(b"x")
    assert [p.name for p in find_pages(tmp_path)] == ["one.png", "two.jpg"]
    assert [p.name for p in find_pages(tmp_path, ["two"])] == ["two.jpg"]


def test_the_folder_name_picks_the_language(tmp_path):
    assert language_for(tmp_path / "japanese" / "p.png") == "ja"
    assert language_for(tmp_path / "korean" / "p.png") == "ko"
    assert language_for(tmp_path / "other" / "p.png") == "auto"
    assert language_for(tmp_path / "korean" / "p.png", "zh") == "zh"
