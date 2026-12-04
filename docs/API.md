# API — Auto Comic Translator

JSON API for the local / self-hosted OCR + translation backend. This is the
contract the future browser extension depends on.

- **Default address:** `http://127.0.0.1:8000`
- **API version:** `1` (top-level `api_version` field; routes remain unversioned)
- **Privacy:** all processing happens locally; images are not sent anywhere.
- **Request size:** maximum request body is 21 MiB; image files are limited to
  20 MiB and 8192 pixels per dimension.

---

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/health` | Process liveness |
| GET | `/ready` | OCR and translation readiness |
| POST | `/ocr` | OCR only (structured text regions) |
| POST | `/translate` | OCR + translation |

---

## `POST /translate`

Performs OCR, text grouping, and local translation, returning structured
regions with bounding boxes in **original input image pixel coordinates**.

### Request (multipart/form-data)

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `image` | file | — (required) | JPG/PNG/BMP/TIFF/WEBP comic image (≤ 20 MB, 80–8192 px) |
| `source_language` | string | `auto` | `auto`, `ko`, `ja`, `zh`, `zh-Hans`, `zh-Hant` |
| `target_language` | string | `en` | target language code (currently `en`) |
| `ocr_profile` | string | server default | `accurate` or `fast` (see *OCR profiles*). Optional and additive; empty or omitted means the server's `ACT_OCR_PROFILE`. Any other value returns `400 UNSUPPORTED_OCR_PROFILE`. `POST /ocr` accepts it too. |
| `glossary` | string | none | `/translate` only. Optional and additive: a JSON array of `{"source", "target"}` names and terms (see *Glossary*). Empty or omitted means none. |

When `source_language=auto`, OCR runs every installed reader and **each region
carries the language of the script it was written in** (see *Auto-mode OCR
readers*); translation uses that per-region language. If grouping combines detections, the group uses the
confidence-weighted dominant language (ties are resolved deterministically).
The uploaded filename is never used to decide the language. With no detected
regions, the resolved top-level language is `unknown` and `regions` is empty.

### Response (JSON)

```jsonc
{
  "api_version": "1",
  "source_language": "ja",
  "target_language": "en",
  "image": {
    "width": 1200,
    "height": 1800
  },
  "ocr_time_ms": 15160.0,
  "translation_time_ms": 12221.0,
  "total_time_ms": 27381.0,
  "num_regions": 2,
  "regions": [
    {
      "original_text": "こんにちは",
      "translated_text": "Hello",
      "confidence": 0.97,
      "ocr_confidence": 0.97,
      "bbox": {
        "x1": 100,
        "y1": 200,
        "x2": 350,
        "y2": 280
      },
      "bbox_points": [[100, 200], [350, 200], [350, 280], [100, 280]],
      "translation_time_ms": 9123.4,
      "source_language": "ja",
      "translation_status": "ok"
    },
    {
      "original_text": "待って！",
      "translated_text": "Wait!",
      "confidence": 0.88,
      "ocr_confidence": 0.88,
      "bbox": {
        "x1": 420,
        "y1": 600,
        "x2": 700,
        "y2": 660
      },
      "bbox_points": [[420, 600], [700, 600], [700, 660], [420, 660]],
      "translation_time_ms": 1200.1,
      "source_language": "ja",
      "translation_status": "ok"
    }
  ]
}
```

### Field semantics

| Field | Semantics |
|-------|-----------|
| `api_version` | Always `"1"` in this contract. Stable; bump only on breaking changes. |
| `source_language` | **Resolved** source language. Explicit request → that code. `auto` → confidence-weighted dominant language across regions. `"unknown"` if nothing detected. Mixed pages are resolved here too, but per-region languages remain authoritative. |
| `image.width` / `image.height` | **Original input image** dimensions in pixels (not the preprocessed image). |
| `regions[].bbox` | Axis-aligned box `{x1, y1, x2, y2}` in **original input image pixels**. `x1,y1` = top-left, `x2,y2` = bottom-right. |
| `regions[].ocr_confidence` | The OCR confidence for the region. `confidence` is retained as an alias for existing clients. |
| `regions[].source_language` | The language that region was detected/translated in (may differ per region on mixed-language pages). `null` means OCR supplied no language. |
| `regions[].translation_status` | `"ok"` = successfully translated. `"fallback"` = local model unavailable or inference failed and the original text was echoed. |
| `regions[].bbox_points` | Original OCR polygon points retained for clients of the previous response shape. `bbox` is the browser-friendly axis-aligned box. |
| `regions[].bubble` | Additive: the speech bubble / text area around the text, or `null` (see *Speech bubbles and text areas*). |
| `regions[].bubble_fill` | Additive: `#rrggbb` that can be painted over the source text inside `bubble`, or `null` (see *Fill colour*). |

