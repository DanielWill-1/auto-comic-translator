from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Protocol

from backend.config import LANGUAGE_TO_MARIAN_CODE, LOCAL_MODELS, TranslationConfig
from backend.glossary import Glossary, only_a_term, protect, restore

logger = logging.getLogger(__name__)

try:
    import torch  # noqa: F401 — must import before paddle to avoid DLL conflict
    import transformers  # noqa: F401
except ImportError:
    pass


@dataclass
class TranslationResult:
    original_text: str
    translated_text: str
    source_language: str
    target_language: str
    confidence: float
    processing_time_ms: float
    status: str = "ok"  # "ok" = real translation; "fallback" = no usable translation
    # Why a fallback happened, when it is a property of the input and will repeat:
    # "babble" = the model's output was rejected as noise. None for a missing or failed
    # model, which may well succeed next time. Internal: not part of the API.
    fallback_reason: str | None = None


class TranslationProvider(Protocol):
    def translate(
        self, texts: list[str], source_lang: str, target_lang: str
    ) -> list[TranslationResult]: ...


def looks_degenerate(source: str, output: str) -> bool:
    """Whether ``output`` is the model babbling on noise, not a translation of ``source``.

    Fed a fragment of noise ("No かよ… 天"), the model repeats one phrase until it hits its
    length limit ("No, no, no, no, ..."). The test is deliberately narrow so a real laugh
    or stutter is never caught: the output has at least 8 words, is more than 4 times as
    long as the source, and a phrase of 1-4 words repeated back to back at least 4 times
    makes up at least 60% of it.
    """
    words = [w for w in re.findall(r"[\w']+", output.lower()) if w]
    if len(words) < 8 or len(output) <= 4 * max(1, len(source.strip())):
        return False
    for unit in range(1, 5):
        covered = 0
        index = 0
        while index + unit <= len(words):
            repeats = 1
            while (
                index + (repeats + 1) * unit <= len(words)
                and words[index + repeats * unit : index + (repeats + 1) * unit]
                == words[index : index + unit]
            ):
                repeats += 1
            if repeats >= 4:
                covered = max(covered, repeats * unit)
                index += repeats * unit
            else:
                index += 1
        if covered >= 0.6 * len(words):
            return True
    return False


