from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

# The release this code is. Keep it the same as extension/manifest.json (a test does).
APP_VERSION: str = "1.0.0"

# Stable version of the /translate (and /ocr) JSON contract exposed to
# browser-extension clients. Bump only on non-backward-compatible changes.
API_VERSION: str = "1"

SUPPORTED_LANGUAGES: dict[str, list[str]] = {
    "ko": ["ko"],
    "ja": ["ja"],
    "zh": ["ch_sim", "ch_tra"],
    "zh-Hans": ["ch_sim"],
    "zh-Hant": ["ch_tra"],
}
SUPPORTED_TARGET_LANGUAGES: tuple[str, ...] = ("en",)

LANGUAGE_TO_MARIAN_CODE: dict[str, str] = {
    "ko": "ko",
    "ja": "ja",
    "zh": "zh",
    "zh-Hans": "zh",
    "zh-Hant": "zh",
}

REPOSITORY_ROOT: Path = Path(__file__).resolve().parent.parent
MODEL_ROOT: Path = REPOSITORY_ROOT / "models"

# Setup keeps the OCR models inside the project, so that deleting the project removes
# them. PaddleX reads this variable when it is first imported, which is after this module.
PROJECT_PADDLE_HOME: Path = MODEL_ROOT / "paddlex"


def use_project_paddle_models() -> None:
    """Point PaddleX at the project's OCR models, if setup put any there.

    A location the user set themselves is left alone, and without project models PaddleX
    keeps its own default (~/.paddlex).
    """
    if (
        "PADDLE_PDX_CACHE_HOME" not in os.environ
        and (PROJECT_PADDLE_HOME / "official_models").is_dir()
    ):
        os.environ["PADDLE_PDX_CACHE_HOME"] = str(PROJECT_PADDLE_HOME)


use_project_paddle_models()

LOCAL_MODELS: dict[str, str] = {
    "ko-en": str(MODEL_ROOT / "marian-ko-en"),
    "ja-en": str(MODEL_ROOT / "marian-ja-en"),
    "zh-en": str(MODEL_ROOT / "marian-zh-en"),
}

VALID_IMAGE_FORMATS: tuple[str, ...] = (
    ".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".webp",
)

MAX_IMAGE_SIZE_BYTES: int = 20 * 1024 * 1024
# Allow multipart framing and the small language form fields around the image.
MAX_REQUEST_BODY_BYTES: int = MAX_IMAGE_SIZE_BYTES + 1024 * 1024
MAX_IMAGE_DIMENSION: int = 8192
MIN_IMAGE_DIMENSION: int = 80


def _positive_env_int(name: str, default: int, maximum: int) -> int:
    raw_value = os.getenv(name)
    try:
        value = default if raw_value is None else int(raw_value)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer") from exc
    if not 1 <= value <= maximum:
        raise ValueError(f"{name} must be between 1 and {maximum}")
    return value


OCR_PROFILES: tuple[str, ...] = ("accurate", "fast")


def _ocr_profile_from_env() -> str:
    raw_value = os.getenv("ACT_OCR_PROFILE", "accurate").strip().lower()
    if raw_value not in OCR_PROFILES:
        raise ValueError(
            f"ACT_OCR_PROFILE must be one of {', '.join(OCR_PROFILES)}"
        )
    return raw_value


# Which local OCR model set the backend uses (PaddleOCR 3.x). "accurate" is the
# default: PP-OCRv6 medium for Japanese/Chinese, PP-OCRv5 server detection for
# Korean. "fast" trades some accuracy for roughly 3.7x (ja/zh) and 4.8x (ko) faster
# OCR on CPU: PP-OCRv6 small, and PP-OCRv5 mobile detection for Korean. It needs
# those models in ~/.paddlex/official_models; nothing is downloaded at request time.
# See docs/development/PERFORMANCE.md for the measurements behind both numbers.
OCR_PROFILE: str = _ocr_profile_from_env()

