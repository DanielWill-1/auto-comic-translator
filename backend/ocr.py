from __future__ import annotations

import contextvars
import inspect
import logging
import os
import re
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
import threading
from typing import Any, Callable

import numpy as np
from numpy.typing import NDArray

import backend.config as _config
from backend.config import (
    AUTO_FOREIGN_READER_MIN_CONFIDENCE,
    AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE,
    OCR_CONFIDENCE_THRESHOLD,
)

logging.getLogger("ppocr").setLevel(logging.WARNING)
logger = logging.getLogger("auto-comic-translator.ocr")


class OCRSetupError(RuntimeError):
    """No configured OCR reader can run with only locally installed models."""


@dataclass
class OCRResult:
    text: str
    confidence: float
    bbox: list[list[int]]
    language: str | None
    # Phase 4.2: the available area (speech bubble / text area) around this region, in
    # original image pixels, or None when none was found. Set by the pipeline's grouping.
    bubble: dict[str, int] | None = None
    # Phase 4.7: `#rrggbb` that can be painted over the source text inside `bubble`, or None.
    bubble_fill: str | None = None
    # Phase 4.3: index of the page panel this region sits in (into the response's
    # `layout.panels`), or None when no layout was analysed.
    panel: int | None = None


@dataclass
class OCRResponse:
    results: list[OCRResult]
    source_language: str
    num_text_regions: int
    average_confidence: float
    processing_time_ms: float
    ocr_engine_time_ms: float = 0.0
    model_load_time_ms: float = 0.0
    # Phase 4.3: the page layout the regions were ordered by:
    # {"reading_direction": "rtl" | "ltr", "panels": [{x1, y1, x2, y2}, ...]}; None when
    # layout analysis is off or the regions were not grouped.
    layout: dict | None = None


_PADDLE_LANG_MAP: dict[str, str] = {
    "ko": "korean",
    "ja": "japan",
    "zh": "ch",
    "zh-Hans": "ch",
    "zh-Hant": "chinese_cht",
    "auto": "ch",
}
_PADDLE_READER_INIT_LOCK = threading.Lock()
_PADDLEX_MODEL_FILES = ("inference.yml", "inference.pdiparams")
_PADDLEX_MODEL_PROGRAM_FILES = ("inference.json", "inference.pdmodel")
# (detection model, recognition model) per PaddleOCR language, per OCR profile.
# "accurate" is the default and the original model set.
_PADDLEOCR3_MODEL_NAMES: dict[str, tuple[str, str]] = {
    "korean": ("PP-OCRv5_server_det", "korean_PP-OCRv5_mobile_rec"),
    "japan": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
    "ch": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
    "chinese_cht": ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"),
}
# Measured on the bundled samples (docs/development/PERFORMANCE.md): about 3.7x faster for
# ja/zh and 4.8x for ko, with some dropped or altered characters. PP-OCRv6 tiny
# was rejected: it reads Japanese as garbage.
_PADDLEOCR3_FAST_MODEL_NAMES: dict[str, tuple[str, str]] = {
    "korean": ("PP-OCRv5_mobile_det", "korean_PP-OCRv5_mobile_rec"),
    "japan": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
    "ch": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
    "chinese_cht": ("PP-OCRv6_small_det", "PP-OCRv6_small_rec"),
}
_PADDLEOCR3_MODEL_NAMES_BY_PROFILE: dict[str, dict[str, tuple[str, str]]] = {
    "accurate": _PADDLEOCR3_MODEL_NAMES,
    "fast": _PADDLEOCR3_FAST_MODEL_NAMES,
}


# A request may ask for a profile other than the server's default (the popup's
# "Fast mode"). The choice travels in a context variable so it reaches the worker
# thread (`asyncio.to_thread` copies the context) without a new parameter on every
# layer, and it can never leak into another request: each request has its own task.
_profile_override: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "act_ocr_profile", default=None
)


def active_ocr_profile() -> str:
    """The profile in effect for the current request (or the server default)."""
    return _profile_override.get() or _config.OCR_PROFILE


