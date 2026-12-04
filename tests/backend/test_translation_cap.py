"""Output cap, length batching, and degenerate-output detection in the Marian provider.

A fake tokenizer and model stand in for the real ones, so the tests are fast and exact.
"""

from __future__ import annotations

import pytest

import backend.translate as translate_module
from backend.config import TranslationConfig
from backend.translate import MarianMTProvider, looks_degenerate


class FakeTokenizer:
    """One token per character; remembers each batch."""

    def __call__(self, text, return_tensors=None, padding=False, truncation=False):
        if isinstance(text, str):
            return {"input_ids": list(range(len(text)))}
        return {"input_ids": [list(range(len(t))) for t in text], "texts": list(text)}

    def batch_decode(self, translated, skip_special_tokens=True):
        return list(translated)


class FakeModel:
    def __init__(self, outputs=None):
        self.outputs = outputs or {}
        self.calls: list[dict] = []

    def generate(self, **kwargs):
        self.calls.append(kwargs)
        return [self.outputs.get(text, f"EN:{text}") for text in kwargs["texts"]]


def provider_with(model: FakeModel, **config) -> MarianMTProvider:
    provider = MarianMTProvider(TranslationConfig(**config))
    provider._tokenizers["ja-en"] = FakeTokenizer()
    provider._models["ja-en"] = model
    return provider


def run(provider, texts):
    results, _ = provider.translate_with_timings(texts, "ja", "en")
    return results


# --- the output cap ---------------------------------------------------------------------------


def test_every_generate_call_gets_a_cap_from_the_batch_longest_input():
    model = FakeModel()
    run(provider_with(model), ["あ" * 10, "い" * 4])
    (call,) = model.calls
    assert call["max_new_tokens"] == int(3.0 * 10) + 16


def test_the_cap_never_exceeds_max_length():
    model = FakeModel()
    run(provider_with(model, max_length=40), ["あ" * 100])
    assert model.calls[0]["max_new_tokens"] == 40


def test_the_cap_follows_the_configured_factor_and_allowance():
    model = FakeModel()
    run(provider_with(model, max_new_tokens_factor=2.0, max_new_tokens_allowance=5), ["あ" * 10])
    assert model.calls[0]["max_new_tokens"] == 25


def test_a_one_character_input_still_gets_room_to_translate():
    model = FakeModel()
    run(provider_with(model), ["B"])
    assert model.calls[0]["max_new_tokens"] >= 16


# --- batching by length --------------------------------------------------------------------------


def test_short_and_long_texts_are_not_batched_together():
    """A fragment of noise must not set the limit for, or be held by, real sentences."""
    model = FakeModel()
    shorts = ["あ", "い", "う", "え"]
    longs = ["か" * 60, "き" * 55, "く" * 58, "け" * 62]
    run(provider_with(model, batch_size=4), longs[:2] + shorts + longs[2:])
    caps = sorted(call["max_new_tokens"] for call in model.calls)
    assert len(model.calls) == 2
    assert caps[0] == int(3.0 * 1) + 16, "the short batch gets a short cap"
    assert caps[1] == int(3.0 * 62) + 16


def test_results_come_back_in_the_original_order():
    texts = ["あ" * 9, "い", "う" * 5, "え" * 3, "お" * 7]
    results = run(provider_with(FakeModel(), batch_size=2), texts)
    assert [r.original_text for r in results] == texts
    assert [r.translated_text for r in results] == [f"EN:{t}" for t in texts]


def test_the_batch_size_is_respected():
    model = FakeModel()
    run(provider_with(model, batch_size=3), [chr(0x3042 + i) * (i + 1) for i in range(8)])
    assert [len(call["texts"]) for call in model.calls] == [3, 3, 2]


def test_no_texts_means_no_generation():
    model = FakeModel()
    assert run(provider_with(model), []) == []
    assert model.calls == []


def test_equal_length_texts_keep_their_relative_order():
    texts = ["あ", "い", "う", "え"]
    results = run(provider_with(FakeModel(), batch_size=2), texts)
    assert [r.original_text for r in results] == texts