HOST: str = os.getenv("ACT_HOST", "127.0.0.1")
if not HOST or HOST != HOST.strip() or any(char.isspace() for char in HOST):
    raise ValueError("ACT_HOST must be a non-empty hostname or IP address")
if HOST == "*":
    raise ValueError("ACT_HOST must be an explicit hostname or IP address")

PORT: int = _positive_env_int("ACT_PORT", 8000, 65535)
# PaddleOCR/PyTorch are shared module-level instances; serialize inference by
# default while keeping the ASGI event loop responsive.
MAX_CONCURRENT_INFERENCE: int = _positive_env_int(
    "ACT_MAX_CONCURRENT_INFERENCE", 1, 64
)


# Alternatives the translation model weighs per sentence. 4 (since 4.6) scores level with the
# models' own 6 on the reference set and takes 23-45% less time (docs/development/TRANSLATION_MODELS.md).
# ACT_TRANSLATION_BEAMS=6 restores the earlier output.
TRANSLATION_BEAMS: int = _positive_env_int("ACT_TRANSLATION_BEAMS", 4, 12)


def _parse_bool_env(name: str, default: bool) -> bool:
    raw_value = os.getenv(name)
    if raw_value is None:
        return default
    normalized = raw_value.strip().lower()
    if normalized in {"true", "1", "yes", "on"}:
        return True
    if normalized in {"false", "0", "no", "off"}:
        return False
    raise ValueError(f"{name} must be true or false")


def _resolve_cache_path(raw_path: str | None) -> Path:
    if raw_path is None:
        candidate = REPOSITORY_ROOT / "data" / "cache.sqlite3"
    else:
        if not raw_path.strip():
            raise ValueError("ACT_CACHE_PATH must not be empty")
        candidate = Path(raw_path).expanduser()
        if not candidate.is_absolute():
            candidate = REPOSITORY_ROOT / candidate

    resolved = candidate.resolve()
    try:
        resolved.relative_to(MODEL_ROOT.resolve())
    except ValueError:
        pass
    else:
        raise ValueError("ACT_CACHE_PATH must not be inside the models directory")
    if resolved.exists() and resolved.is_dir():
        raise ValueError("ACT_CACHE_PATH must point to a cache file, not a directory")
    return resolved


# oneDNN speeds CPU OCR up about five times with identical text on the samples (see
# docs/development/PERFORMANCE.md). It needs the pinned PaddlePaddle 3.2.2: 3.3.1 fails on these
# models. If OCR fails with it on, the backend retries without it.
OCR_ONEDNN: bool = _parse_bool_env("ACT_OCR_ONEDNN", True)
# How many input shapes oneDNN keeps prepared. Comic pages rarely share a size, so a
# larger cache only costs memory: PaddleOCR's default of 10 peaked at 5.5 GB over the
# samples against 2.4 GB with 1, at the same speed.
OCR_ONEDNN_CACHE_CAPACITY: int = 1

CACHE_ENABLED: bool = _parse_bool_env("ACT_CACHE_ENABLED", True)
CACHE_PATH: Path = _resolve_cache_path(os.getenv("ACT_CACHE_PATH"))
CACHE_SCHEMA_VERSION: int = 1
# Bump when output-affecting pipeline implementation changes without a config
# or dependency version change.
# 2 (2026-12-02): auto-mode merge now ranks cross-reader duplicates by script,
# drops weak foreign-script regions, and labels kanji-only text on Japanese or
# Korean pages with the page language.
# 3 (2026-12-02): auto mode also drops weak letter/digit fragments from a reader
# that does not own the page's language.
# 4 (2026-12-02): regions carry an optional `bubble` (the available area around the text).
# 5 (2026-12-03): translation output length is capped relative to the input, and texts are
# batched by length.
# 7 (2026-12-03): lines far apart sideways are no longer grouped by shared height.
# 6 (2026-12-03): regions are in reading order (panels, vertical columns right to left) and
# lines within a group are joined in reading order; responses carry `panel` and `layout`.
# 8 (2026-12-04): translation uses 4 beams instead of the models' 6.
# 9 (2026-12-04): regions carry `bubble_fill`.
CACHE_PIPELINE_VERSION: int = 9