@contextmanager
def use_ocr_profile(profile: str | None):
    """Run the enclosed code (and threads it starts) under ``profile``."""
    if profile is not None and profile not in _PADDLEOCR3_MODEL_NAMES_BY_PROFILE:
        raise ValueError(f"Unknown OCR profile: {profile!r}")
    token = _profile_override.set(profile)
    try:
        yield
    finally:
        _profile_override.reset(token)


def paddleocr3_model_names(
    language: str, profile: str | None = None
) -> tuple[str, str]:
    """(detection, recognition) model names for a PaddleOCR language and profile."""
    return _PADDLEOCR3_MODEL_NAMES_BY_PROFILE[profile or active_ocr_profile()][
        language
    ]


def _paddlex_model_directories(
    language: str,
    cache_root: Path | None = None,
    profile: str | None = None,
) -> tuple[tuple[str, Path], ...]:
    """Resolve PaddleOCR 3.x model names to PaddleX's local cache only."""
    try:
        model_names = paddleocr3_model_names(language, profile)
    except KeyError as exc:
        raise RuntimeError(
            f"No local PaddleOCR 3 model mapping is configured for {language!r}."
        ) from exc

    if cache_root is None:
        cache_root = Path(
            os.environ.get("PADDLE_PDX_CACHE_HOME", Path.home() / ".paddlex")
        ).expanduser()
    model_root = cache_root / "official_models"
    return tuple((name, model_root / name) for name in model_names)


def _require_local_paddlex_model(model_name: str, model_directory: Path) -> None:
    missing_files = [
        name
        for name in _PADDLEX_MODEL_FILES
        if not (model_directory / name).is_file()
    ]
    if not any(
        (model_directory / name).is_file()
        for name in _PADDLEX_MODEL_PROGRAM_FILES
    ):
        missing_files.append("inference.json or inference.pdmodel")
    if missing_files:
        raise FileNotFoundError(
            f"Required local PaddleX OCR model {model_name!r} is missing or "
            f"incomplete at {model_directory}; missing: "
            f"{', '.join(missing_files)}. Model downloads are disabled."
        )


MINIMUM_PADDLEOCR_MAJOR_VERSION = 3


def _paddleocr_major_version(paddleocr_module: Any) -> int:
    """Installed PaddleOCR major version; 0 when it cannot be determined."""
    version = getattr(paddleocr_module, "__version__", "")
    try:
        return int(version.split(".", maxsplit=1)[0])
    except (TypeError, ValueError):
        return 0


def _paddleocr_runtime_supported(paddleocr_module: Any) -> bool:
    return _paddleocr_major_version(paddleocr_module) >= MINIMUM_PADDLEOCR_MAJOR_VERSION


# Script ranges used to label auto-mode regions when the recognizer that
# produced them is shared by several configured languages.
_HANGUL_PATTERN = re.compile(r"[\uac00-\ud7a3\u1100-\u11ff\u3130-\u318f]")
_KANA_PATTERN = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff]")
_HAN_PATTERN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")


def _script_language(text: str) -> str | None:
    """Best-effort language of a recognized line from the script it uses.

    PaddleOCR ships one PP-OCRv6 recognizer for Japanese, Chinese, and
    Traditional Chinese, so the reader key cannot identify the language of a
    region produced by it. The script of the recognized text can: Hangul is
    Korean, kana is Japanese, and Han-only text is Chinese. Han-only text cannot
    distinguish Simplified from Traditional Chinese, so it resolves to ``zh``.
    """
    if _HANGUL_PATTERN.search(text):
        return "ko"
    if _KANA_PATTERN.search(text):
        return "ja"
    if _HAN_PATTERN.search(text):
        return "zh"
    return None


# One auto-mode candidate region before it is labelled:
# (text, confidence, polygon, script_language, reader_key)
_AutoRow = tuple[str, float, list[list[int]], "str | None", str]


def _script_weight(text: str) -> int:
    """Number of visible characters, so a one-glyph misread carries little weight."""
    return max(1, len("".join(text.split())))