class MarianMTProvider:
    def __init__(self, config: TranslationConfig | None = None) -> None:
        self.config = config or TranslationConfig()
        self._models: dict[str, Any] = {}
        self._tokenizers: dict[str, Any] = {}

    def _model_key(self, source_lang: str, target_lang: str) -> str:
        src_code = LANGUAGE_TO_MARIAN_CODE.get(source_lang, source_lang)
        return f"{src_code}-{target_lang}"

    def _load_model(self, model_key: str) -> None:
        local_path = LOCAL_MODELS.get(model_key)
        if not local_path or not Path(local_path).is_dir():
            raise FileNotFoundError(
                f"Local translation model '{model_key}' is unavailable. "
                "Run setup.bat, or python -m backend.install.download_models."
            )

        from transformers import MarianMTModel, MarianTokenizer

        self._tokenizers[model_key] = MarianTokenizer.from_pretrained(
            local_path, local_files_only=True
        )
        self._models[model_key] = MarianMTModel.from_pretrained(
            local_path, local_files_only=True
        )

    def translate(
        self,
        texts: list[str],
        source_lang: str,
        target_lang: str,
    ) -> list[TranslationResult]:
        translated, _ = self.translate_with_timings(
            texts, source_lang, target_lang
        )
        return translated

    def translate_with_timings(
        self,
        texts: list[str],
        source_lang: str,
        target_lang: str,
    ) -> tuple[list[TranslationResult], float]:
        start = time.perf_counter()
        model_load_time_ms = 0.0

        try:
            from transformers import MarianMTModel, MarianTokenizer
        except ImportError:
            return (
                self._fallback_translate(texts, source_lang, target_lang, start),
                model_load_time_ms,
            )

        model_key = self._model_key(source_lang, target_lang)

        if model_key not in self._tokenizers:
            load_start = time.perf_counter()
            try:
                self._load_model(model_key)
            except Exception:
                model_load_time_ms = (time.perf_counter() - load_start) * 1000
                return (
                    self._fallback_translate(
                        texts, source_lang, target_lang, start
                    ),
                    model_load_time_ms,
                )
            model_load_time_ms = (time.perf_counter() - load_start) * 1000

        tokenizer = self._tokenizers[model_key]
        model = self._models[model_key]

        results: list[TranslationResult] = []
        try:
            # Texts of similar length are batched together, so one fragment of noise
            # cannot hold a batch of real sentences until the generation limit; each
            # batch's output is capped from its own longest input.
            lengths = [
                len(tokenizer(text, truncation=True)["input_ids"]) for text in texts
            ]
            order = sorted(range(len(texts)), key=lambda index: lengths[index])
            decoded_by_index: dict[int, str] = {}
            for i in range(0, len(order), self.config.batch_size):
                indices = order[i : i + self.config.batch_size]
                batch = [texts[index] for index in indices]
                inputs = tokenizer(
                    batch, return_tensors="pt", padding=True, truncation=True
                )
                limit = min(
                    self.config.max_length,
                    int(
                        self.config.max_new_tokens_factor
                        * max(lengths[index] for index in indices)
                    )
                    + self.config.max_new_tokens_allowance,
                )
                translated = model.generate(
                    **inputs, max_new_tokens=limit, num_beams=self.config.num_beams
                )
                decoded = tokenizer.batch_decode(
                    translated, skip_special_tokens=True
                )
                if len(decoded) != len(batch):
                    raise RuntimeError("Translation model returned an invalid batch")
                decoded_by_index.update(zip(indices, decoded))
            for index, orig in enumerate(texts):
                elapsed = (time.perf_counter() - start) * 1000
                output = decoded_by_index[index]
                babbling = looks_degenerate(orig, output)
                results.append(TranslationResult(
                    original_text=orig,
                    # A babbling "translation" is worse than none: report the usual
                    # fallback (the original text, not drawn over the image).
                    translated_text=orig if babbling else output,
                    source_language=source_lang,
                    target_language=target_lang,
                    confidence=0.0 if babbling else 0.85,
                    processing_time_ms=round(elapsed, 2),
                    status="fallback" if babbling else "ok",
                    fallback_reason="babble" if babbling else None,
                ))
        except Exception:
            return (
                self._fallback_translate(texts, source_lang, target_lang, start),
                model_load_time_ms,
            )
        return results, model_load_time_ms

    def _fallback_translate(
        self,
        texts: list[str],
        source_lang: str,
        target_lang: str,
        start: float,
    ) -> list[TranslationResult]:
        elapsed = (time.perf_counter() - start) * 1000
        return [
            TranslationResult(
                original_text=t,
                translated_text=t,
                source_language=source_lang,
                target_language=target_lang,
                confidence=0.0,
                processing_time_ms=round(elapsed, 2),
                status="fallback",
            )
            for t in texts
        ]


