# Auto Comic Translator — ROADMAP

> **Paths in this document are as they were when written.** On 2026-12-04 the repository
> was reorganised; the table of moves is in [`HANDOFF.md`](../../HANDOFF.md).

This roadmap tracks backend hardening and browser extension development. The
project remains local-first and open source; paid translation APIs and hosted
inference are out of scope.

Status legend: `[x] done` · `[ ] planned` · `[~] in progress`

---

## Current state (Phases 1–2.5 — complete)

- Image preprocessing and PaddleOCR extraction.
- OCR deduplication and proximity-based text grouping.
- Local MarianMT translation.
- End-to-end orchestration, CLI, and FastAPI endpoints.

## Phase 2.5 — Backend hardening for extension clients

Overall phase status: **complete**. Known Korean and full auto-mode OCR asset
gaps remain documented; they do not block Phase 3 development.

### Milestone 2.5.1 — Stable translation API and OCR language propagation [x]

- `/translate` returns `api_version`, resolved top-level source language,
  target language, original image dimensions, regions, and existing timings.
- Region output includes original and translated text, detected source
  language, OCR confidence, translation status, and a normalized `{x1,y1,x2,y2}`
  bounding box. Coordinates use original input image pixels. The prior polygon
  is retained as `bbox_points`; `confidence` remains as an alias for
  `ocr_confidence`.
- In `auto` mode, each OCR detection retains the language of its reader.
  Grouped detections use confidence-weighted dominant language, and the
  overall source language uses the same deterministic weighting. Empty OCR
  output resolves to `unknown` with an empty regions array.
- Mixed-language regions are batched by language and restored to their input
  order. Japanese, Korean, and Chinese variants select local Marian models;
  Chinese variants normalize to `zh-en` internally.
- Missing or failing local translation inference is identified by
  `translation_status: "fallback"`; the original text is returned. The API
  does not infer language from the upload filename or download MT models at
  request time.
- Focused no-inference tests and the contract are documented in
  `tests/test_phase25.py` and `docs/API.md`.

### Milestone 2.5.2 — Extension-friendly backend hardening [x]

- Standardize validation, HTTP, request parsing, and unexpected pipeline
  failures as `{"api_version","error":{"code","message","request_id"}}`;
  server details stay out of client responses.
- Keep `/health`, `/ocr`, and `/translate` unversioned, with `api_version: "1"`
  in success and error bodies. `/health` is cheap liveness; `/ready` reports
  cached OCR-reader and local translation-file readiness without model loads.
- Echo validated or generated request IDs in response headers and error bodies.
- Limit CORS to Chromium extension origins, expose the request ID header, and
  reject normal webpage origins from browser access.
- Default the module launcher to `127.0.0.1:8000`; allow validated `ACT_HOST`
  and `ACT_PORT` overrides and document the network exposure of `0.0.0.0`.
- Enforce the existing 20 MiB image limit while reading uploads and cap full
  request bodies at 21 MiB.
- Run shared synchronous inference in a worker thread, bounded by a configurable
  semaphore (default one); document cancellation behavior and log request IDs,
  endpoint, status, duration, and region counts without comic text.
- Add no-inference tests for errors, request limits and IDs, CORS, mocked
  translation compatibility, readiness, and concurrency in
  `tests/test_phase252.py`.

### Milestone 2.5.3 — Local persistent cache [x]

- Add a SQLite cache enabled by default but configurable, keyed by uploaded
  image hash, source/target languages, processing fingerprint, and cache schema
  version.
- Store successful serialized `/translate` results only. Raw image bytes are
  never written; fallback and failed results are not cached. Empty successful
  OCR results are cacheable.
- Keep timestamps and hit counts for future retention work. Automatic eviction
  is not implemented; users can inspect and clear the cache with
  `python -m backend.cache stats` and `python -m backend.cache clear`.
- Run cache tests with temporary databases and mocked inference only.

### Milestone 2.5.4 — Performance and timing instrumentation [x]

- Add a monotonic-clock `timing` breakdown to `/translate` for request-side
  validation/decode, preprocessing, OCR engine calls, grouping, translation,
  serialization, cache lookup/write, inference semaphore wait, and measurable
  OCR/translation model loading. Keep API v1 fields and cache-hit zero-inference
  behavior.
- Emit one privacy-conscious local translation performance log record per
  completed request. No OCR/translated text, image bytes, or page URLs are
  logged.
- Add `scripts/benchmark.py` for first request in process, warm repeat with
  cache disabled, and cache hit scenarios, including deterministic flat-folder
  input and aggregate statistics. It uses a temporary cache and refuses model
  downloads; JSON excludes source filenames and machine-identifying details.
- Document timing semantics, batching, cache behavior, queue wait, and the
  benchmark in `docs/API.md` and `README.md`.
- Add no-inference timing and benchmark safety/privacy tests in
  `tests/test_timing.py` and `tests/test_benchmark.py`.

### Milestone 2.5.5 — Real-model integration and final backend hardening [x]

- Add opt-in real-model translation, image pipeline, and loopback HTTP checks;
  the normal test suite skips integration tests and never loads large models.
- Guard PaddleOCR initialization and Marian model loading against implicit
  model downloads. Missing local OCR assets fail with a setup error.
- Verify a representative Japanese image, API v1 fields, source-image bounds,
  timing, cache miss/hit equivalence, CORS, request IDs, and safe HTTP errors.
- Record measured local benchmark timings in `docs/PERFORMANCE.md`.
- Three new Korean and three simplified Chinese samples are selected for opt-in
  tests. Simplified Chinese image OCR and translation pass on all three. Korean
  image inference was gated because its local PaddleOCR recognition files were
  missing; those assets were installed on 2026-10-01 and the Korean tests now run
  and pass (see the validation record below). No model files are downloaded by
  tests.

### Phase 2.5 validation record

- [x] Local loopback server starts; verified by the live HTTP integration test.
- [x] `/health` responds without loading models.
- [x] `/ready` reports readiness truthfully; this environment returns `503`
  while OCR readers are unavailable.
- [x] Real Japanese image translation returns successful regions.
- [x] Real Korean and Chinese Marian translation models are available; their
  translation-only checks passed with `ok` status.
- [x] Korean image pipeline: the local `PP-OCRv5_server_det` and
  `korean_PP-OCRv5_mobile_rec` model directories were installed on 2026-10-01.
  Two Korean samples return OCR regions and Korean->English translations; the
  third is a text-free sound-effect panel and correctly returns zero regions.
- [x] Simplified Chinese (`zh-Hans`) image pipeline passes on three samples;
  real HTTP translation and a real-result cache miss/hit also pass.