def _page_script_language(
    rows: list[_AutoRow],
    min_confidence: float = AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE,
) -> str | None:
    """Dominant script language of a page, judged from its recognized rows.

    Each row votes for the language of its script, weighted by confidence and
    length. Only rows at or above ``min_confidence`` vote, so the low-confidence
    junk a wrong-script reader emits cannot outvote real text; if nothing clears
    the bar, every row votes rather than leaving the page unnamed. Rows without a
    script (digits, Latin, symbols) never vote.
    """

    def tally(floor: float) -> dict[str, float]:
        scores: dict[str, float] = {}
        for text, confidence, _polygon, script_language, _reader in rows:
            if script_language is None or confidence < floor:
                continue
            scores[script_language] = scores.get(script_language, 0.0) + (
                confidence * _script_weight(text)
            )
        return scores

    scores = tally(min_confidence) or tally(0.0)
    if not scores:
        return None
    return max(scores, key=lambda key: (scores[key], key))


def _script_fits_page(script_language: str | None, page_language: str | None) -> bool:
    """Whether a region's script is plausible on a page of ``page_language``.

    Han-only text names no language by itself: it is Chinese on a Chinese page and
    kanji or hanja on a Japanese or Korean page, so it fits all three.
    """
    if script_language is None or page_language is None:
        return True
    if script_language == page_language:
        return True
    return script_language == "zh" and page_language in ("ja", "ko")


def _auto_region_language(
    script_language: str | None, page_language: str | None, reader_key: str
) -> str:
    """Final language label of one auto-mode region."""
    if script_language is None:
        # No script evidence (digits, symbols): the page decides, not the reader
        # that happened to produce the fragment.
        return page_language or reader_key
    if script_language == "zh" and page_language in ("ja", "ko"):
        # Kanji-only words on a Japanese page (hanja on a Korean one) are not Chinese.
        return page_language
    return script_language


def _filter_foreign_script_rows(
    rows: list[_AutoRow],
    page_language: str | None,
    min_confidence: float = AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE,
) -> list[_AutoRow]:
    """Drop weak regions written in a script the page does not use."""
    kept = [
        row
        for row in rows
        if row[1] >= min_confidence or _script_fits_page(row[3], page_language)
    ]
    if len(kept) != len(rows):
        logger.info(
            "auto OCR: dropped %d low-confidence region(s) in a script other "
            "than the page language %s",
            len(rows) - len(kept),
            page_language,
        )
    return kept


def _filter_foreign_reader_rows(
    rows: list[_AutoRow],
    page_language: str | None,
    min_confidence: float = AUTO_FOREIGN_READER_MIN_CONFIDENCE,
) -> list[_AutoRow]:
    """Drop weak letter/digit fragments from a reader that does not own the page.

    Every installed reader runs on every page. The one whose models match the page's
    language ("owner") reads it properly; the others see strokes they cannot read
    and emit short Latin or numeric junk with no script ("KA", "k_- 4"), which the
    script-based filters cannot catch because it has no script.

    Only rows that contain a letter or digit are affected, so punctuation such as an
    ellipsis (possibly a real silent bubble) is kept. Nothing is filtered when no
    reader that ran owns the page language, because then there is no reader to trust.
    """
    if page_language is None or not rows:
        return rows
    page_signature = _reader_model_signature(page_language)
    reader_keys = {row[4] for row in rows}
    owners = {
        key for key in reader_keys if _reader_model_signature(key) == page_signature
    }
    if not owners:
        return rows
    kept = [
        row
        for row in rows
        if row[4] in owners
        or row[3] is not None
        or row[1] >= min_confidence
        or not any(character.isalnum() for character in row[0])
    ]
    if len(kept) != len(rows):
        logger.info(
            "auto OCR: dropped %d weak fragment(s) from readers that do not own "
            "the page language %s",
            len(rows) - len(kept),
            page_language,
        )
    return kept


def _auto_duplicate_rank(
    page_language: str | None,
) -> Callable[["OCRResult"], tuple[int, float]]:
    """Ranking used when two readers report the same region.

    A region whose script matches the page beats one with no script, which beats
    one in a foreign script, and confidence only breaks ties inside a tier.
    Confidence alone let the Korean reader's ``J=`` (0.88) replace the Japanese
    reader's correct ``こね鉢！！`` (0.76) over the same box.
    """

    def rank(result: OCRResult) -> tuple[int, float]:
        script_language = _script_language(result.text)
        if script_language is None:
            tier = 1
        elif _script_fits_page(script_language, page_language):
            tier = 2
        else:
            tier = 0
        return (tier, result.confidence)

    return rank