def test_a_failing_model_still_falls_back_to_the_original_text():
    class Broken(FakeModel):
        def generate(self, **kwargs):
            raise RuntimeError("boom")

    results = run(provider_with(Broken()), ["こんにちは", "さようなら"])
    assert [r.status for r in results] == ["fallback", "fallback"]
    assert [r.translated_text for r in results] == ["こんにちは", "さようなら"]


# --- degenerate output ------------------------------------------------------------------------------

BABBLE = "No, no, no, no, no, no, no, no, no, no, no, no, no, no, no, no."


def test_babbling_is_reported_as_a_fallback_with_the_original_text():
    model = FakeModel({"No かよ… 天": BABBLE})
    (result,) = run(provider_with(model), ["No かよ… 天"])
    assert result.status == "fallback"
    assert result.translated_text == "No かよ… 天"
    assert result.confidence == 0.0


def test_a_real_translation_beside_babble_is_untouched():
    model = FakeModel({"No かよ… 天": BABBLE, "お湯をわかします": "I'm boiling water."})
    babble, real = run(provider_with(model), ["No かよ… 天", "お湯をわかします"])
    assert babble.status == "fallback"
    assert real.status == "ok"
    assert real.translated_text == "I'm boiling water."
    assert real.confidence == 0.85


@pytest.mark.parametrize(
    ("source", "output"),
    [
        ("No かよ… 天", BABBLE),
        ("シリ！ へイ 8", "All right, all right, all right, all right, all right, all right, all right, all right."),
        ("ヘイシリ なんで", "Hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey, hey."),
        ("そう！ よさ", "That's right, that's right, that's right, that's right, that's right, that's right, that's right."),
    ],
)
def test_the_real_babble_seen_in_the_samples_is_caught(source, output):
    assert looks_degenerate(source, output) is True


@pytest.mark.parametrize(
    ("source", "output"),
    [
        ("お湯をわかします", "I'm just boiling water for the noodles right now."),
        ("はははははは", "Ha ha ha ha ha ha"),
        ("はははははははは", "Ha ha ha ha ha ha ha ha ha ha"),
        ("待って待って待って", "Wait, wait, wait!"),
        ("見えるちん 中真", "There's no way you can see it, there's no need for that."),
        ("", ""),
        ("あ", "A"),
        ("ありがとう", "Thank you very much, thank you so much, and thanks again."),
    ],
)
def test_real_text_is_never_flagged(source, output):
    assert looks_degenerate(source, output) is False


def test_short_repetition_is_not_babble():
    """Fewer than 8 words can be a stutter or a laugh, however repetitive."""
    assert looks_degenerate("あ", "no no no no no no no") is False


def test_a_long_output_that_is_not_repetitive_is_not_babble():
    out = " ".join(["the quick brown fox jumps over the lazy dog"] * 1)
    assert looks_degenerate("あ", out) is False


def test_repetition_needs_to_dominate_the_output():
    out = "Right, right, right, right, and then everybody walked home together after the long day."
    assert looks_degenerate("あ", out) is False


def test_four_beams_are_used_and_the_setting_changes_it():
    model = FakeModel()
    run(provider_with(model), ["a"])
    assert model.calls[-1]["num_beams"] == 4
    run(provider_with(model, num_beams=6), ["a"])
    assert model.calls[-1]["num_beams"] == 6


def test_the_beam_setting_is_part_of_the_cache_fingerprint():
    from dataclasses import asdict

    from backend.config import CACHE_PIPELINE_VERSION

    assert asdict(TranslationConfig())["num_beams"] == 4
    assert asdict(TranslationConfig(num_beams=6)) != asdict(TranslationConfig())
    assert CACHE_PIPELINE_VERSION >= 8


def test_old_cached_results_are_not_reused():
    """The cache fingerprint hashes a default TranslationConfig, so a change to the cap or
    to batching is protected by the pipeline version, which must have been bumped."""
    from backend.config import CACHE_PIPELINE_VERSION

    assert CACHE_PIPELINE_VERSION >= 5