- [x] Real auto-language image mode: auto uses every reader whose local model
  files are present and skips the rest. With all four readers installed, the
  opt-in auto-language propagation checks pass for `ja`, `ko`, and `zh-Hans`.
- [x] Original-image bounding box contract verified on Japanese inference.
- [x] Real-result cache miss/hit preserves regions and reports zero hit
  inference timing.
- [x] Timing fields and cache-hit timing behavior verified.
- [x] Extension-origin CORS preflight allowed; ordinary web origin rejected.
- [x] Malformed, unsupported, empty, and oversized uploads fail safely.
- [x] OCR and Marian initialization refuse missing model assets rather than
  downloading them.
- [x] No paid or cloud inference dependency is required.
- [x] Full lightweight test suite: 75 passed, 15 opt-in integration cases
  skipped in the default run.

Korean image OCR is now verified locally (2026-10-01). Traditional-Chinese
recognition still uses the shared `PP-OCRv6` recognizer, matching upstream
PaddleOCR, so `zh-Hant` coverage is verified through that shared model rather
than a dedicated Traditional-Chinese recognizer.

## Phase 3 — Chromium extension

The extension will connect to the local backend, discover comic images, and
eventually show translated text. Work is split into these milestones:

1. **3.1 Extension skeleton and backend connection** [x] — Manifest V3 popup,
   local settings, and a version-checked `/health` request.
2. **3.2 Comic image discovery** [x] — identify candidate comic images on a
   page without sending them to the backend yet; manual Chromium verification
   passed.
3. **3.3 First image-to-backend integration** [x] — explicitly send one
   selected image to the existing API v1 and handle its translated regions.
   Manual Chromium verification passed (see the record below).
4. **3.4 Lazy translation queue** [x] — queue images near the viewport with
   `IntersectionObserver` and bounded work. Manual Chromium verification passed.
5. **3.5 Overlay renderer** [x] — place translated regions over their source
   image using the original-image coordinate contract. Manual Chromium
   verification passed.
6. **3.6 Translation feed** [x] — provide a scrollable original-and-translation
   view in reading order. Manual Chromium verification passed.
7. **3.7 Reliability and polish** [~] — improve failure handling, settings,
   accessibility, and browser compatibility. Detailed plan, including opt-in
   per-site support for real comic sites: [`../prompt.md`](BRIEF.md) Part C.

Milestones 3.1 and 3.2 are implemented and manually verified. Phase 3.3 adds
an Alt+Click development trigger, a bounded `/translate` request, and a
temporary result card. Its small service worker submits the fixed loopback
request with the extension origin accepted by the existing backend CORS
policy. The backend API v1 remains frozen for Phase 3 unless integration work
exposes a genuine compatibility defect.

### Phase 3.3 validation record

- [x] Extension loaded/reloaded unpacked in Chromium.
- [x] Backend running on `127.0.0.1:8000`; local development fixture opened.
- [x] Japanese selected as the explicit source language.
- [x] Existing Alt+Click trigger used on the Japanese comic image.
- [x] Extension sent `POST /translate`; response status was HTTP 200.
- [x] API response was version 1 with non-empty OCR/translation regions.
- [x] Temporary debug UI showed original and translated text.
- [x] Backend OCR compatibility fix works with the installed PaddleOCR 3.7.0 /
  PaddleX 3.7.2 runtime.
- [ ] Korean auto-language coverage: still gated on the missing local Korean
  and Traditional Chinese PaddleOCR assets. Not part of Phase 3.3.

### Milestone 3.4 — Lazy translation queue [~]

Phase 3.4 replaces manual-only triggering with progressive translation while
scrolling. It deliberately reuses the Phase 3.3 request path and development
presentation; overlays remain Phase 3.5.

- `extension/lib/lazy-observer.js` registers discovered candidates with an
  `IntersectionObserver` using `rootMargin: 800px 0px`, and exposes
  `observe`/`unobserve`/`disconnect`. Unobserving and re-observing an image is
  how a lazy-loaded source swap forces a fresh intersection callback.
- `extension/lib/translation-queue.js` is a dependency-free FIFO queue with
  per-image state (`idle` → `queued` → `processing` → `success`/`error`),
  `WeakMap`-based state and results, and a bounded worker pool. Concurrency is
  `MAX_CONCURRENT_TRANSLATIONS = 1` in `extension/content.js`; the queue also
  defaults to one and supports a higher bound.
- Deduplication is by queue state, so repeated observer callbacks, scrolling
  away and back, DOM mutations, and repeated pump passes cannot duplicate a
  request. A successful image is terminal for the page session; an errored
  image is terminal for automatic queueing (no retry storm) but can be retried
  by an explicit Alt+Click.
- Detached and ineligible images are skipped at both enqueue and dequeue time
  without holding a worker slot. `forget()` invalidates in-flight work when an
  image's source changes, and `reset()` (used when the translator is disabled)
  cannot leave counters negative or above the bound.
- The successful API v1 result is stored per image (`{status, result}`) for
  Phase 3.5 to consume; no coordinates are transformed and no overlays are
  rendered yet.
- Automatic results reuse the Phase 3.3 debug card in a collapsed `<details>`
  form; Alt+Click keeps the full card. Queue events (`observed`, `queued`,
  `processing`, `completed`, `failed`, `skipped`, `reused`) are logged with
  state, manual flag, reason, and request IDs only — never image bytes, OCR
  text, or translated dialogue.
- Failures (image fetch, timeout, backend offline, HTTP/API errors, malformed
  responses) release the worker slot and never block following images. There
  are no automatic retries.
- Coverage lives in `tests/extension/` and runs on Node's built-in test runner
  with a stubbed translation client: queue lifecycle, deduplication, bounded
  concurrency, failure isolation, observer registration, viewport queueing,
  dynamic/lazy-loaded images, detached images, and Alt+Click interaction.

### Auto-mode OCR reader availability (backend fix during 3.4 verification)

Auto mode previously resolved to every configured language and initialized each
reader eagerly, so a missing Korean `PP-OCRv5_server_det` local model aborted an
otherwise valid Japanese request with a `FileNotFoundError` and a generic 500.

- `backend/ocr.py` gained `is_reader_available(language)` (filesystem only, no
  reader construction, no download) and `OCREngine.available_auto_languages()`.
- `source_language=auto` now uses the readers whose local model files are
  complete and skips the rest, logging which readers were skipped. The existing
  confidence-weighted dominant-language logic is unchanged.
- An explicit `source_language` keeps its strict setup error, and a
  `FileNotFoundError` raised while initializing an auto-mode reader is skipped
  rather than failing the request. Unrelated inference errors (`TypeError`,
  `RuntimeError`, `ValueError`) are still never swallowed.