def _reader_model_signature(lang_key: str) -> tuple[str, ...]:
    """Identity of the local model set a language would run.

    Two languages with the same signature share every model file, so running
    both does identical work twice. Resolution is filesystem-only, matching
    :func:`is_reader_available`: nothing is initialized and nothing is
    downloaded. A language whose layout cannot be resolved keeps its own key as
    the signature, so it is never merged with another language by accident.
    """
    try:
        import paddleocr
    except ImportError:
        return (lang_key,)

    if not _paddleocr_runtime_supported(paddleocr):
        return (lang_key,)
    paddle_lang = _PADDLE_LANG_MAP.get(lang_key, "ch")
    try:
        return paddleocr3_model_names(paddle_lang)
    except KeyError:
        return (paddle_lang,)


def is_reader_available(lang_key: str) -> bool:
    """Report whether a language's local OCR model files are complete.

    Availability is decided from the filesystem only: no reader is constructed
    and no model download can be triggered. Errors that mean "the local layout
    cannot be verified" are reported as unavailable so auto mode can skip the
    reader instead of risking an implicit download. Inference errors are not
    affected because no inference happens here.
    """
    try:
        import paddleocr
    except ImportError:
        return False

    if not _paddleocr_runtime_supported(paddleocr):
        return False

    paddle_lang = _PADDLE_LANG_MAP.get(lang_key, "ch")
    try:
        for model_name, model_directory in _paddlex_model_directories(paddle_lang):
            _require_local_paddlex_model(model_name, model_directory)
        return True
    except FileNotFoundError:
        return False
    except (AttributeError, KeyError, RuntimeError, TypeError, ValueError) as exc:
        logger.info("OCR reader %s cannot be verified locally: %s", lang_key, exc)
        return False


def _invoke_paddle_ocr(reader: Any, image: NDArray[np.uint8]) -> Any:
    """Use the installed reader's OCR API without masking inference errors."""
    ocr_method = reader.ocr
    if "cls" in inspect.signature(ocr_method).parameters:
        return ocr_method(image, cls=True)

    predict_method = getattr(reader, "predict", None)
    if callable(predict_method):
        return predict_method(image)
    return ocr_method(image)


def _is_onednn_error(error: BaseException) -> bool:
    """Whether Paddle's own message names oneDNN as the part that failed."""
    message = str(error).lower()
    return "onednn" in message or "mkldnn" in message


def _is_paddlex_ocr_result(value: Any) -> bool:
    get_value = getattr(value, "get", None)
    return callable(get_value) and get_value("rec_texts") is not None


def _as_list(value: Any) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, np.ndarray):
        return value.tolist()
    return list(value)


def _ocr_result_rows(result: Any) -> list[tuple[Any, Any, Any]]:
    """Normalize PaddleX 3.x result objects and simple legacy-style line lists.

    The legacy ``[[(polygon, (text, score)), ...]]`` shape is still accepted
    because simple readers and test doubles return it; the supported runtime
    itself is PaddleOCR 3.x.
    """
    if result is None:
        return []

    if _is_paddlex_ocr_result(result):
        paddlex_results = [result]
    elif isinstance(result, (list, tuple)):
        if not result:
            return []
        if _is_paddlex_ocr_result(result[0]):
            paddlex_results = result
        else:
            legacy_lines = result[0]
            if legacy_lines is None:
                return []
            return [
                (text, confidence, polygon)
                for polygon, (text, confidence) in legacy_lines
            ]
    else:
        return []

    rows: list[tuple[Any, Any, Any]] = []
    for paddlex_result in paddlex_results:
        texts = _as_list(paddlex_result.get("rec_texts"))
        confidences = _as_list(paddlex_result.get("rec_scores"))
        polygons = paddlex_result.get("dt_polys")
        if polygons is None or len(polygons) == 0:
            polygons = paddlex_result.get("rec_polys")
        rows.extend(
            (text, confidence, polygon)
            for text, confidence, polygon in zip(
                texts, confidences, _as_list(polygons)
            )
        )
    return rows