OCR_CONFIDENCE_THRESHOLD: float = 0.15
OCR_MIN_TEXT_LENGTH: int = 1
# Auto mode only. Every installed reader runs on the page, and a reader reading
# the wrong script produces short, low-confidence fragments in a script the page
# does not use (a Hangul 'ju' on a Chinese page, a kana 'yu' on a Korean one).
# A region in a script other than the page's dominant language must clear this
# stricter confidence to be kept. It also gates which regions may vote on the
# page language. Explicit source languages never use it.
# Evidence (bundled ja/zh/ko samples, 26 images): the stray foreign-script
# fragments that survived were a Hangul glyph at 0.38 on a Chinese page and one
# at 0.31 on a Japanese page. A kana glyph at 0.99 on a Korean page overlapped
# the correct Hangul line and is handled by duplicate ranking, not by this
# floor. No bundled sample contains genuine mixed-script text, so 0.5 is a
# conservative midpoint rather than a fitted value; revisit it if a real
# mixed-language page is found.
AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE: float = 0.5
# Auto mode only. A reader that does not own the page's language (the Korean reader
# on a Japanese page) emits letter/digit fragments with no script ("KA", "k_- 4",
# "7044+7"). They are kept only at or above this confidence. Evidence (26 bundled
# samples): 14 such fragments survived the merge, none above 0.77, against 205
# correct regions from the owning reader. Punctuation-only text (an ellipsis can be
# a real silent bubble) is never affected.
AUTO_FOREIGN_READER_MIN_CONFIDENCE: float = 0.9


@dataclass
class PreprocessingConfig:
    clahe_clip_limit: float = 2.0
    clahe_tile_grid_size: tuple[int, int] = (8, 8)
    bilateral_d: int = 9
    bilateral_sigma_color: float = 75.0
    bilateral_sigma_space: float = 75.0
    adaptive_threshold_block_size: int = 11
    adaptive_threshold_c: int = 2
    scale_factor: float = 1.0
    target_min_dimension: int = 1200


@dataclass
class TranslationConfig:
    target_language: str = "en"
    device: str = "cpu"
    batch_size: int = 8
    max_length: int = 512
    use_local_models: bool = True
    # A translation longer than `factor` times its source plus `allowance` tokens is
    # almost always the model babbling on noise (23 source characters once produced 573
    # characters and held its whole batch for 90 s). The limit is per batch, from its
    # longest input; `max_length` stays the hard ceiling.
    max_new_tokens_factor: float = 3.0
    max_new_tokens_allowance: int = 16
    num_beams: int = TRANSLATION_BEAMS