### Auto-mode OCR readers

`source_language=auto` runs the configured OCR readers whose **local** model
files are complete and skips the ones that are not, because implicit model
downloads are disabled. A partial local installation therefore still works: with
only the shared `PP-OCRv6` detection/recognition models installed, `auto` uses
the Japanese and Chinese readers and skips Korean instead of failing the whole
request.

Auto mode applies five rules:

1. **One pass per distinct model set.** `ja`, `zh`, and `zh-Hant` resolve to the
   same `PP-OCRv6` files, so that model set runs once rather than once per
   language. A model set whose files cannot be resolved keeps its own key and is
   never merged with another language.
2. **The recognized text names the language, not the reader.** The reader key is
   an installation detail, not a detection result. Each line is labelled by its
   script (Hangul → `ko`, kana → `ja`, Han → `zh`). A line with no identifiable
   script (digits, Latin, symbols) takes the page's dominant script language.
   Han-only text on a page whose dominant language is Japanese or Korean takes
   that page language (kanji or hanja are not sent to the Chinese model). Han
   cannot distinguish Simplified from Traditional Chinese, so Han-only pages
   resolve to `zh`; request `zh-Hant` explicitly for Traditional Chinese.
3. **The page language is a weighted vote.** Each line votes for its script,
   weighted by confidence and length, and only lines at or above
   `AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE` (0.5) vote, so a one-glyph misread by the
   wrong reader cannot name the page. If no line clears that bar, all lines vote.
4. **Readers that disagree are reconciled by script, not by confidence alone.**
   When two readers report overlapping regions (IoU > 0.5) one survives: a region
   whose script fits the page beats one with no script, which beats one in a
   foreign script; confidence only breaks ties within a tier. A region in a
   script the page does not use is dropped when its confidence is below
   `AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE`. Confident foreign-script text, for
   example a genuine Korean line on a Chinese page, is kept.
5. **A reader that does not own the page cannot add weak letter or digit junk.**
   The reader whose models match the page language (the shared `PP-OCRv6` reader
   for Japanese and Chinese, the Korean reader for Korean) is trusted. Fragments
   with no script that contain a letter or digit ("KA", "7044+7") from any other
   reader are dropped below `AUTO_FOREIGN_READER_MIN_CONFIDENCE` (0.9).
   Punctuation-only text such as an ellipsis is kept, and nothing is dropped when no
   reader that ran owns the page language.

An explicit `source_language` stays strict: if that language's OCR model files
are missing, the request reports a controlled setup error instead of silently
returning empty OCR output, and its regions are never relabelled. `GET /ready`
lists the readers auto mode will use in `ocr_languages`.

### Timing breakdown

`/translate` adds a `timing` object to API v1 responses. Values are
milliseconds measured with a monotonic clock and kept unrounded internally.