class OCREngine:
    SUPPORTED_LANGS: list[str] = ["ko", "ja", "zh", "zh-Hant"]

    def __init__(
        self,
        languages: list[str] | None = None,
        confidence_threshold: float = OCR_CONFIDENCE_THRESHOLD,
        use_gpu: bool = False,
    ) -> None:
        self.languages = languages or []
        self.confidence_threshold = confidence_threshold
        self._readers: dict[str, Any] = {}
        self._use_gpu = use_gpu
        self._onednn = _config.OCR_ONEDNN and not use_gpu

    @staticmethod
    def _reader_key(lang_key: str) -> str:
        """Cache key of a reader under the profile in effect.

        The server's default profile keeps the plain language key, so everything
        that inspects ``_readers`` keeps working; another profile gets its own
        readers (``"fast:ja"``) instead of replacing the default ones.
        """
        profile = active_ocr_profile()
        return lang_key if profile == _config.OCR_PROFILE else f"{profile}:{lang_key}"

    def _get_reader(self, lang_key: str) -> Any:
        reader_key = self._reader_key(lang_key)
        if reader_key not in self._readers:
            try:
                import paddleocr
            except ImportError as e:
                raise RuntimeError(
                    "PaddleOCR is required to run OCR. "
                    "Install the production dependencies from requirements.txt."
                ) from e
            if not _paddleocr_runtime_supported(paddleocr):
                raise OCRSetupError(
                    f"PaddleOCR {MINIMUM_PADDLEOCR_MAJOR_VERSION}.x or newer is "
                    f"required; found {getattr(paddleocr, '__version__', 'unknown')}. "
                    "Install the pinned dependencies from requirements.txt."
                )
            PaddleOCR = paddleocr.PaddleOCR
            paddle_lang = _PADDLE_LANG_MAP.get(lang_key, "ch")

            # Every model file is checked locally before the reader is built, so
            # constructing it can never trigger a model download.
            model_specs = _paddlex_model_directories(paddle_lang)
            for model_name, model_directory in model_specs:
                _require_local_paddlex_model(model_name, model_directory)

            detection_spec, recognition_spec = model_specs
            detection_name, detection_directory = detection_spec
            recognition_name, recognition_directory = recognition_spec
            with _PADDLE_READER_INIT_LOCK:
                reader = PaddleOCR(
                    text_detection_model_name=detection_name,
                    text_detection_model_dir=str(detection_directory),
                    text_recognition_model_name=recognition_name,
                    text_recognition_model_dir=str(recognition_directory),
                    use_doc_orientation_classify=False,
                    use_doc_unwarping=False,
                    use_textline_orientation=False,
                    enable_mkldnn=self._onednn,
                    mkldnn_cache_capacity=_config.OCR_ONEDNN_CACHE_CAPACITY,
                    device="gpu:0" if self._use_gpu else "cpu",
                )
            self._readers[reader_key] = reader
        return self._readers[reader_key]

    def _infer(self, lang_key: str, reader: Any, image: NDArray[np.uint8]) -> Any:
        """Run one reader; if oneDNN itself fails, try once more without it.

        Every other error is reported as it is. Only a retry that succeeds turns
        oneDNN off for this engine.
        """
        try:
            return _invoke_paddle_ocr(reader, image)
        except Exception as first_error:
            if not self._onednn or not _is_onednn_error(first_error):
                raise
            saved_readers = self._readers
            self._onednn, self._readers = False, {}
            try:
                result = _invoke_paddle_ocr(self._get_reader(lang_key), image)
            except Exception:
                self._onednn, self._readers = True, saved_readers
                raise first_error
            logger.warning(
                "OCR failed with oneDNN and worked without it; oneDNN is now off, so "
                "OCR will be much slower. Check that PaddlePaddle matches "
                "requirements.txt.",
                exc_info=first_error,
            )
            return result

    @property
    def readers(self) -> dict[str, Any]:
        if not self._readers:
            for lang in self.SUPPORTED_LANGS:
                _ = self._get_reader(lang)
        return self._readers

    def available_languages_by_profile(self) -> dict[str, list[str]]:
        """Languages whose local model files are complete, for every profile.

        Filesystem only: nothing is initialized and nothing is downloaded.
        """
        result: dict[str, list[str]] = {}
        for profile in _PADDLEOCR3_MODEL_NAMES_BY_PROFILE:
            with use_ocr_profile(profile):
                result[profile] = [
                    lang_key
                    for lang_key in self.SUPPORTED_LANGS
                    if is_reader_available(lang_key)
                ]
        return result

    def available_auto_languages(self) -> list[str]:
        """Auto-mode languages whose local OCR model files are installed.

        Availability is checked from the filesystem only, so this never
        initializes a reader and never downloads a model.
        """
        return [
            lang_key
            for lang_key in self.SUPPORTED_LANGS
            if is_reader_available(lang_key)
        ]

    def recognize(
        self,
        image: NDArray[np.uint8],
        source_language: str | None = None,
    ) -> OCRResponse:
        import time

        start = time.perf_counter()

        auto_mode = source_language is None or source_language == "auto"
        lang_keys = self._resolve_langs(source_language)
        raw_results: list[OCRResult] = []
        # Auto-mode language evidence, collected before any label is assigned:
        # the script of each recognized line, and the confidence it carries.
        pending: list[_AutoRow] = []
        ocr_engine_time_ms = 0.0
        model_load_time_ms = 0.0
        readers_run = 0

        for lang_key in lang_keys:
            reader_was_loaded = self._reader_key(lang_key) in self._readers
            load_start = time.perf_counter()
            try:
                reader = self._get_reader(lang_key)
            except FileNotFoundError as exc:
                if not auto_mode:
                    # An explicitly requested language keeps a clear setup error
                    # instead of silently returning empty OCR output, and it is
                    # reported as a controlled 503 rather than a generic 500.
                    raise OCRSetupError(
                        f"No local OCR model files are available for "
                        f"source_language={lang_key!r}: {exc}. Requests do not "
                        f"download models."
                    ) from exc
                logger.info(
                    "auto OCR: reader %s has no local models; skipping", lang_key
                )
                continue
            readers_run += 1
            if not reader_was_loaded:
                model_load_time_ms += (time.perf_counter() - load_start) * 1000
            ocr_start = time.perf_counter()
            result = self._infer(lang_key, reader, image)
            ocr_engine_time_ms += (time.perf_counter() - ocr_start) * 1000
            for text, conf, bbox_points in _ocr_result_rows(result):
                if conf < self.confidence_threshold:
                    continue
                text = text.strip()
                if len(text) < 1:
                    continue
                points = [[int(pt[0]), int(pt[1])] for pt in bbox_points]
                script_language = _script_language(text) if auto_mode else None
                pending.append((text, float(conf), points, script_language, lang_key))

        if auto_mode and readers_run == 0:
            raise OCRSetupError(
                "No local OCR readers are available for auto mode. Install the "
                "local PaddleOCR model assets; requests never download models."
            )

        # In auto mode the reader key is not a detection result: readers are
        # chosen by which local models are installed, and one PP-OCRv6 recognizer
        # serves ja/zh/zh-Hant. The script of the recognized text names the
        # language, and the page's dominant script decides the rest:
        #   * a line with no identifiable script (digits, Latin, symbols --
        #     typically a sound effect or a stray mark) takes the page language;
        #   * kanji-only text on a Japanese or Korean page takes the page language;
        #   * a weak region in a script the page does not use is dropped, because
        #     every installed reader runs on every page and the wrong-script ones
        #     emit such fragments.
        # An explicit selection is never changed.
        page_language = _page_script_language(pending) if auto_mode else None
        if auto_mode:
            pending = _filter_foreign_script_rows(pending, page_language)
            pending = _filter_foreign_reader_rows(pending, page_language)
        for text, conf, points, script_language, lang_key in pending:
            if auto_mode:
                detected_language = _auto_region_language(
                    script_language, page_language, lang_key
                )
            else:
                detected_language = source_language
            raw_results.append(OCRResult(
                text=text,
                confidence=round(conf, 4),
                bbox=points,
                language=detected_language,
            ))

        results = self._deduplicate(
            raw_results,
            rank=_auto_duplicate_rank(page_language) if auto_mode else None,
        )
        elapsed_ms = (time.perf_counter() - start) * 1000

        avg_conf = (
            round(sum(r.confidence for r in results) / len(results), 4)
            if results
            else 0.0
        )

        return OCRResponse(
            results=results,
            source_language=source_language or "auto",
            num_text_regions=len(results),
            average_confidence=avg_conf,
            processing_time_ms=round(elapsed_ms, 2),
            ocr_engine_time_ms=ocr_engine_time_ms,
            model_load_time_ms=model_load_time_ms,
        )

    def _resolve_langs(self, source_language: str | None) -> list[str]:
        if source_language is None or source_language == "auto":
            return self._auto_lang_keys()
        return [source_language]

    def _auto_lang_keys(self) -> list[str]:
        """Auto mode uses every locally installed reader and skips the rest.

        A reader whose local model files are missing is skipped instead of
        failing the request, because implicit downloads are disabled. An
        explicit language selection is not affected by this method.

        Each distinct local model set runs once: ja, zh, and zh-Hant share one
        PP-OCRv6 recognizer, so running all three produces identical text three
        times over. Regions from such a reader are labelled from the script of
        the recognized text instead of from the reader key.
        """
        available = self.available_auto_languages()
        skipped = [
            lang_key
            for lang_key in self.SUPPORTED_LANGS
            if lang_key not in available
        ]
        if skipped:
            logger.info(
                "auto OCR: skipping readers without local models: %s",
                ", ".join(skipped),
            )
        if not available:
            raise OCRSetupError(
                "No local OCR readers are available for auto mode. Install the "
                "local PaddleOCR model assets; requests never download models."
            )

        unique: list[str] = []
        signatures: set[tuple[str, ...]] = set()
        for lang_key in available:
            signature = _reader_model_signature(lang_key)
            if signature in signatures:
                logger.info(
                    "auto OCR: %s shares a local model set with an earlier "
                    "reader; running those models once",
                    lang_key,
                )
                continue
            signatures.add(signature)
            unique.append(lang_key)
        return unique

    @staticmethod
    def _deduplicate(
        results: list[OCRResult],
        rank: Callable[[OCRResult], tuple[int, float]] | None = None,
    ) -> list[OCRResult]:
        """Keep one region per overlapping group (IoU > 0.5).

        ``rank`` orders which overlapping region survives, best first. The
        default is confidence alone; auto mode passes a script-aware ranking.
        """
        if len(results) < 2:
            return results

        if rank is None:
            sorted_results = sorted(results, key=lambda r: -r.confidence)
        else:
            sorted_results = sorted(results, key=rank, reverse=True)
        kept: list[OCRResult] = []

        for r in sorted_results:
            duplicate = False
            for k in kept:
                if OCREngine._iou(r.bbox, k.bbox) > 0.5:
                    duplicate = True
                    break
            if not duplicate:
                kept.append(r)

        return kept

    @staticmethod
    def _iou(bbox_a: list[list[int]], bbox_b: list[list[int]]) -> float:
        x1 = max(min(p[0] for p in bbox_a), min(p[0] for p in bbox_b))
        y1 = max(min(p[1] for p in bbox_a), min(p[1] for p in bbox_b))
        x2 = min(max(p[0] for p in bbox_a), max(p[0] for p in bbox_b))
        y2 = min(max(p[1] for p in bbox_a), max(p[1] for p in bbox_b))
        if x2 <= x1 or y2 <= y1:
            return 0.0
        inter = (x2 - x1) * (y2 - y1)
        area_a = (max(p[0] for p in bbox_a) - min(p[0] for p in bbox_a)) * (
            max(p[1] for p in bbox_a) - min(p[1] for p in bbox_a)
        )
        area_b = (max(p[0] for p in bbox_b) - min(p[0] for p in bbox_b)) * (
            max(p[1] for p in bbox_b) - min(p[1] for p in bbox_b)
        )
        return inter / (area_a + area_b - inter)