- Zero available readers raises `OCRSetupError`, which `backend/main.py` maps to
  a controlled `503 OCR_READERS_UNAVAILABLE` response instead of a generic 500;
  local model paths stay in the server log.
- `GET /ready` adds `ocr_languages` (the readers auto mode will use), computed
  without initializing anything.
- Regression coverage is in `tests/test_phase3_ocr_auto.py` (12 tests).
- Real local verification: with only `ja`/`zh`/`zh-Hant` installed, a real
  `POST /translate` with `source_language=auto` returned HTTP 200, API v1,
  resolved source `ja`, and two translated regions instead of the previous 500.
  The Korean reader (`PP-OCRv5_server_det` + `korean_PP-OCRv5_mobile_rec`) was
  installed locally on 2026-10-01, so `/ready` now reports all four languages and
  the opt-in Korean explicit/auto integration checks pass.
- Caveat now that Korean runs in auto: the Korean recognizer also runs on
  non-Korean pages and can contribute a low-confidence region carrying a
  Korean-labelled translation (observed on a Japanese sample). Use an explicit
  source language when the page language is known; the global confidence
  threshold was deliberately left unchanged here.

### Milestone 3.5 — On-image overlay renderer [~]

Phase 3.5 renders translated regions over the original comic image. It is
browser rendering only: no OCR/translation is repeated, and the bitmap is never
modified (no canvas, no inpainting).

- `extension/lib/overlay-renderer.js` owns creation, coordinate mapping,
  resize handling, and cleanup. Networking and queue logic stay in
  `content.js` / `translation-queue.js`.
- Anchoring: one `position: absolute` layer inserted as a sibling immediately
  after the image, so it shares the image's containing block and scrolls with
  the page without per-scroll measurement. Page layout is never modified (no
  wrapper elements).
- Coordinate mapping scales the API's original-image `bbox` against the
  rectangle where the browser draws the bitmap: the element's content box plus
  `object-fit` handling for `fill`, `contain`, `cover`, `none`, and
  `scale-down`. `cover`/`none` cropping is clipped to the visible element box,
  and a region that is entirely cropped is skipped rather than misplaced.
- Bounds: non-finite, negative, zero-size, reversed, or out-of-range coordinates
  and malformed regions are skipped, never rendered outside the image.
- `ResizeObserver` repositions existing overlays when the image changes size;
  there is no `requestAnimationFrame` measurement loop and no retranslation.
- Fallback decision: regions with `translation_status: "fallback"` (untranslated
  original text) are **not** drawn over the image; the collapsed debug card still
  reports them so the failure stays visible.
- Lifecycle: overlays are created only after a validated success, one layer per
  image (repeated observer events and Alt+Click reuse it), a source change
  removes the stale overlay before rediscovery, removing the image removes its
  overlay, resize observation, and debug card, and disabling the translator
  removes overlays immediately. Completed results are kept across a
  disable/enable cycle (`translationQueue.reset({ keepResults: true })`), so
  re-enabling restores overlays without retranslating.
- Text safety: translated text is inserted with `textContent` only.
- The popup gained a **Show translations on image** switch (default on) that
  hides or restores overlays without retranslating. The Phase 3.3 debug card is
  kept but always collapsed so it is not the final reading experience.
- Coverage: 16 renderer tests plus content-script integration tests in
  `tests/extension/`.

### Milestone 3.6 — Translation feed and chapter fixture [~]

Phase 3.6 adds a secondary reading mode over the same per-image results the
overlay uses, plus a fixture big enough to exercise it.

- `extension/lib/translation-feed.js` owns the panel: shell creation,
  entry insert/update, reading order, active highlighting, and cleanup. It never
  performs OCR, translation, or fetching, and it never changes page layout (a
  `position: fixed` panel with its own styles, not a wrapper around the reader).
- Reading order is DOM order (live `document.images` index), so images that
  finish out of order still read in page order; an image inserted between two
  existing ones takes the middle position. Region order stays the backend order.
- One entry per image, deduplicated through a `Map` keyed by the image element;
  repeated completions, Alt+Click, re-entry, or a retry update the same entry.
  Entries are created whether or not the panel is open, and opening later shows
  everything already translated.
- Entry content is user-facing only: index, language pair, region summary, and
  each region's original and translated text. Request IDs, timings, bounding
  boxes, and model names are deliberately excluded.
- Clicking an entry header calls `image.scrollIntoView({behavior: "smooth",
  block: "center"})` and never retranslates. There is no feed auto-scroll, so
  there is no scroll feedback loop.
- `fallback` regions are marked "Translation unavailable — showing original
  text" rather than presented as English; failed images get a compact
  "Translation unavailable" entry with no backend error text, which a later
  manual success replaces in place.
- Prerequisite repair: source-language and backend-URL changes now invalidate
  overlays, feed entries, and stored per-image results together
  (`invalidateTranslations`), so the two views cannot diverge and images become
  eligible again under the new identity.
- `dev/test-site/` was expanded into a chapter-like fixture: nine candidate comic
  images across Japanese/Chinese/Korean sections, a duplicate-source case, a
  responsive case, a narrow-display case, an explicit lazy-source replacement,
  an intentionally broken image, a tiny raster, the existing SVG negatives, the
  hidden image, and below-threshold real crops as documented negatives.
- Coverage: 18 feed tests, 10 content-script feed integration tests, and a static
  fixture inventory test (86 extension tests total).
- Contract repair found while checking the pinned environment: an explicitly
  requested language whose local model files are missing used to surface as a
  generic `500`. It now raises `OCRSetupError` and returns
  `503 OCR_READERS_UNAVAILABLE`, so a missing model set is distinguishable from a
  server fault. The detail stays in the server log.

### Auto-mode optimization and final verification pass

Two measured problems in auto mode were fixed after Phase 3.6:

- **Redundant OCR passes.** `ja`, `zh`, and `zh-Hant` all resolve to the same
  `PP-OCRv6` model files, so auto ran that model set three times for identical
  text. `_reader_model_signature()` groups languages by the local model set they
  would load and auto now runs each distinct set once. Measured with the cache
  disabled on a Chinese sample: wall time 49.6 s → 15.0 s, OCR 33.4 s → 12.6 s.
