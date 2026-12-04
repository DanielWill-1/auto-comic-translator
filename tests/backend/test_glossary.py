"""The reader's glossary (Phase 4.6): parsing, protecting terms, falling back. No model."""

from __future__ import annotations

import json

import pytest

from backend.glossary import (
    MAX_ENTRIES,
    PLACEHOLDERS,
    GlossaryError,
    active_glossary,
    find_terms,
    only_a_term,
    parse_glossary,
    protect,
    restore,
    use_glossary,
)
from backend.translate import TranslationEngine, TranslationResult

# Hangul, written as code points to keep this file ASCII.
SEOYEON = chr(0xC11C) + chr(0xC5F0)
MINJUN = chr(0xBBFC) + chr(0xC900)
KIM_MINJUN = chr(0xAE40) + MINJUN
HERE = chr(0xC5EC) + chr(0xAE30)


def glossary(*pairs):
    return parse_glossary(json.dumps([{"source": s, "target": t} for s, t in pairs]))


GLOSSARY = glossary((SEOYEON, "Seoyeon"), (MINJUN, "Minjun"), (KIM_MINJUN, "Kim Minjun"))


@pytest.mark.parametrize("raw", [None, "", "   ", "[]"])
def test_no_glossary(raw):
    assert parse_glossary(raw) == ()


def test_entries_are_tidied_longest_first_and_the_last_duplicate_wins():
    found = glossary(("ab", "one"), ("  abc ", " two  words "), ("ab", "three"))
    assert found == (("abc", "two words"), ("ab", "three"))


@pytest.mark.parametrize(
    "raw",
    [
        "not json",
        '{"source": "a"}',
        '["a"]',
        '[{"source": "a"}]',
        '[{"source": "", "target": "b"}]',
        '[{"source": "a", "target": 3}]',
        json.dumps([{"source": "a" * 41, "target": "b"}]),
        json.dumps([{"source": "a", "target": "b" * 61}]),
        json.dumps([{"source": "a\u0007", "target": "b"}]),
        json.dumps([{"source": str(i), "target": "b"} for i in range(MAX_ENTRIES + 1)]),
        "[" * 20000,
    ],
)
def test_unusable_glossaries_are_refused(raw):
    with pytest.raises(GlossaryError):
        parse_glossary(raw)


def test_the_longer_name_wins_and_spaces_from_line_wrapping_are_allowed():
    text = KIM_MINJUN[0] + " " + KIM_MINJUN[1:] + " " + HERE
    assert [target for _, _, target in find_terms(text, GLOSSARY)] == ["Kim Minjun"]


def test_terms_become_placeholders_and_come_back():
    prepared, replacements = protect(f"{SEOYEON} {HERE} {MINJUN} {SEOYEON}", GLOSSARY)
    assert SEOYEON not in prepared and MINJUN not in prepared
    assert replacements == [("ZX", "Seoyeon"), ("QV", "Minjun")]
    assert restore("zx, here! Qv and ZX.", replacements) == "Seoyeon, here! Minjun and Seoyeon."
    assert restore("ZX, here!", replacements) is None


def test_a_placeholder_already_in_the_text_is_not_used():
    prepared, replacements = protect(f"ZX {SEOYEON}", GLOSSARY)
    assert replacements == [("QV", "Seoyeon")] and prepared.startswith("ZX")


def test_terms_beyond_the_placeholders_stay_as_written():
    terms = glossary(*((chr(0x4E00 + i), f"term{i}") for i in range(len(PLACEHOLDERS) + 2)))
    text = "".join(source for source, _ in sorted(terms))
    prepared, replacements = protect(text, terms)
    assert len(replacements) == len(PLACEHOLDERS)
    assert chr(0x4E00 + len(PLACEHOLDERS) + 1) in prepared


def test_text_without_terms_is_untouched():
    assert protect(HERE, GLOSSARY) == (HERE, [])


def test_a_region_that_is_only_a_name_needs_no_model():
    assert only_a_term(SEOYEON + "!", GLOSSARY) == "Seoyeon!"
    assert only_a_term(SEOYEON + chr(0xFF1F), GLOSSARY) == "Seoyeon?"
    assert only_a_term(SEOYEON + " " + HERE, GLOSSARY) is None
    assert only_a_term(HERE, GLOSSARY) is None