| Field | Meaning |
|-------|---------|
| `request_total_ms` | Time inside the `/translate` handler, from its start through response-dictionary construction, just before the performance log. FastAPI multipart parsing before the handler and JSON encoding/network transfer afterward are excluded. |
| `validation_ms` | Source/target validation, upload reading and size checks, and image decoding. |
| `preprocessing_ms` | Image enhancement before OCR. |
| `ocr_ms` | Time spent inside PaddleOCR `reader.ocr(...)` call(s), excluding reader initialization and result parsing. |
| `grouping_ms` | Post-OCR text grouping. |
| `translation_ms` | Translation provider work, including model loading on first use. |
| `serialization_ms` | Building the response dictionary, including region serialization and timing/cache metadata. FastAPI's later JSON encoding is excluded. |
| `cache_lookup_ms` | SQLite lookup and result decoding. It includes both the initial lookup and the second check under the inference semaphore when that check happens. |
| `cache_write_ms` | Cache-result validation/JSON encoding and the SQLite write for a reusable result. |
| `inference_wait_ms` | Time waiting to acquire the shared inference semaphore. |
| `ocr_model_load_ms` | Time initializing OCR reader(s) during this request; zero when readers were already loaded. |
| `translation_model_load_ms` | Time loading Marian tokenizer/model files during this request; zero when already loaded or no model load was attempted. |

The legacy `ocr_time_ms`, `translation_time_ms`, and `total_time_ms` remain.
`ocr_time_ms` is the existing OCR recognition-method duration, including
reader initialization and OCR result parsing/deduplication, but not
preprocessing. `translation_time_ms` is provider/batch elapsed time. The
pipeline's `total_time_ms` covers preprocessing through translation and does
not include request validation, semaphore wait, or API response construction.
Model loading is included in OCR or translation stage time, so stages can
overlap in meaning or leave gaps; they are not expected to sum to
`request_total_ms`.

For the default Marian provider, each `regions[].translation_time_ms` is the
provider elapsed time associated with its source-language batch, measured
through batch decoding. It is not an independently measured latency for that
region. Translation stays batched.

On a cache hit, current-request OCR, grouping, translation, model-load, and
legacy inference durations are zero; validation, cache lookup, response
construction, and request-total timings still describe this request. An
initial cache hit never acquires the inference semaphore and has
`inference_wait_ms: 0`. If a duplicate request waits for the semaphore and
then finds another request's result on the second lookup, it reports the
actual wait and both lookups while all inference timings remain zero.

Each successful `/translate` request emits one concise local
`translation_performance` log record. It includes request ID, requested and
resolved language, cache-hit state, region count, and timings; it excludes OCR
and translated text, image bytes, and page URLs.

### Bounding box to browser coordinates

Because `bbox` and `image.width/height` are in the **original image** pixel
space, mapping to a rendered `<img>` is:

```js
const scaleX = img.clientWidth  / image.width;
const scaleY = img.clientHeight / image.height;

left   = bbox.x1 * scaleX;
top    = bbox.y1 * scaleY;
width  = (bbox.x2 - bbox.x1) * scaleX;
height = (bbox.y2 - bbox.y1) * scaleY;
```

### Errors

All errors use the same JSON envelope. For example:

```json
{
  "api_version": "1",
  "error": {
    "code": "UNSUPPORTED_SOURCE_LANGUAGE",
    "message": "Unsupported source_language 'fr'.",
    "request_id": "reader-session-42"
  }
}
```

Validation errors may also include `error.details`, an array of safe field and
message pairs. Unexpected server errors use a generic message; exception
details and stack traces are not returned.

| HTTP status | Stable error codes and meaning |
|--------------|-------------------------------|
| `400` | `EMPTY_IMAGE`, `INVALID_IMAGE`, `UNSUPPORTED_IMAGE_FORMAT`, `UNSUPPORTED_SOURCE_LANGUAGE`, `UNSUPPORTED_TARGET_LANGUAGE`, `UNSUPPORTED_OCR_PROFILE`, `INVALID_GLOSSARY`, `INVALID_CONTENT_LENGTH`. |
| `413` | `REQUEST_TOO_LARGE` or `IMAGE_TOO_LARGE`. |
| `422` | `VALIDATION_ERROR`, such as a missing multipart field. |
| `404` / `405` | `NOT_FOUND` / `METHOD_NOT_ALLOWED`. |
| `503` | `OCR_READERS_UNAVAILABLE`; no configured OCR reader has complete local model files. Returned when `auto` has no usable reader, and also when an explicitly requested language has no local models for it (the request is never answered with an empty result). Local model paths stay in the server log. |
| `5xx` | `INTERNAL_ERROR`; server details are logged locally and omitted from the response. |