class TranslationEngine:
    def __init__(self, provider: TranslationProvider | None = None) -> None:
        self._provider = provider or MarianMTProvider()

    def translate(
        self,
        texts: list[str],
        source_lang: str = "ko",
        target_lang: str = "en",
    ) -> list[TranslationResult]:
        return self._provider.translate(texts, source_lang, target_lang)

    def translate_single(
        self,
        text: str,
        source_lang: str = "ko",
        target_lang: str = "en",
    ) -> TranslationResult:
        results = self.translate([text], source_lang, target_lang)
        return results[0]

    def translate_mixed(
        self,
        items: list[tuple[str, str | None]],
        target_lang: str = "en",
    ) -> list[TranslationResult]:
        translated, _, _ = self.translate_mixed_with_timings(items, target_lang)
        return translated

    def _translate_group(
        self, texts: list[str], source_lang: str, target_lang: str
    ) -> tuple[list[TranslationResult], float]:
        timed_translate = getattr(self._provider, "translate_with_timings", None)
        if callable(timed_translate):
            return timed_translate(texts, source_lang, target_lang)
        return self._provider.translate(texts, source_lang, target_lang), 0.0

    def _translate_with_glossary(
        self, texts: list[str], source_lang: str, target_lang: str, glossary: Glossary
    ) -> tuple[list[TranslationResult], float]:
        """Translate with the reader's terms protected.

        A region that is only a term needs no model. A region whose placeholder the model
        lost is translated again without the glossary, so a glossary never costs a
        translation."""
        results: dict[int, TranslationResult] = {}
        sent: list[tuple[int, str, list[tuple[str, str]]]] = []
        for index, text in enumerate(texts):
            term = only_a_term(text, glossary)
            if term is None:
                sent.append((index, *protect(text, glossary)))
            else:
                results[index] = TranslationResult(
                    text, term, source_lang, target_lang, 1.0, 0.0
                )
        load_ms = 0.0
        again: list[int] = []
        if sent:
            translated, load_ms = self._translate_group(
                [prepared for _, prepared, _ in sent], source_lang, target_lang
            )
            for (index, _, replacements), result in zip(sent, translated):
                if not replacements:
                    results[index] = result
                    continue
                restored = restore(result.translated_text, replacements) if result.status == "ok" else None
                if restored is None:
                    again.append(index)
                else:
                    results[index] = replace(
                        result, original_text=texts[index], translated_text=restored
                    )
        if again:
            translated, more_ms = self._translate_group(
                [texts[index] for index in again], source_lang, target_lang
            )
            load_ms += more_ms
            results.update(zip(again, translated))
        return [results[index] for index in range(len(texts))], load_ms

    def translate_mixed_with_timings(
        self,
        items: list[tuple[str, str | None]],
        target_lang: str = "en",
        glossary: Glossary = (),
    ) -> tuple[list[TranslationResult], float, float]:
        """Translate regions that may have different source languages.

        ``items`` is a list of ``(text, source_lang)`` pairs in original
        region order. Texts are grouped by their resolved source language so
        each language is translated as a single efficient batch (never one
        model instance per region), then results are returned in the original
        order. Regions with no usable language are echoed with an explicit
        fallback status rather than sent to a nonexistent ``auto-en`` model.
        """
        translation_start = time.perf_counter()
        model_load_time_ms = 0.0
        if not items:
            return [], (time.perf_counter() - translation_start) * 1000, 0.0

        groups: dict[str, list[tuple[int, str]]] = {}
        for idx, (text, lang) in enumerate(items):
            key = (lang or "auto").strip() or "auto"
            groups.setdefault(key, []).append((idx, text))

        # Translate each language group as a batch.
        by_index: dict[int, TranslationResult] = {}
        for lang, group in groups.items():
            ordered = sorted(group, key=lambda pair: pair[0])
            texts = [t for _, t in ordered]
            if lang == "auto":
                # Auto is an OCR request mode, not a Marian model code. If a
                # region has no detected language, preserve its text and make
                # the unavailable translation explicit instead of attempting
                # to load a nonexistent auto-en model.
                for idx, text in ordered:
                    by_index[idx] = TranslationResult(
                        original_text=text,
                        translated_text=text,
                        source_language="unknown",
                        target_language=target_lang,
                        confidence=0.0,
                        processing_time_ms=0.0,
                        status="fallback",
                    )
                continue
            if glossary:
                try:
                    translated, load_ms = self._translate_with_glossary(
                        texts, lang, target_lang, glossary
                    )
                except Exception:
                    logger.warning("The glossary could not be applied", exc_info=True)
                    translated, load_ms = self._translate_group(texts, lang, target_lang)
            else:
                translated, load_ms = self._translate_group(texts, lang, target_lang)
            model_load_time_ms += load_ms
            for (idx, _), result in zip(ordered, translated):
                by_index[idx] = result

        return (
            [by_index[i] for i in range(len(items))],
            (time.perf_counter() - translation_start) * 1000,
            model_load_time_ms,
        )