class Provider:
    """Echoes what it is sent; drops placeholders from lines containing ``lose``."""

    def __init__(self):
        self.calls = []

    def translate(self, texts, source_lang, target_lang):
        self.calls.append(list(texts))
        out = []
        for text in texts:
            english = f"EN[{text}]"
            if "lose" in text and "ZX" in text:
                english = "EN[lost]"
            status = "fallback" if "broken" in text else "ok"
            out.append(TranslationResult(text, english, source_lang, target_lang, 0.85, 1.0, status))
        return out


def run(texts, terms):
    provider = Provider()
    results, _, _ = TranslationEngine(provider).translate_mixed_with_timings(
        [(text, "ko") for text in texts], "en", terms
    )
    return provider, results


def test_the_engine_protects_terms_and_keeps_order_and_originals():
    texts = [f"{SEOYEON} hi", "plain", SEOYEON + "!"]
    provider, results = run(texts, GLOSSARY)
    assert provider.calls == [["ZX  hi", "plain"]]
    assert [r.original_text for r in results] == texts
    assert [r.translated_text for r in results] == ["EN[Seoyeon  hi]", "EN[plain]", "Seoyeon!"]


def test_a_lost_placeholder_or_a_fallback_is_translated_again_without_the_glossary():
    texts = [f"{SEOYEON} lose", f"{SEOYEON} broken"]
    provider, results = run(texts, GLOSSARY)
    assert provider.calls[1] == texts
    assert [r.translated_text for r in results] == [f"EN[{t}]" for t in texts]
    assert [r.status for r in results] == ["ok", "fallback"]


def test_a_failure_in_the_glossary_never_costs_the_translation(monkeypatch):
    def explode(*args):
        raise RuntimeError("boom")

    monkeypatch.setattr("backend.translate.protect", explode)
    _, results = run([f"{SEOYEON} hi"], GLOSSARY)
    assert results[0].translated_text == f"EN[{SEOYEON} hi]"


def test_without_a_glossary_the_provider_sees_the_text_as_before():
    provider, _ = run([f"{SEOYEON} hi"], ())
    assert provider.calls == [[f"{SEOYEON} hi"]]


def test_the_active_glossary_lasts_only_for_the_request():
    with use_glossary(GLOSSARY):
        assert active_glossary() == GLOSSARY
    assert active_glossary() == ()


def test_only_a_non_empty_glossary_changes_the_cache_key():
    from backend.cache import processing_config_fingerprint

    plain = processing_config_fingerprint()
    assert processing_config_fingerprint(glossary=()) == plain
    ours = processing_config_fingerprint(glossary=GLOSSARY)
    assert ours != plain
    assert processing_config_fingerprint(glossary=glossary((SEOYEON, "Other"))) != ours


# --- through the API (fake pipeline) -----------------------------------------------------------


class GlossaryRecorder:
    def __init__(self):
        self.seen = []

    def run(self, image, source_language, target_language):
        from tests.backend.test_cache import api_result

        self.seen.append(active_glossary())
        return api_result(source_language=source_language)


@pytest.fixture
def recorder(monkeypatch, tmp_path):
    import backend.main as main_module
    from backend.cache import TranslationCache

    found = GlossaryRecorder()
    monkeypatch.setattr(main_module, "get_full_pipeline", lambda: found)
    monkeypatch.setattr(main_module, "_translation_cache", TranslationCache(tmp_path / "c.sqlite3"))
    return found


def send(**data):
    from tests.backend.test_ocr_profile_request import png, post

    return post("/translate", png(), **data)


def field(*pairs):
    return json.dumps([{"source": s, "target": t} for s, t in pairs])


def test_the_request_glossary_reaches_the_pipeline_and_has_its_own_cache_entry(recorder):
    assert send().status_code == 200
    assert send(glossary=field((SEOYEON, "Seoyeon"))).json()["cache"]["hit"] is False
    assert send(glossary=field((SEOYEON, "Seoyeon"))).json()["cache"]["hit"] is True
    assert send(glossary="").json()["cache"]["hit"] is True
    assert recorder.seen == [(), ((SEOYEON, "Seoyeon"),)]
    assert active_glossary() == ()


def test_a_bad_glossary_is_a_clear_error_that_does_not_echo_it(recorder):
    response = send(glossary='[{"source": "private-name"}]')
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_GLOSSARY"
    assert "private-name" not in response.text
    assert recorder.seen == []