When a translation model is missing or inference fails, the request still
returns OCR regions with `translation_status: "fallback"`; original text is
returned as `translated_text`. The request does not download a translation
model automatically. Install local models with `python backend/install/download_models.py`.
If a region has no detected language in `auto` mode, its source language is
`null`, the overall source language is `unknown` when no other region is
identified, and that region is also returned with `translation_status:
"fallback"`.

### Local response cache

`/translate` uses a local SQLite cache by default. The default database is
`data/cache.sqlite3` under the repository root, independent of the process
working directory. Set `ACT_CACHE_ENABLED=false` to disable cache reads and
writes, or set `ACT_CACHE_PATH` to choose another database file. Relative custom
paths are resolved from the repository root; cache files inside `models/` are
rejected.

The cache key includes the SHA-256 hash of the uploaded image bytes, requested
source and target languages, a deterministic processing fingerprint, and the
cache schema version. The fingerprint covers preprocessing settings, OCR
implementation/version and confidence settings, grouping settings, translation
provider/model identifiers and configuration, and API/cache/pipeline versions.
Changing any of these produces a miss. Re-encoding an identical image can
produce a different key because the original upload bytes are hashed. Model
weights are not hashed: replacing weights at the same configured path may
require clearing the cache or changing the pipeline version.

When changing output-affecting pipeline code, bump `CACHE_PIPELINE_VERSION`;
bump `CACHE_SCHEMA_VERSION` when the cache format or identity schema changes.

The SQLite file stores image hashes and serialized API results, including OCR
and translated text, boxes, confidence, status, and timestamps/hit counts. It
does **not** store raw images, URLs, request headers, or browsing history. Failed
requests are not cached; for fallback regions see below. A successful empty-region
result is cacheable. SQLite or row corruption
is logged locally and treated as a cache miss so translation can continue.
The database is an ordinary local SQLite file, not encrypted by this feature;
the text remains readable on disk until cleared. There is no automatic eviction
yet; entries remain until manually cleared.

**Fallback regions and the cache.** A result containing a region with
`translation_status: "fallback"` is cached only when every such fallback is repeatable: the
model's output was rejected as babble on a noisy fragment, so running again would give the
same answer. A fallback caused by a missing or failing model (or an unresolved language) is
never cached and is retried on the next request. The response format is unchanged.

With caching enabled, successful `/translate` responses add:

```json
"cache": { "hit": true, "lookup_time_ms": 1.2 }
```

`hit` is `false` for a cache miss. On a miss, the existing OCR/translation/total
timings describe the current inference. On a hit, those top-level timings and
every region's `translation_time_ms` are zero; `cache.lookup_time_ms` measures
the current cache lookup work. When caching is disabled, the `cache` field is
omitted; the additive `timing` object is still returned.

The default inference semaphore allows one in-flight inference. A request that
misses its initial lookup checks the cache again after acquiring that slot, so
an identical request waiting behind it can reuse the newly written result. If
`ACT_MAX_CONCURRENT_INFERENCE` is raised above one, simultaneous identical
misses may still run inference concurrently.

Inspect or clear the local database from the repository root:

```bash
python -m backend.cache stats
python -m backend.cache clear
```

`stats` reports entry count, total hits, and database size. `clear` deletes the
cached results without deleting the database file.

### Local benchmark

Run the benchmark explicitly with one image or a flat directory of images:

```bash
python -m backend.devtools.benchmark path/to/image.png --source ja
python -m backend.devtools.benchmark path/to/images --source ja --json
```