@dataclass(frozen=True)
class BubbleConfig:
    """Speech bubble / text area detection (Phase 4.2). See backend/bubbles.py.

    Colour distances are in 8-bit Lab units (L scaled to 0..255). ``enabled`` follows
    ``ACT_BUBBLE_DETECTION`` (default on); turning it off only removes the extra
    ``bubble`` field from regions, nothing else changes.
    """

    enabled: bool = _parse_bool_env("ACT_BUBBLE_DETECTION", True)
    # Smallest OCR box worth looking around, in pixels.
    min_box_px: int = 6
    # Search window: the box grown by max(min_margin_px, factor * its long side). The
    # factors are tried in order: a fill that reaches the edge of a window is retried
    # with the next, larger one, and rejected as open only if it still reaches the edge
    # of the last. (A short word in a big bubble needs a window much bigger than itself.)
    min_margin_px: int = 40
    margin_factors: tuple[float, ...] = (1.5, 3.0, 6.0)
    # The ring just outside the text must be one colour: this share of its pixels within
    # `ring_tolerance` of its median.
    # The ring starts this many pixels away from the box: OCR boxes are often a pixel or
    # two too tight, and a glyph's edge in the ring would read as "not uniform".
    ring_gap_px: int = 2
    ring_tolerance: float = 24.0
    ring_uniformity: float = 0.7
    min_ring_pixels: int = 20
    # Flood fill: allowed step between neighbouring pixels (L, then a/b), and the most the
    # fill may drift from the seed colour overall.
    flood_l: int = 6
    flood_ab: int = 8
    max_color_distance: float = 48.0
    # Another text box lies in the same bubble when at least this share of the ring around
    # it was reached by the fill. (The box itself is no test: between dense glyphs the
    # gaps are blurred to grey and the fill cannot enter them.)
    neighbor_ring_fraction: float = 0.6
    # Closing kernel that fills the holes glyphs leave in the fill.
    close_px: int = 5
    # A fill more than this many times the text box area leaked into the page.
    leak_factor: float = 40.0
    # Share of a search-window edge the fill may touch before it counts as open.
    edge_touch_fraction: float = 0.05
    # Share of each strip added to the available rectangle that must be inside the fill.
    coverage: float = 0.97
    # Phase 4.7, the colour that may be painted over a region's source text: this share of
    # the ring around the text (inside the area) must be within `fill_tolerance` of one
    # colour, which refuses gradients, screentone and artwork...
    fill_tolerance: float = 12.0
    fill_uniformity: float = 0.9
    # ...and at least this share of the text box itself must already be that colour, so a
    # drawing behind the text is not wiped out.
    fill_min_background: float = 0.3


@dataclass(frozen=True)
class LayoutConfig:
    """Panel detection and reading order (Phase 4.3). See backend/layout.py.

    ``enabled`` follows ``ACT_LAYOUT_ANALYSIS`` (default on). Turning it off keeps regions in
    the previous top-to-bottom order; the reading order *within* a group of lines is a bug fix
    and is always on.
    """

    enabled: bool = _parse_bool_env("ACT_LAYOUT_ANALYSIS", True)
    # The page is analysed at most this many pixels on its long side.
    max_side_px: int = 800
    # Share of the short side sampled around the page edge to find the background colour.
    border_frame: float = 0.03
    # A pixel is "ink" when it differs from the background by more than this (0-255 grey).
    ink_delta: int = 40
    # A row or column with at most this share of ink counts as empty. Real gutters are rarely
    # perfectly clean: a bubble tail or a speed line crosses them (measured: 1.4% on a sample).
    empty_fraction: float = 0.03
    # A gutter is at least this share of the long side thick; a panel at least this share wide
    # and never smaller than `min_panel_px` in original pixels.
    min_gutter_fraction: float = 0.008
    min_panel_fraction: float = 0.08
    min_panel_px: int = 56
    # Smaller images (a crop of a caption, a single bubble) are not pages: no panels are looked for.
    min_page_short_px: int = 360
    min_page_long_px: int = 500
    max_depth: int = 8
    # Boxes' extents are shrunk by this share before looking for gaps between text boxes.
    box_shrink: float = 0.15


@dataclass
class PipelineConfig:
    preprocessing: PreprocessingConfig = field(default_factory=PreprocessingConfig)
    translation: TranslationConfig = field(default_factory=TranslationConfig)
    confidence_threshold: float = OCR_CONFIDENCE_THRESHOLD
    text_group_proximity_px: int = 16
    # Lines are only grouped when the sideways gap between them is at most this many times the
    # thickness of the thicker line (its height for horizontal text, its width for a vertical
    # column). Lines in one bubble or caption touch or overlap; artwork noise and separate
    # bubbles that merely share a height are many line-thicknesses apart. 0 disables the limit.
    text_group_max_gap_factor: float = 3.0
    use_gpu: bool = False
    bubbles: BubbleConfig = field(default_factory=BubbleConfig)
    layout: LayoutConfig = field(default_factory=LayoutConfig)