- **Wrong language identity.** Because the shared recognizer was labelled with
  its reader key, auto reported `source_language: ja` for a Chinese page and
  translated it with the Japanese model. Regions are now labelled from the script
  of the recognized text (Hangul → `ko`, kana → `ja`, Han → `zh`), and
  script-less lines take the page's dominant language so short misreads cannot
  outvote real text. A Japanese sample that previously resolved to `ko` (the
  Korean reader's junk fragment outvoted the Japanese text) now resolves to `ja`.
  Explicit source languages are never relabelled.

Verification of this pass: `pytest` 102 passed / 15 skipped, extension tests 86
passed, `compileall` clean, `git diff --check` clean, and all 13 opt-in
real-model integration tests pass (run per group, see
[`../README.md`](../README.md) known gaps for the native PaddleX fault that
prevents a single-process run on this machine).

Phase status: **3.3 COMPLETE — MANUAL VERIFICATION PASSED** ·
**3.4 COMPLETE — MANUAL VERIFICATION PASSED** ·
**3.5 COMPLETE — MANUAL VERIFICATION PASSED** ·
**3.6 COMPLETE — MANUAL VERIFICATION PASSED** (all recorded 2026-10-01).
Phase 3.7 (reliability and polish) was planned at this point; it is built since (see the status block).

### Environment upgrade and auto-merge fixes (2026-12-02)

Done before Phase 3.7, per [`../prompt.md`](BRIEF.md) Parts A and B:

- [x] `.venv` moved to Python 3.13.15 with PaddleOCR 3.7.0 / PaddlePaddle 3.3.1;
  Python 3.14 is blocked because PaddlePaddle has no Windows 3.14 wheel.
  Requirements are pinned and `pip check` is clean. Korean now works from the
  project venv.
- [x] The single-process integration crash is gone: 13/13 pass in one process.
- [x] Auto mode no longer lets a wrong-language reader replace or add junk regions
  (script-aware duplicate ranking, a 0.5 floor for foreign-script regions,
  weighted page language, kanji-only text takes the page language). Verified on
  26 recorded samples and on the live server; explicit mode is unchanged.
- [x] The PaddleOCR 2.x code path is removed (A.4); an older install fails with a
  controlled setup error.
- [x] Speed: oneDNN does not work on PaddlePaddle 3.3.1 and extra threads do not
  help; an opt-in `ACT_OCR_PROFILE=fast` (PP-OCRv6 small, PP-OCRv5 mobile
  detection for Korean) is 2.3-4.6x faster end to end with some accuracy loss.
  `accurate` remains the default.

Details and evidence: [`HANDOFF.md`](ENGINEERING_LOG.md).

### Phase 3.7 progress (2026-12-02)

Built and covered by automated tests (293 extension tests, 184 backend tests);
**not yet verified in a browser by the owner** — the manual checklist is in
[`../dev/test-site/README.md`](../../README.md), "Phase 3.7 checks".

- [x] **C.1 Failure handling.** An unreachable backend pauses the queue instead of
  failing every image; the image keeps its place and the queue polls `/health`
  with exponential backoff (2 s doubling to 30 s) and resumes by itself. Errors
  are categorized (offline, timeout, OCR language not installed, image
  unreadable, backend error, unexpected response, settings) with short messages
  that never contain backend text, request IDs or paths. A per-image badge shows
  translating / waiting / failed (with **Retry**) / no text found, and the popup
  shows the page's queue counts. Fixed on the way: a failed image never got its
  feed placeholder through the content script.
- [x] **C.2 Settings (partly).** The popup greys out languages the backend has no
  OCR models for (from `/ready`), explains an unusable saved choice, and validates
  corrupted stored settings (tested). Settings already applied live.
- [x] **C.3 Real-site support (built, unverified in a browser).** The popup's
  **This site** card enables the extension per site. It scans the open page for the
  image servers its comic pages come from, asks the browser once for exactly those
  origins (`optional_host_permissions`), then registers the content scripts for that
  site only (`scripting.registerContentScripts`, persistent) and injects them into
  the open tab. Nothing runs anywhere else: the manifest still matches only the
  test fixture, and a test enforces it. Images on the page's own origin are read by
  the page as before; images on another origin (a CDN) are fetched by the service
  worker, which refuses anything outside the site's enabled origins, sends no cookies
  and returns no URL or error text. A site can be removed (permissions no other site
  uses are given back) and widened with **Update image servers**; registrations are
  repaired at start-up. Known limits: hotlink-protected CDNs that require a `Referer`
  will refuse the worker's request; images inside iframes are not handled; the
  browser prompt cannot be tested without a browser.
- [x] **C.4 Developer UI.** The debug card and the orange candidate outlines are
  off by default behind **Developer options → Developer mode**.
- [x] **C.5 Accessibility.** Feed: Escape closes it, focus moves in on open and back
  to the toggle on close, smooth scrolling honours reduced motion, visible focus
  rings on every added control, badge is a polite live region. Contrast of overlay,
  badge and feed text is verified at ≥ 4.5:1 from the real CSS values.
  Translations remain available to screen readers through the feed (the overlay
  layer is `aria-hidden` on purpose so every region is not announced twice).
- [~] **C.6 Cheap performance.** Done: hidden images are skipped without a request.
  Not done: the image still travels as base64 through `runtime.sendMessage`
  (Chrome cannot send a Blob through it); cache hits on reload already return in
  about 40 ms on the backend.
- [~] **C.7 Browser compatibility.** `minimum_chrome_version` is now 96 (persistent
  registered scripts). Not done: loading it in Chrome and Edge, and the version bump
  to 0.2.0.
- [x] **Fast mode in the UI.** A popup switch sends `ocr_profile` per request; the
  backend keeps both model sets side by side, caches them separately, and `/ready`
  reports which languages each profile has so the switch and the language list reflect
  it. See the accuracy caveat in [`PERFORMANCE.md`](PERFORMANCE.md).
- [x] **Wrong-reader junk (leftover from the auto-merge work).** Weak letter/digit
  fragments from the reader that does not own the page are dropped (23 survivors on
  the 26 samples became 7, all punctuation).
- Also fixed: the overlay layer had no `top`/`left`, so it only landed correctly in
  flex/grid containers; found by reading the CSS, **not yet confirmed on a real
  page**.

### Phase 3.4–3.6 manual verification record

The project owner ran the Phase 3.4, 3.5, and 3.6 checks in
[`../dev/test-site/README.md`](../../README.md) in Chromium with the
unpacked extension loaded and reported no issues (2026-10-01): progressive
translation as images approach the viewport, overlays drawn over the source
regions and following the image on resize, the feed panel listing translated
images in page order, feed navigation and highlighting, and no retranslation on
repeat scroll or Alt+Click. Automated coverage for the same behaviour: 86
extension tests, 102 backend tests, and 13 opt-in real-model integration tests.

## Project trajectory

```text
Phase 1   — Core OCR + translation prototype          [x]
Phase 2   — Comic processing pipeline                 [x]
Phase 2.5 — Backend hardening                         [x]
Phase 3   — Chromium extension MVP                    [~]
            3.1 Extension shell + backend connection   [x]
            3.2 Comic image discovery                  [x]
            3.3 First image → backend integration      [x]
            3.4 Lazy translation queue                 [x]
            3.5 Overlay renderer                       [x]
            3.6 Translation feed                       [x]
            3.7 Reliability / performance / polish     [~] in progress (C.1-C.5 built, owner browser check pending; C.7 open)
Phase 4   — Advanced reading quality                  [~] in progress (4.1-4.7 built; owner browser check pending)
Phase 5   — Release v1.0.0 on GitHub (re-planned 2026-12-03) [ ] planned
```

```text
PHASE 3   "It works as a browser extension."
              ↓
PHASE 4   "It reads and looks like a genuinely good comic translation experience."
              ↓
PHASE 5   "Anyone can install it and use it without being a developer."
```

Milestone detail for Phase 4 and Phase 5 follows. Phase 4.1-4.3 are built (see their
progress notes below); 4.4 onward and all of Phase 5 are **planned only**, and this document
does not commit to any implementation that has not been chosen and benchmarked.

## Phase 4 — Advanced Reading Quality [ ]

The purpose of Phase 4 is not to add more features. It is to improve how well
translated comics are understood, how naturally translations are placed, how
smoothly chapters are processed, and how close the result feels to a proper
translated manga/manhwa reader.

It builds on the stable Phase 3 path —

```text
discover image → lazy queue → OCR → translate → result → overlay → feed
```

— and improves the **quality** of that experience rather than its shape.

### Milestone 4.1 — Smart Typesetting [~]

- **Solves:** the translated line is drawn into the OCR box with one fixed style,
  so longer English overflows or clips and sits unevenly inside the bubble.
- **Planned:** treat the OCR region as an available text area and fit the text
  into it — adaptive font sizing with minimum/maximum bounds, line wrapping,
  centering and vertical alignment, padding, expansion when English is longer
  than the source text, keeping text inside the image, avoiding overlap between
  neighbouring regions, narrow-bubble and long-translation handling, better
  contrast and readability, and configurable overlay styling.
- **Out of scope:** image inpainting, replacing source artwork, manual per-page
  layout tools. 4.1 stays DOM/browser rendering and must not require inpainting.
- **Next:** 4.2, which provides a better available area to typeset into.

**4.1 progress (2026-12-02): built and tested, not yet verified in a browser.**

- [x] `extension/lib/typesetting.js`: a pure layout engine. For each region it picks
  the box, font size and line breaks. Rules, each covered by tests: the box only grows
  and always contains the source box; growth stays inside the visible image and under
  caps; lines are wrapped by measurement (so text cannot overflow what is drawn) and
  words are kept whole unless nothing else fits; boxes avoid their neighbours and the
  original boxes of regions not yet placed, growing to whichever side is free; the font
  never exceeds a size derived from the source glyph and never drops under 11 px; text
  that does not fit gets a relaxed second attempt (never more than 35% of the image)
  and is truncated with an ellipsis only after that.
- [x] Integrated into the overlay renderer (`white-space: pre` on pre-broken lines,
  canvas measurement with the overlay's own font, 4% width safety margin). With the
  module missing, or **Fit text to the page** switched off in the popup, the old
  behaviour is unchanged. Switching redraws from stored results without a request.
- [x] Measured on the 71 real grouped regions from the 26 sample pages, with an English
  line 2.5x the source length: the old layout leaves the text taller than its box for
  79% of regions and a word wider than its box for 31%; the engine leaves 0 overflowing,
  grows 76% of boxes (median 1.5x area, max 15x), keeps the font at 16.8 px on average
  (never under 11), and flags 13% as overlapping a neighbour. 10 of 71 are truncated, but
  the sample "pages" are tight crops with little room to grow, so that figure is
  pessimistic for full pages. The English lengths are synthetic (no model ran).
- [ ] **Not verified in a browser:** that the canvas measurement matches what Chromium
  draws (the 4% margin is a guess), and that the result looks right on real pages.
- [ ] Not done from the 4.1 list: configurable overlay colours/opacity, and per-region
  style adaptation (these need 4.2's bubble detection to be meaningful).

### Milestone 4.2 — Speech Bubble / Text Area Detection [~]

- **Solves:** OCR bounding boxes hug the glyphs, so the renderer has far less
  room than the bubble actually offers — and English usually needs more space
  than Japanese, Korean, or Chinese source text.
- **Planned:** from an OCR region, identify the surrounding speech bubble or text
  area and typeset inside it. Techniques to investigate first, simplest first:
  thresholding, contour detection, connected components, white-region detection,
  shape analysis, classical OpenCV/Pillow processing. A machine-learning detector
  is evaluated only if classical methods prove insufficient.
- **Out of scope:** mandating a heavyweight ML detector at this stage, and
  inpainting.
- **Next:** 4.3 (built, below).

**4.2 progress (2026-12-03): built and tested; not yet verified in a browser.**

- [x] `backend/bubbles.py`: classical, colour-agnostic detection of the area around each
  OCR box (ring colour, Lab flood fill that follows gradients, leak and open-background
  rejection with progressively larger search windows, largest inscribed rectangle).
  Failure is always `None`, so callers keep their previous behaviour. Switch:
  `ACT_BUBBLE_DETECTION` (default on).
- [x] **Bubble-aware grouping.** The old grouping merged text by vertical position alone,
  so on manga pages text from different bubbles became one region (page `122412`: 12 lines
  in 1 region; `122810`: 37 lines in 6). Lines that share a bubble are now grouped by
  bubble; lines with no bubble keep the old rule. Measured on the 213 real OCR lines of the
  26 sample pages: 71 regions became 112, regions wider than 60% of the page fell from 32
  to 15, and 66 regions carry an area. Korean captions now group as one sentence.
- [x] API: additive `regions[].bubble` (`{x1,y1,x2,y2}` or `null`), part of the cache
  (pipeline version 5). The extension validates it (a malformed or non-containing one is
  dropped, never an error) and the typesetter treats it as the available space: the box may
  grow up to the whole area; if the text does not fit there it falls back to 4.1's rules.
- [x] Found by looking at real output and fixed: a neighbouring column in the same bubble
  was not recognised because its centre pixel is usually a glyph (the two columns of one
  bubble were translated separately); a bubble much bigger than a short word was rejected
  as "open" (now retried with larger windows); OCR boxes a pixel too tight made the ring
  look non-uniform (the ring now starts 2 px away).
- [x] **Translation was the real cause of the slowest pages.** Junk fragments made the model
  babble to its 512-token limit and held its whole batch: a dense page spent 90 s translating
  23 characters into 573. Output is now capped relative to the input and batched by length;
  degenerate repetition is reported as a fallback. On the real model with the real slow
  texts: 39.2 s to 11.5 s (3.4x), the four legitimate translations identical. End to end on
  the dense sample page the translation stage went from 114 s to 9.6 s.
- [ ] **Not verified in a browser** (how the in-bubble layout looks on real pages).
- [ ] **Known limits, measured not hidden:** detection finds an area for about 60% of
  regions on the manga samples; big bubbles around short text, text on artwork and bubbles
  with broken outlines get none (the generic 4.1 layout applies). Lines with no bubble are
  still merged by vertical position, and a region that mixes real text with noise can come
  back as a fallback. Both belong to 4.3 (panels and reading order), not here. There is no
  ground truth: the evidence is synthetic scenes with known answers plus looking at the
  real pages, not an accuracy score.

### Milestone 4.3 — Panel Detection and Reading-Order Reconstruction [~]

- **Solves:** regions are ordered by geometry alone, which does not match how a
  page is actually read, so overlays and the feed can present text out of story
  order.
- **Planned:** a processing hierarchy of page → panels → bubbles/text areas →
  OCR regions → reading order; panel detection, bubble and text-region grouping,
  reading-order heuristics, layout graphs, language-aware ordering (Japanese
  manga right-to-left and top-to-bottom, webtoon/manhwa vertical progression),
  and using the reconstructed order in both the overlay and the translation feed.
- **Out of scope:** defining a final algorithm. This milestone is exploratory
  until it has been measured against real pages.
- **Next:** 4.4.

**4.3 progress (2026-12-03): built and tested; not yet verified in a browser.**

- [x] `backend/layout.py`: `order_boxes` (XY-cut, RTL for vertical columns), `detect_panels`
  (recursive XY-cut over an ink mask; white gutters then black; size gates so crops are one
  panel), `order_page`. Regions come back in reading order with `regions[].panel` and a
  top-level `layout` (see `docs/API.md`). Cache pipeline version 7.
- [x] Fixed: line order inside a region (left-edge sort broke centred captions and vertical
  columns), and the proximity fallback merging lines far apart sideways (new
  `text_group_max_gap_factor`).
- [x] Tests: layout and layout-pipeline backend tests (synthetic pages with known panels,
  property tests: order is a permutation, deterministic, never raises) and extension tests;
  331 backend / 377 extension passing, 15/15 real-model integration passing.
- [ ] **Not verified in a browser.**
- [ ] **Known limits, measured not hidden.** Panel detection works on clean white-gutter
  pages (122754: 5 panels, 122757: 3, 122805: 2) and **fails safe to one panel** on pages with
  black bands or non-white gutters (122747, 122810), where ordering reduces to the XY-cut of
  the regions. Borderless or overlapping panels are not found. `panels` can over-split a
  large text-only crop, so treat it as a hint. Ordering inside a panel is geometric: noise on
  artwork can be read before real dialogue. Two columns of one bubble with no detectable
  bubble (`お湯を…` beside `ちょうど沸騰した`) are two regions, adjacent in order. The reading
  direction is a page-level guess from the dominant language. No ground truth: evidence is
  synthetic scenes plus looking at real pages.

### Milestone 4.4 — Chapter / Session Architecture [~]

- **Solves:** work is per image, so a chapter has no shared state: progress is
  lost on reload, images can be processed again, and cache reuse is incidental.
- **Planned:** a chapter/session model holding ordered images, processed and
  unprocessed state, translation results, source/target languages, image hashes
  and cache identities, progress, failures, session lifecycle, and
  revisit/reload behaviour — with chapter navigation, progress persistence, and
  better cache reuse as the visible benefits.
- **Out of scope:** accounts, cloud sync, server-side chapter storage. This
  builds on the existing backend SQLite cache and extension session state rather
  than replacing them.
- **Next:** 4.5.

**4.4 progress (2026-12-03): built and tested; not yet verified in a browser.**

- [x] `extension/lib/chapter-store.js`: chapter identity, one storage record per chapter
  (image addresses in page order, status, furthest page; no translations), 50-chapter limit.
- [x] Queue priorities: visible, then resumed, then read-ahead; waiting work is promoted when
  the reader reaches it. "Translate ahead" (default 2) and "Remember chapters" settings,
  popup progress, "Retry failed", "Forget this chapter", "Clear all chapter data".
- [x] Reload resumes pages finished on an earlier visit with the same language and OCR mode,
  and stops resuming at the first answer that was not a cache hit.
- [x] D1: results whose only fallbacks are rejected babble are now cached.
- [x] `scripts/eval_samples.py` snapshots and compares the sample pages.
- [x] Tests: 357 backend / 429 extension passing, 15/15 real-model integration; sample output
  identical before and after (26 pages, 132 regions).
- [ ] **Not verified in a browser** (checks 45-53).
- [ ] **Known limits:** read-ahead covers only images the site has already loaded (lazy
  readers limit it); sites whose image addresses change on every load, beyond the common
  signing parameters that are ignored, will not resume; an in-flight page is never
  interrupted, so after a long jump the reader can wait for one page; "furthest page" counts
  pages that came within the preload margin, not strictly on screen.

### Milestone 4.5 — Advanced Performance Optimization [~]

- **Solves:** CPU-only inference makes a realistic chapter slow, and work is
  repeated unnecessarily (preprocessing, one translation call per region, cold
  model loads).
- **Planned evaluation areas:** OCR preprocessing optimization, translation
  batching across OCR regions, persistent warm models, CPU/GPU execution options,
  model quantization, ONNX or other runtime options, parallel preprocessing, a
  cheaper auto-language mode, image-preprocessing reuse, and chapter-level
  scheduling.
- **Out of scope:** committing to ONNX, quantization, GPU inference, or another
  runtime. These are candidates; any optimization must be benchmarked before
  adoption. Performance documentation keeps reporting cold request, warm
  request, cache hit, auto mode, and explicit language separately.
- **Next:** 4.6.

**4.5 progress (2026-12-03): built and measured; not yet verified in a browser.**

- [x] Chapter benchmark (`scripts/benchmark.py --chapter`), before and after, in
  [`PERFORMANCE.md`](PERFORMANCE.md).
- [x] oneDNN OCR on PaddlePaddle 3.2.2: median later page 8.2 s to 4.5 s (Japanese,
  accurate), 12.7 s to 5.3 s (auto); output unchanged on all 26 samples.
- [x] oneDNN shape cache limited to 1; off switch `ACT_OCR_ONEDNN`; automatic fallback.
- [x] Translation settings measured; none adopted (beam width moves to 4.6).
- [ ] **Not verified in a browser** (checks 54-56).
- [ ] **Known limits:** dense pages still take up to 14-18 s, mostly translation; the first
  page after a backend start takes 13-18 s; peak memory about 2-2.7 GB; full-size pages and
  concurrent requests were not measured.

### Milestone 4.6 — Context-Aware Local Translation [~]

- **Solves:** each region is translated in isolation, so pronouns, sentences split
  across bubbles, names, honorifics, and repeated terms drift between bubbles.
- **Planned experiments:** translating with limited nearby context (previous
  bubble → current bubble → next bubble, or the previous N regions), consistent
  character terminology, and better handling of punctuation and sentence
  continuation across bubbles.
- **Out of scope:** cloud or paid translation APIs, and rewriting the rest of the
  pipeline. Local-first is a hard constraint, and no specific model change is
  promised at this stage.
- **Added 2026-12-03 (owner decision D2):** MarianMT was a stopgap, never compared. 4.6
  starts with a proper comparison of local Hugging Face candidates on a reviewed reference set
  (chrF++, COMET, blind owner review, CPU cost, license). A model is adopted per language only
  on a clear win under a permissive license. Plan: `prompt.md` §5; report:
  `docs/TRANSLATION_MODELS.md`.
- **Next:** 4.7.

**4.6 progress (2026-12-04): built and measured; not yet verified in a browser.**

- [x] Model comparison: no candidate cleared the bar; MarianMT stays
  ([`TRANSLATION_MODELS.md`](TRANSLATION_MODELS.md)). Comparison closed, tool removed.
- [x] 4 beams instead of 6 (`ACT_TRANSLATION_BEAMS`).
- [x] Glossary for names and terms (popup, `glossary` request field).
- [ ] Sentence continuation: measured, **not built** (joining hurt ja; the trigger rule
  would be right for 15 of 83 joins on the samples).
- **Next:** 4.7.

### Milestone 4.7 — Native-Looking Comic Rendering / Text Cleanup [~]

- **Solves:** English is drawn on top of the source text, so both remain visible
  and the page reads as an annotation rather than a translated comic.
- **Planned:** detect text/bubble → remove or mask the source text → reconstruct
  the background → render the translation. Start with simple cases (a plain white
  speech bubble cleared and re-drawn cleanly) and only later investigate complex
  backgrounds. Candidate techniques: solid-colour cleanup, local background
  estimation, classical inpainting, and optionally ML-based inpainting.
- **Out of scope:** generative/AI inpainting as a requirement.
- **Next:** Phase 4 completion review.

**4.7 progress (2026-12-04): built; not yet verified in a browser.**

- [x] `regions[].bubble_fill` (flat colour or null), `CACHE_PIPELINE_VERSION` 9.
- [x] Extension patch under the English, popup switch "Clean bubbles".
- [x] Fixed on the way: a narrow bubble no longer splits words into letter fragments when a
  normal box can keep them whole.
- Reach on the 26 samples, drawn at twice their size: Korean 4 of 4 regions clean, Chinese 4
  of 12, Japanese 11 of 116 (2 of 116 at original size).
- [ ] Later: better Japanese reach (furigana and tight OCR boxes refuse the colour or leave
  no room; bubbles split into overlapping regions). Needs better bubble detection and
  grouping (4.2). Also inpainting for text on artwork.
- **Next:** the owner's browser check of 4.1-4.7 (checks 27-66).

**Popup redesign (2026-12-04, owner's design): built; not yet verified in a browser.** New
popup in light and dark with a switch, logo as extension icon, feed redesigned to match,
matching badges (checks 67-75). To decide before the release: wire up or remove "Preferred display", which nothing
reads yet.

### Phase 4 order

```text
4.1 Smart Typesetting
        ↓
4.2 Bubble / Text Area Detection
        ↓
4.3 Panel + Reading Order
        ↓
4.4 Chapter / Session Architecture
        ↓
4.5 Advanced Performance
        ↓
4.6 Context-Aware Translation
        ↓
4.7 Native-Looking Rendering
```

This is the intended dependency order, not a claim that the milestones are
independent: 4.4 and 4.5 may partially overlap earlier milestones when real
performance findings require it.

### What "Phase 4 complete" means [ ]

Phase 4 is complete when the extension reliably provides an advanced reading
experience in which:

```text
comic images are detected
        ↓
translations occur progressively
        ↓
text regions are grouped and order-aware
        ↓
translations use useful surrounding layout
        ↓
English is typeset intelligently
        ↓
chapter state is preserved and reused
        ↓
performance is acceptable on realistic chapters
        ↓
local translation can use limited dialogue context
        ↓
source text can be cleanly replaced or visually suppressed in supported cases
```

This does **not** mean the product is ready for arbitrary users. That is Phase 5.

### What Phase 4 is not

Phase 4 is not cloud hosting, comic distribution, content hosting, an account
system, a social platform, DRM bypass, an automated scraping service, or a
commercial translation-API dependency. The project remains a user-side comic
translation tool.

### Local-first principle

```text
local OCR · local translation · local cache · local image processing
```

No paid or cloud provider becomes mandatory in Phase 4 or Phase 5. Optional
external providers may remain a possible future extension only when a user
explicitly configures them, and they are not part of the Phase 4 core plan.

## Phase 5 — Release v1.0.0 on GitHub [~]

**Re-planned 2026-12-03 by the project owner.** Phase 5 is a release, not a product
programme. The project is open source with **no cost to the owner**, so the earlier
ten-milestone plan (packaged executable, companion app, model manager, auto-updates, store
distribution, formal audit, broad compatibility matrix) is replaced. Full plan: `prompt.md` §8.

**Goal:** a person who is not the developer can install it on Windows, use it and uninstall
it by following one page of instructions.

*Preparation done 2026-12-04, before the release work starts:* README rewritten with install
and run steps, unused files moved to `archive/`, an OCR model download script added, two
first-install faults fixed (`docs/HANDOFF.md`, "Preparing for Phase 5").

- **5.1 Freeze and clean up:** version 1.0.0, debug UI behind a setting, permissions review,
  `PRIVACY.md`, `THIRD_PARTY_LICENSES.md` (including the downloaded models' licenses).
- **5.2 One-click setup (Windows):** `setup.bat` uses `uv` to fetch Python 3.13 and create the
  environment, downloads models once, runs a self-test; `start-backend.bat`; optional Startup
  shortcut; `uninstall.bat`. Requests still never download models.
- **5.3 Documentation:** `INSTALL.md`, `docs/SETUP_DETAILS.md` (every step also doable by
  hand), `TROUBLESHOOTING.md`, a short README and `CONTRIBUTING.md`.
- **5.4 Release:** clean-machine test following only `INSTALL.md`, Edge once, all suites green,
  tag `v1.0.0`, GitHub Release with the extension zip (installed with "Load unpacked").

**Decisions (2026-12-03):** no Chrome Web Store (paid); no paid code signing; no installer
`.exe`; GitHub Releases only; `uv` for Python, with full documentation.

**State on 2026-12-05 (release 1.0.0).** The comic screenshots are no longer tracked; the
test page and real-model tests use Pepper&Carrot pages (CC BY 4.0). In fresh GitHub-like
copies, with an empty user profile, both `setup.bat` and the README's typed commands
installed and translated, `start-backend.bat` and `uninstall.bat` behaved as documented, and
the extension translated a chosen picture in headless Microsoft Edge. Backend 461 passed /
15 skipped, extension 490, integration 15. Still open from 5.4: a person following
`INSTALL.md` on a clean Windows account or computer, and using the extension in Edge.

**Candidate after 1.0 (owner, 2026-12-05):** more source languages; the list is in the
README, "Future scope".

**Later, not planned:** store listings, signed installer, tray/companion app, automatic
updates, model manager UI, macOS/Linux scripts, broad site-compatibility matrix.

**State on 2026-12-04 (not released).** 5.1 done: version 1.0.0, the unused "Preferred
display" setting removed, privacy and licence files. 5.2 built: `setup.bat`,
`start-backend.bat`, `uninstall.bat`; setup steps 1-4 ran in a copy with an empty user
profile, its self-test run was stopped by low memory, and the start and uninstall scripts
have not been run. 5.3 done. 5.4 open: those runs, a clean machine, Edge, the tag and the
GitHub Release. Details: `docs/HANDOFF.md`, "Phase 5".

### What "Phase 5 complete" means [ ]

Someone who is not the developer downloads the release, runs `setup.bat`, loads the
extension, opens a comic page and gets translations, with clear errors when something is
missing, and can uninstall it cleanly, without reading code or typing commands beyond what
`INSTALL.md` shows.

## Phase 6 — 1.1: Docker as an extra option [~]

**Progress 2026-12-06:** 6.1 passed. 6.2 to 6.4 are partly done: everything that needs no
models. The setup run, real-model tests, output comparison, speed and memory, translating
without a network, the browser check and the fresh copy were **deferred** for lack of free
memory. Details: the engineering log, "Phase 6".

**Planned 2026-12-05 on the owner's request; nothing is built.** A user chooses one of three
equal ways to run the server: the `.bat` files, the typed commands, or Docker. The first two
stay as they are. The detailed brief, with draft files and checks, is
[`prompt.md`](../../prompt.md). The extension is installed with **Load unpacked** in all three.

**Intended use** (not working yet):

```powershell
docker compose run --rm setup     # once: download the models, run the self-test
docker compose up -d              # start the server
docker compose down               # stop it
docker compose --profile setup --profile testpage down --volumes --rmi all   # uninstall
```

**Proposed decisions** (change before 6.1 if wanted):

- The image is **built on the user's computer** from the source. No published image yet.
- `x86_64` only; Linux containers (Docker Desktop on Windows). A Linux host and macOS are
  not claimed until someone has tried them.
- Models and data live in named volumes, not in the image. Only the setup service downloads.
- `ACT_HOST=0.0.0.0` inside the container; the port is published as `127.0.0.1:8000` only.
- The Python package versions stay those of `requirements.txt`.

**Milestones:**

- **6.1 Image:** `Dockerfile` (Python 3.13 slim and the system libraries OpenCV and Paddle
  need), `.dockerignore`, PyTorch from its CPU-only package index.
- **6.2 Compose:** `compose.yaml` with the server and a one-time `setup` service, the two
  volumes, a health check, and an optional service for the test page.
- **6.3 Verification:** server tests and real-model tests inside the container; sample output
  compared with Windows and differences recorded; time and memory measured; the extension in
  a browser against the container; the port unreachable from another machine; no downloads
  while translating; uninstall leaves nothing behind.
- **6.4 Documents:** README "Option C", `INSTALL.md`, `SETUP_DETAILS.md`,
  `TROUBLESHOOTING.md`, `PRIVACY.md` (what setup contacts), `THIRD_PARTY_LICENSES.md`.
- **6.5 Release 1.1.0:** version, changelog, tag.

**Risks:** the app has never run on Linux; PaddlePaddle 3.2.2 publishes a Linux package for
Python 3.13, but speed, memory and output with oneDNN are unmeasured. PyTorch installed from
the ordinary index would add several GB of graphics card libraries. Docker Desktop is a
heavier requirement than `uv`, so it must not become the default.

## Phase transition rules

### Phase 3 → Phase 4

Phase 4 implementation does not begin until:

```text
3.7 reliability work finished
overlay ownership stable
lazy queue stable
feed stable
real Chromium verification complete
major Phase 3 regression tests passing
```

**Gate record (2026-12-02).** Phase 4 implementation started on the project owner's
instruction, with the gate met as follows:

- 3.7 reliability work finished: C.1-C.5 and C.3 built; version bumped to 0.2.0.
- Overlay, lazy queue and feed stable: covered by automated tests (351 extension tests)
  and the owner's report below.
- Real Chromium verification: the owner reported that the extension "worked" in the
  browser (2026-12-02). **They did not itemise which manual checks were run**, and Edge
  was not tested, so treat this as a summary report, not a signed-off checklist.
- Major regression tests passing: 184 backend tests, 351 extension tests, and the 15
  real-model integration tests in one process.

### Phase 4 → Phase 5

Product packaging does not begin until the advanced reader itself is stable.
Phase 4 completion establishes the feature and reading-quality foundation; Phase
5 then packages and releases it.

**Gate record (2026-12-04).** Phase 5 started on the project owner's instruction:

- The owner committed and pushed the work (`9d87ab3`) and, asked about browser checks
  27-75, reported "i did it". **The checks were not itemised**, no findings were reported,
  and Edge and real comic sites were not mentioned, so treat this as a summary report.
- Sample evaluation (26 pages, 132 regions, 2 fallbacks): no output change against the
  Phase 4.7 snapshot.
- Automated suites at the start of Phase 5: backend 420 passed / 15 skipped, extension 484,
  integration 15.

## Privacy and out of scope

- Keep OCR and translation inference local; do not add telemetry, accounts,
  cloud inference, or paid translation providers.
- Broader API tests and browser-extension implementation remain separate
  milestones above.
- Smart typesetting, speech-bubble/text-area detection, panel and reading-order
  reconstruction, and source-text cleanup are **planned** Phase 4 milestones
  (4.1–4.3, 4.7), not out-of-scope work.
- Hosted/cloud translation, cloud deployment, content hosting, and any account
  system remain out of scope.