The directory is processed in filename order and is not searched recursively.
The tool reports three scenarios: the first request in this process (which may
include model initialization), a warm repeat with cache reads/writes disabled,
and a cache hit. With directory input, only the first image can be the first
request in the process; later images' first runs may use already-loaded models.
The JSON labels those cases and separates `first_request_in_process` from
`first_run_per_image` aggregates. The first request is not a fresh
operating-system or library start; process-level cold behavior requires
starting a new process for each measurement. JSON includes per-image timing
and count/mean/median/min/max/p95 aggregates. It reports neutral image labels
instead of source filenames, and does not emit source paths or
machine-identifying metadata.

The benchmark requires already-installed local PaddleOCR and Marian files. It
sets Hugging Face offline mode and guards PaddleOCR's model downloader; missing
files stop the run with a setup message. It swaps in a disposable SQLite cache
under a temporary directory and restores the configured cache afterward. It
never clears `data/cache.sqlite3` or downloads models. Install the HTTPX
development dependency from `requirements-dev.txt` to use it.

---

## `POST /ocr`

Same request shape as `/translate`, but runs **OCR only** and returns:
`api_version`, `results[]` (each `text`, `confidence`, `bbox`, `language`),
`source_language`, `num_text_regions`, `average_confidence`, and
`processing_time_ms`.

---

## `GET /health` and `GET /ready`

`/health` is a cheap liveness check and returns `status`, `version`, and
`api_version`. It does not initialize OCR or translation models.

`/ready` checks whether every configured OCR reader is already initialized and
whether Transformers plus all local Marian model directories, weights, and
tokenizer files are present. It does not load models or run inference. It
returns `ocr_ready`, `translation_ready`, and the additive `ocr_languages` list
(the readers `source_language=auto` will use, derived from local files only) and
`ocr_profile` (`accurate` or `fast`, see *OCR profiles* below);
the HTTP status is `200` when both flags are true and `503` otherwise. A missing
local model makes `ocr_ready` false, while auto-mode requests can still succeed
with the readers that are installed. Requests can still return OCR with
per-region `translation_status: "fallback"`.

## Speech bubbles and text areas (`regions[].bubble`)

Every region carries an additive `bubble`: `{x1, y1, x2, y2}` in original image pixels, or
`null`. It is the *available area* around the text: the largest rectangle that contains the
region's `bbox` and stays inside the speech bubble or caption box around it. The extension
uses it as the space to typeset English into. A client that ignores it loses nothing, and
`null` means "none found" (text on artwork, an open background, or detection switched off).

How it is found (classical OpenCV, no model; `backend/bubbles.py`): sample a thin ring just
outside the text; if it is one fairly uniform colour, flood-fill outward in Lab (following a
gradient, stopped by a dark outline), put the text boxes back, reject a fill that leaked
into the page or reaches the edge of the largest search window, then grow the largest
rectangle that stays inside the fill. It is colour-agnostic: white, tinted, gradient and dark
bubbles all work. `ACT_BUBBLE_DETECTION=false` switches it off, which also restores the
previous grouping exactly.

**Grouping.** OCR lines that share a bubble are grouped into one region (their `bbox` is
the union, `bubble` the union of their areas) instead of being grouped only by vertical
position, which used to merge text from unrelated bubbles at the same height into one
translation. Lines with no detectable bubble keep the old vertical-proximity grouping.
Regions therefore come back in a different number and shape than before on pages with
bubbles; the response contract is otherwise unchanged.

### Fill colour (`regions[].bubble_fill`)

For a region with a `bubble`, the one colour (`#rrggbb`) a client may paint over the
source text before drawing the translation, or `null`: do not paint. It is given only when
at least 90% of a thin band around `bbox`, looked at inside `bubble` only, is close to one
colour, and at least 30% of the box itself already is that colour. Gradients, screentone,
artwork and a box with no room around it give `null`, as does any failure.

The band checked reaches `2 + clamp(round(0.08 * s), 2, 6)` image pixels beyond `bbox`,
where `s` is the box's shorter side. A patch should reach no further, and never outside
`bubble`.

## Reading order and panels (`regions[].panel`, `layout`)

Regions are returned **in reading order**, and the extension's translation feed shows them in
exactly that order (the overlay positions are unaffected). Two additive fields describe it:

- `regions[].panel`: index into `layout.panels` of the panel the region sits in, or `null`.
- `layout`: `{ "reading_direction": "rtl" | "ltr", "panels": [{x1, y1, x2, y2}, ...] }` in
  original image pixels, panels listed in reading order; `null` when layout analysis is off.
  A crop or a page with no detectable gutters reports a single panel covering the image.

Order: the page is split into panels (`backend/layout.py`: recursive XY-cut on an ink mask,
white gutters first, then black; classical OpenCV, no model), panels are read top to bottom and
across a row right to left for a Japanese page (`reading_direction: "rtl"`, chosen when the
dominant detected language is `ja`) and left to right otherwise. Inside a panel, regions are
ordered by XY-cut too, with vertical text read in columns from the right. The same ordering
joins the lines inside one region, so a centred caption reads top to bottom and a Japanese
bubble's columns read right to left (they used to be joined by left edge, which got both wrong).
`ACT_LAYOUT_ANALYSIS=false` switches panels off (regions then keep the grouping order, `panel`
is `null`, `layout` is `null`). Failure of the analysis never fails a request.

**Grouping change.** The vertical-proximity fallback (lines with no detectable bubble) used to
join any lines that shared a height, however far apart sideways, so noise fragments 100-200 px
away were merged into a real line and the merged text was rejected as babble. Lines are now only
grouped when the sideways gap is at most `text_group_max_gap_factor` (default 3) times the
thicker line's thickness; `0` restores the old behaviour.

**Translation guard.** The translation model's output is capped relative to its input (a
translation more than 3x its source plus 16 tokens is almost always the model babbling on
noise), texts are batched by length, and a degenerate repeated-phrase "translation" is
returned as `translation_status: "fallback"` with the original text, which clients do not
draw over the image.

## Glossary

`POST /translate` accepts a `glossary` form field: the reader's own names and terms, for
example `[{"source": "<name as written>", "target": "Seoyeon"}]`. At most 100
entries; a source is 1-40 printable characters, a target 1-60; the whole field at most
16000 characters. Anything else returns `400 INVALID_GLOSSARY` (the message never repeats
the entries).

Matching ignores spaces inside a term (OCR adds them where a line wrapped); a longer term
takes precedence over a part of it. Matched terms are hidden from the model behind a
placeholder and written back in English, at most 8 different terms per region. A region
that is only a term is answered from the glossary without the model. If the model loses a
placeholder, that region is translated again without the glossary, so a glossary never
costs a translation. `original_text` and the response format are unchanged.

A non-empty glossary is part of the cache key. The backend does not store the list or
write it to its logs.

## OCR profiles

`ACT_OCR_PROFILE` selects the backend's default local OCR model set. It is read
once at startup; an unknown value stops the server with a clear error. A request may
override it for itself with the `ocr_profile` form field (the extension's **Fast
mode** switch does exactly that), so the two profiles can be used side by side. Each
profile builds its own readers the first time it is used (a few seconds), and they
live in the same process.

| Profile | Models (detection / recognition) | Notes |
|---|---|---|
| `accurate` (default) | `PP-OCRv6_medium_det` + `PP-OCRv6_medium_rec` for `ja`/`zh`/`zh-Hant`; `PP-OCRv5_server_det` + `korean_PP-OCRv5_mobile_rec` for `ko` | The original model set. |
| `fast` | `PP-OCRv6_small_det` + `PP-OCRv6_small_rec` for `ja`/`zh`/`zh-Hant`; `PP-OCRv5_mobile_det` + `korean_PP-OCRv5_mobile_rec` for `ko` | About 3.7x (ja/zh) and 4.8x (ko) faster OCR on CPU, with some dropped or altered characters. |

Models are read from `~/.paddlex/official_models` only; requests never download.
A profile whose models are missing makes those readers unavailable (auto mode skips
them, an explicit language returns `503 OCR_READERS_UNAVAILABLE`). The profile is
part of the cache fingerprint, so switching profiles never serves results produced
by the other one. Measurements: [`PERFORMANCE.md`](development/PERFORMANCE.md).

`GET /ready` reports the default as `ocr_profile` and, additively, `ocr_profiles`:
the installed languages for each profile, for example
`{"accurate": ["ko","ja","zh","zh-Hant"], "fast": []}`. A client can offer Fast mode
only when its models are present.

## Request IDs and CORS

Clients may send `X-Request-ID` using 1–128 ASCII letters, digits, `.`, `_`,
`:`, or `-`. Invalid or missing IDs are replaced with a generated ID. Every
API response returns the ID in its `X-Request-ID` header; error bodies also
include it at `error.request_id`. CORS exposes this header to extension clients.

CORS allows only origins matching the pattern `^chrome-extension://[a-p]{32}$`.
Make API requests from the extension background context so a
comic site's webpage origin is not used. Random websites do not receive CORS
permission to read responses. CORS is still browser policy, not authentication;
it does not prevent a webpage from attempting a simple request or protect a
backend intentionally exposed on a network.

## Concurrency and cancellation

OCR and translation inference run in a worker thread, with a shared default
limit of one in-flight inference (`ACT_MAX_CONCURRENT_INFERENCE`). Set it to a
positive integer up to 64 to change the limit. This keeps expensive synchronous
ML work off the ASGI event loop and serializes access to shared model instances.
If a browser cancels a request, inference already running in a worker thread may
continue until it finishes; the server keeps its concurrency slot occupied
during that work. There is no server-side inference timeout.

## Self-hosting

The default bind is `127.0.0.1:8000`, for the extension and backend on the same
computer. The module launcher accepts `ACT_HOST` and `ACT_PORT`; invalid ports
are rejected. Advanced self-hosting can intentionally set `ACT_HOST=0.0.0.0`,
which exposes the service on reachable network interfaces. Use an appropriate
firewall and understand that the API has no authentication or TLS.

---

## Backward compatibility

API v1 permits additive response fields. Removing or renaming required fields
requires a future API version. The Phase 2.5.1 response adds
`api_version`, `image.{width,height}`,
`regions[].source_language`, `regions[].ocr_confidence`, and
`regions[].translation_status`. `regions[].confidence` is preserved as an
alias, and the polygon is available as `bbox_points`; HTTP
`regions[].bbox` is the documented `{x1,y1,x2,y2}` object. The CLI's `--json`
output retains its previous polygon in `bbox`. Timing fields (`ocr_time_ms`,
`translation_time_ms`, `total_time_ms`) and `regions[].original_text` /
`translated_text` are preserved.

## API v1 compatibility contract

For a successful `POST /translate`, clients may rely on these required fields:

- Top level: `api_version`, `source_language`, `target_language`, `image.width`,
  `image.height`, `num_regions`, `regions`, the legacy timing fields
  `ocr_time_ms`, `translation_time_ms`, and `total_time_ms`, plus the detailed
  `timing` object.
- Each region: `original_text`, `translated_text`, `confidence`,
  `ocr_confidence`, `bbox`, `bbox_points`, `source_language`,
  `translation_status`, and `translation_time_ms`.
- Each `timing` object includes `request_total_ms`, `validation_ms`,
  `preprocessing_ms`, `ocr_ms`, `grouping_ms`, `translation_ms`,
  `serialization_ms`, `cache_lookup_ms`, `cache_write_ms`,
  `inference_wait_ms`, `ocr_model_load_ms`, and
  `translation_model_load_ms`. Inference and model-load values are zero on a
  cache hit.

When caching is enabled, the response also includes `cache.hit` and
`cache.lookup_time_ms`. This object is omitted when caching is disabled.
`bbox` uses original-image pixel coordinates; `bbox_points` preserves the
polygon representation. `confidence` remains an alias for `ocr_confidence`.

Errors require `api_version` and `error.code`, `error.message`, and
`error.request_id`; `error.details` is optional. Health/readiness and `/ocr`
have endpoint-specific fields described above. API v1 may gain additive fields,
but removing a listed field or changing its meaning requires a future API
version. There is no `/v2` endpoint in Phase 2.5.
