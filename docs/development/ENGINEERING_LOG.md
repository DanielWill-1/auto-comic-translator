# Project handoff

> **Paths in this document are as they were when written.** On 2026-12-04 the repository
> was reorganised; the table of moves is in [`HANDOFF.md`](../../HANDOFF.md).

Checkpoint: 2026-12-02

## Current state

- Phases 1, 2, and 2.5 are complete. Phase 3.1 (extension shell and backend
  connection), Phase 3.2 (comic image discovery), and Phase 3.3 (explicit
  Alt+Click translation round trip) are complete and manually verified. See
  [`ROADMAP.md`](ROADMAP.md) for the phase plan.
- **Phase 3.4 (lazy translation queue), 3.5 (overlay renderer), and 3.6
  (translation feed) are complete.** Each has automated coverage, and the project
  owner ran the browser checks in `dev/test-site/README.md` with no issues
  (recorded 2026-10-01).
- **Environment upgraded and two known issues fixed (2026-12-02).** `.venv` is
  now Python 3.13 with PaddleOCR 3.7, so the split environment is gone and
  Korean works from the project venv (see *Environment* below). The
  single-process integration crash no longer occurs. Auto mode no longer lets a
  wrong-language reader replace or add junk regions (see *Auto-mode merge*).
- **Phase 3.7 is in progress (2026-12-02).** C.1-C.5, Fast mode in the popup and
  per-site opt-in are built and covered by 293 extension tests and 184 backend
  tests, but **none of the extension work has been checked in a browser**; C.7
  (Chrome/Edge load check, version bump) is open. See *Phase 3.7 implementation*
  and *Per-site opt-in (C.3)* below and [`../prompt.md`](BRIEF.md), Part C.
- Phase 4 (advanced reading quality) and Phase 5 (productization and general
  release) are **planned only** — see [`ROADMAP.md`](ROADMAP.md). Do not begin
  either until the Phase 3 → Phase 4 gate in that document is met.

## Phase 6 — Docker, the part that needs no models (2026-12-06)

Added `Dockerfile`, `compose.yaml`, `.dockerignore`, LF rules in `.gitattributes`,
`tests/backend/test_docker.py` and the documents. The only backend change is the wording of
the failed self-test message. Docker 29.5.3, Compose 5.1.4, Docker Desktop on Windows 11; its
Linux VM had 5.8 GiB, and Windows under 1 GB free, so **no model was downloaded or loaded**.

| Check | Result |
|---|---|
| Image from a copy holding only the project's files | built, 4.5 minutes; 2.73 GB (packages 2.39 GB, system libraries 218 MB) |
| Packages | 101; no `nvidia-*`; `torch 2.15.0+cpu`; `pip check` clean |
| `torch`, `paddle`, `cv2`, `paddleocr` import, Torch first | yes (Paddle warns that `ccache` is absent) |
| User | `act`, uid 1000, can write `models/` and `data/` |
| Server tests in the container, project folder mounted read-only | 473 passed, 15 skipped; the same on Windows. Extension tests on Windows: 490 passed |
| `up -d` with empty volumes | healthy; `/ready` 503, not ready; about 270 MiB |
| Publication | `127.0.0.1:8000` only; this computer's LAN address refused |
| `down`, `up` | volumes and log kept |
| Test page service | page, script, stylesheet and a comic picture served on `127.0.0.1:8080` |
| Uninstall command | no container, volume, image or network left; the build cache stays |
| Port 8000 already taken | `up` fails with "ports are not available" |

Changed from the draft in `prompt.md`:

- `pull_policy: never`. Without it a first run tried to pull `auto-comic-translator:local`
  from Docker Hub and printed "pull access denied" before building. With it, `run` and `up`
  build a missing image without asking a registry (seen with Compose 5.1.4 only).
- An existing image is not rebuilt by `up`, so updating needs
  `docker compose run --rm --build setup` and then `up -d`, which replaces the container.
- Plain `docker compose down` leaves a running test page; `--profile testpage down` stops it.
- `docker compose --profile setup --profile testpage build` builds once per service, from
  cache after the first, under one image name. Left as it is.
- Docker's documentation now describes a per-user Docker Desktop install without
  administrator rights (turning WSL 2 on still needs them), unlike the brief.

Not run: `setup` with downloads, the self-test, `/ready` with models, real-model tests,
comparison with Windows output, speed and memory, oneDNN on Linux, a read-only `models`
mount, translating on an internal network, the browser, a fresh copy following only Option C.

## Phase 4.6 (2026-12-04)

- Translation models compared on a reference set (drafted by Claude, unreviewed); MarianMT
  stays. See [`TRANSLATION_MODELS.md`](TRANSLATION_MODELS.md).
- 4 beams instead of 6; `CACHE_PIPELINE_VERSION` is 8.
- Glossary: `backend/glossary.py`, `glossary` form field, popup box
  (`extension/lib/glossary-text.js`). The list reaches the translation engine through a
  context variable, like the OCR profile.
- Sentence continuation measured and not built.
- The comparison is closed: its tool, tests, `requirements-eval.txt` and downloads were
  deleted. Older mentions of them below are history.

## Phase 4.7 (2026-12-04)

- `bubble_fill_color` in `backend/bubbles.py`; patch drawing in
  `extension/lib/overlay-renderer.js` (`cleanRegion`); styles in `content.css`.
- A region is drawn clean only with a fill colour, English inside the bubble, and no meeting
  with another box or with untranslated text. All patches lie under all text.
- Checked by drawing the sample pages with the real extension files in headless Edge. That
  is not the extension running in a browser: checks 61-66 are still the owner's.
- Cost: about 3 ms per bubble region.

## Phase 5 checks and release (2026-12-05)

**Sample pictures.** `samples/` (comic screenshots that are not the project's to license) is
now ignored by git except its README; the files stay on the owner's computer and remain in
earlier commits. The test page and the real-model tests use pages from Pepper&Carrot by David
Revoy (CC BY 4.0), resized and cut into panels, with credits in
`tests/manual/comics/CREDITS.md`. The test page gained **Try your own pages**, a file picker
whose pictures are translated like any other.

**Checks.**

- Backend 461 passed / 15 skipped, extension 490, real-model integration 15 (two expected
  picture sizes had to follow the new pictures).
- Sample evaluation on the owner's 26 local pages: no output change; 103.6 s, against
  105 s after Phase 4.7. The earlier 345 s was a run short of memory.
- Fresh copy made with `git archive` (6 MB), empty user profile: `setup.bat` finished in
  4.1 minutes with all five steps; declining the `uv` install changed nothing; the sign-in
  shortcut was created. `start-backend.bat` was ready in 21 s and said so when already
  running; a first page took 14 s over HTTP. `uninstall.bat` refused while the server ran,
  kept everything on "n", and on "y" removed the environment, models, data and shortcut.
- Headless Microsoft Edge with the unpacked extension: a picture chosen on the test page
  (a `blob:` address) had 11 regions drawn on it about 24 s later, with no page errors.
- A second fresh copy ran the README's typed commands as written (see the handoff).

Under redirected output, Windows PowerShell shows `uv`'s ordinary messages as
`NativeCommandError` during setup step 2; a double-clicked window shows them as plain text.

## Repository reorganisation (2026-12-04)

One Python package (`backend/`, with `install/` and `devtools/`), PowerShell only in
`scripts/`, all tests under `tests/`, user documents in `docs/` and working documents in
`docs/development/`, samples in `samples/` (the `japanes` folder is now `japanese`). The
phase-named test files have descriptive names. `archive/` was removed; commit `9d87ab3`
holds it. The two handoff documents became one, `HANDOFF.md`, plus this log. A user-name
path in this log was replaced by `%USERPROFILE%`. Tests added: Python lives only in
`backend/` and `tests/`, and every module a `.ps1` starts exists.

Backend 459 passed / 15 skipped, extension 488 passed, integration tests collect (15) but
were not run (2.3 GB of memory free). `uninstall.bat` was run on a stand-in folder.

## Phase 5 (2026-12-04, not yet released)

- **5.1.** Version 1.0.0 (`APP_VERSION` and the manifest; a test keeps them equal). The
  "Preferred display" setting is removed; a stored value is ignored. Offline messages name
  `start-backend.bat`. The built-in test page stays (documented in `PRIVACY.md`).
- **5.2.** `setup.bat`, `start-backend.bat`, `uninstall.bat` with their `.ps1` files;
  `scripts/self_test.py` (own rendered pictures in `scripts/selftest/`),
  `scripts/run_backend.py` (log in `data/backend.log`), `scripts/build_release.py`. New OCR
  downloads go to `models/paddlex`, which the backend uses when present; translation
  downloads use a temporary cache inside `models/` and skip installed models.
- **5.3.** `INSTALL.md`, `TROUBLESHOOTING.md`, `PRIVACY.md`, `THIRD_PARTY_LICENSES.md`,
  `CONTRIBUTING.md`, `docs/SETUP_DETAILS.md`, short `README.md`,
  `docs/releases/v1.0.0.md`.
- **Checked.** Backend 447 passed / 15 skipped, extension 488 passed. `self_test.py` passed
  on all three languages in the development folder. Loading all models and translating with
  outgoing connections recorded and refused: no attempts. Sample evaluation: no output
  change against Phase 4.7.
- **`setup.bat` run** in a release-like copy with an empty user profile and `uv` already on
  the path: steps 1-4 succeeded (1.5 GB environment, 1.2 GB models in the project, no
  download cache left; about 23 KB of Hugging Face metadata in the profile). Claude Code
  stopped the run during step 5 because the computer was low on memory.
- **Not run:** that step 5, `start-backend.bat`, `uninstall.bat`, the integration suite
  since these changes, the `uv` install and sign-in prompts, a clean machine, Edge.
- The evaluation took 345 s against 105 s for the same pages after 4.7. Other programs and
  the setup download were running, with memory short; re-time before drawing conclusions.

## Preparing for Phase 5 (2026-12-04)

- **Archive.** `experiments/`, the two first design documents, the hand-run tests
  (`test_phase1.py`, `test_phase2.py`, `api_test.py`), the translation reference set and the
  popup design pictures moved to `archive/` (see its README). Paths in older entries of this
  log are the old ones. `pytest.ini` no longer needs `--ignore`; `deep-translator` and `tqdm`
  left `requirements-dev.txt`. `.gitattributes` leaves `archive/` out of release downloads.
- **README** rewritten for someone installing it: requirements, install, run, test page,
  update, uninstall, settings, troubleshooting, privacy, known limits, developer notes.
  Pictures in `docs/images/` are rendered from the real extension files with sample data.
- **Missing setup step.** Nothing in the repository installed the PaddleOCR models; they were
  only on the developer's machine. New: `scripts/download_ocr_models.py` (`--fast`,
  `--check`). A real download into an empty cache succeeded.
- **Found by a clean install:** `scripts/download_models.py` crashed with
  `UnicodeEncodeError` when its output was redirected on Windows, before saving any model;
  `cli.py` had the same weakness. Both now write UTF-8.
- **Found by the same run:** `transformers` fetched each translation model twice (original
  weights plus a converted copy in the background). The script now sets
  `DISABLE_SAFETENSORS_CONVERSION`.
- The Chinese model download stalled once (no data for 11 minutes); running it again was
  the remedy, and the README says so. The script has no timeout of its own; consider one for
  `setup.bat` (5.2).
- **Verified** from a clean copy (without `archive/` and ignored files) with empty model
  caches on the development machine: install, both downloads, `/ready` 200, one sample per
  language, `cli.py`. A fresh download with the fix brought one 290 MB copy of the Japanese
  weights. Suites: backend 420 passed / 15 skipped, extension 484, integration 15.

## Popup redesign (2026-12-04)

- Source: the owner's design boards (dark and light) and the two PNGs in `logo/`.
- `extension/popup/` rebuilt; theme follows `prefers-color-scheme`. The feed and its button
  in `content.css` have a light theme too; boxes on the artwork stay dark.
- Not on the boards and styled to match: Clean bubbles, Names and terms, Developer mode,
  site enable / disable / update, backend problems, Retry failed.
- New files: `extension/icons/` (from `logo/logo.png`, corners masked), `extension/fonts/`
  (see its README).
- Then the feed was redesigned in the same style (no board for it exists) and a sun/moon
  button added to the popup and the feed. Setting `theme`: `system`, `light`, `dark`; the
  rule lives in `extension/lib/theme.js`, a new content script.
- "Preferred display" is still saved and not read by the content script.
- Checked by serving the real popup files in headless Edge with the browser APIs and backend
  stubbed. Not checked in the installed extension: checks 67-75 are the owner's.

## Future phases

Phase 4 — advanced reading quality: smart typesetting, speech-bubble/text-area
detection, panel and reading-order reconstruction, chapter/session state,
advanced performance work, context-aware local translation, and native-looking
rendering.

Phase 5 — productization and general release: packaging, backend lifecycle
management, model manager, first-run setup, production extension UX, browser
distribution, updates, security audit, compatibility testing, and release
documentation.

Both are planning entries in [`ROADMAP.md`](ROADMAP.md), which holds the
milestone detail, completion definitions, and transition rules. No Phase 4 or
Phase 5 code, module, dependency, or test exists yet.

## Auto-mode OCR fix (the reported failure)

Root cause: `source_language=auto` resolved to every language in
`OCREngine.SUPPORTED_LANGS` and initialized each reader eagerly. The Korean
reader's local `PP-OCRv5_server_det` model is absent on this machine, so
`_require_local_paddlex_model` raised `FileNotFoundError` before Japanese OCR
could run, and the request failed with a generic 500.

Fix, in `backend/ocr.py` and `backend/main.py`:

- `is_reader_available(language)` decides availability from local files only
  (no reader construction, no download) and `OCREngine.available_auto_languages()`
  exposes the result.
- Auto mode uses the installed readers and skips the rest, logging which were
  skipped; the confidence-weighted dominant-language logic is unchanged.
- An explicit `source_language` stays strict, and unrelated inference errors are
  still never swallowed.
- Zero usable readers raises `OCRSetupError`, which maps to a controlled
  `503 OCR_READERS_UNAVAILABLE` response with a safe message.
- `GET /ready` gained the additive `ocr_languages` field.

Evidence from this machine (real local Paddle runtime, no downloads):

- `/ready` → `{"ocr_ready": false, "translation_ready": true,
  "ocr_languages": ["ja", "zh", "zh-Hant"]}` at the time of the fix (Korean was
  not installed yet; see below).
- Real `POST /translate` with `source_language=auto` on
  `datas/japanes/Screenshot 2026-06-29 122805.png` → HTTP 200, `api_version` 1,
  resolved `source_language` `ja`, 2 regions, both `translation_status: "ok"`.
- Direct pipeline run confirmed `ko: False`, `ja: True`, `zh: True`,
  `zh-Hant: True` for local reader availability.

Note: `ja`, `zh`, and `zh-Hant` currently resolve to the same shared
`PP-OCRv6_medium_det`/`PP-OCRv6_medium_rec` files, so auto mode constructs three
equivalent readers. That is pre-existing model-name mapping (and matches
upstream PaddleOCR's own table), not introduced here; it costs extra OCR passes.
Measured on this machine: warm auto request ~14 s on a small sample, ~38 s on the
first request in a process; a 108 s reading was observed under heavy CPU
contention while models were being installed, so auto can be slow but stays
inside the extension's 60 s timeout in normal conditions.

### Korean OCR installed (2026-10-01)

The user authorised a one-time out-of-band install. Both model directories were
downloaded directly by PaddleOCR (not through the project, whose code still
refuses to download anything) into
`%USERPROFILE%\.paddlex\official_models\`:

- `PP-OCRv5_server_det`
- `korean_PP-OCRv5_mobile_rec`

Verified after the install:

- `is_reader_available` → `{ko: True, ja: True, zh: True, zh-Hant: True}`.
- `/ready` (no restart needed) → `"ocr_languages": ["ko","ja","zh","zh-Hant"]`.
- Explicit Korean: `POST /translate` with `source_language=ko` on
  `datas/korean/Screenshot 2026-09-26 015537.png` → HTTP 200, 3 regions, all
  `ok`, e.g. `그날도` → "And that day.", `평화로운 오후였다` → "It was a peaceful
  afternoon."
- Auto: the same image with `source_language=auto` → HTTP 200, resolved `ko`,
  same 3 translated regions. Korean is therefore detected by auto as well.
- Opt-in integration tests: `pytest tests/integration/test_real_pipeline.py -m
  integration -k ko -q` → **5 passed** (Korean translation model, three Korean
  explicit-language image pipelines, Korean auto-language propagation).

Finding: `datas/korean/Screenshot 2026-09-26 015554.png` is a text-free
sound-effect panel. Its only detection recognises as an empty string with
confidence 0.0 (the Japanese reader reads it as "A" at 0.086), so the pipeline
correctly returns zero regions. That sample is now recorded in the integration
test as `TEXT_FREE_SAMPLES` with an empty-result expectation.

Caveat (superseded 2026-12-02): the Korean reader's junk regions on non-Korean
pages are now handled in auto mode; see *Auto-mode merge* below.

## Auto-mode merge (2026-12-02)

Problem, reproduced by recording both readers' raw output on all 26 images in
`datas/` (`ko` reader and the shared `PP-OCRv6` reader): auto mode kept
whichever overlapping region had the higher confidence, whatever its script, and
kept weak regions in scripts the page does not use.

- Sample `122805` (Japanese): the Korean reader's `J=` (0.88) replaced the correct
  `こね鉢！！` (0.76), so auto returned different text from explicit `ja`.
- Sample `015435` (Chinese): a bare `78` (1.00) replaced the line `每周干78小时，`.
- Sample `015446` (Chinese): a 0.38 Hangul glyph was kept and labelled `ko`.
- Sample `015537` (Korean): the Japanese reader read `ユ` at 0.99 over a Hangul line
  at 0.95; it lost only because the Korean read happened to score 1.00.
- Kanji-only words on Japanese pages (`社長`, `節約？`, `七味`) were labelled `zh`
  and sent to the Chinese model.

Fix (`backend/ocr.py`, auto mode only; the helper functions are pure and unit
tested): see the four rules in [`API.md`](../API.md#auto-mode-ocr-readers). The new
constant is `AUTO_MINORITY_SCRIPT_MIN_CONFIDENCE = 0.5` in `backend/config.py`.
`CACHE_PIPELINE_VERSION` is now 2 so cached auto results from the old merge are
not reused.

Evidence: replaying the recorded rows of all 26 samples through the production
helpers gave the correct page language 26/26 and 230 → 228 regions. Verified on
the live server: auto on `122805` now returns the same text as explicit `ja`,
`015435` keeps the full sentence, the stray Hangul region on `015446` is gone, and
the Korean sample is unchanged. 19 new tests in `tests/test_auto_merge.py`; they
fail against the old implementation on exactly the cases above. Explicit
`source_language` behaviour is covered by tests and unchanged.

Still open (deliberately not changed):

- Weak **script-less** fragments are kept, because a bare `…` or `44` can be real
  and cannot be told from noise without a ground truth. Examples: a `4` (0.57)
  from the Korean reader on `122805`, and the shared reader's own low-confidence
  junk (`VN`, `242`, `6244`), which explicit mode also returns.
- The 0.5 floor is a conservative midpoint, not a fitted value: no bundled sample
  contains genuine mixed-script text. Revisit it if a real mixed-language page
  turns up.
- The global `OCR_CONFIDENCE_THRESHOLD` (0.15) is unchanged.

## Phase 3.4 and 3.5 implementation

Phase 3.4 (`extension/lib/lazy-observer.js`, `extension/lib/translation-queue.js`,
`extension/content.js`): `IntersectionObserver` registration with
`rootMargin: 800px 0px`, a FIFO queue with per-image state, deduplication,
`MAX_CONCURRENT_TRANSLATIONS = 1`, skip-on-detach, no automatic retries, one
shared `translateCandidate(image)` path for the lazy queue and Alt+Click, and
per-image storage of the validated API v1 result.

Phase 3.5 (`extension/lib/overlay-renderer.js`): one absolutely positioned
overlay layer per translated image, one element per region, mapped from the
API's original-image `bbox` onto the drawn bitmap rectangle (element content box
plus `object-fit` `fill`/`contain`/`cover`/`none`/`scale-down` handling).
`cover`/`none` cropping is clipped to the visible box and fully cropped regions
are skipped. Malformed, negative, zero-size, reversed, or out-of-range
coordinates are skipped. `ResizeObserver` repositions overlays without
retranslating, the layer scrolls with the image, `fallback` regions are not
drawn (the collapsed debug card still reports them), and text is inserted with
`textContent` only. Source changes, image removal, and disabling the translator
all remove the overlay and its observation. Completed results survive a
disable/enable cycle (`translationQueue.reset({ keepResults: true })`), so
re-enabling restores overlays without new requests. The popup gained a **Show
translations on image** switch (default on).

## Phase 3.6 implementation

`extension/lib/translation-feed.js` adds the secondary reading mode. It is a view
over the per-image results the Phase 3.4 queue already stores, so no result is
computed twice:

- Collapsible panel (`Feed` button, bottom-right; `×` to close), fixed and
  page-overlaying, so the comic reader's layout is never changed or reflowed.
- One entry per translated image in DOM reading order (`document.images` index),
  independent of completion order; region order follows the backend response.
  `Map`-keyed deduplication means repeated completions, Alt+Click, re-entry, or a
  retry reuse the same entry.
- Entry content: image index, language pair, region summary, and each region's
  original and translated text. Request IDs, timings, bboxes, and model names are
  excluded. All strings go through `textContent`.
- Active entry highlighting follows the image crossing the middle of the
  viewport (`rootMargin: -45% 0px -45% 0px`). Clicking an entry header scrolls
  its image into view and never retranslates. Feed auto-scroll was deliberately
  not implemented, so there is no scroll feedback loop.
- `fallback` regions are labelled "Translation unavailable — showing original
  text"; failed images get a compact "Translation unavailable" entry with no
  backend error text.
- Lifecycle: source changes and removals drop the entry, disabling the translator
  destroys the panel, re-enabling restores overlays and entries from the stored
  results without new requests.

Prerequisite repair made for Phase 3.6: `invalidateTranslations()` now runs when
the source language or backend URL changes, dropping stored results, overlays,
and feed entries together. Previously a language switch left stale overlays and
results on the page, which would have made the feed diverge from the overlay.

The fixture (`dev/test-site/`) is now a chapter-like page: Japanese (4),
Chinese (3), and Korean (2) candidate sections, a duplicate-source pair, a
responsive case, a narrow-display case, an explicit lazy-source replacement
button, an intentionally broken image, a 32×24 tiny raster, the existing SVG
negatives, the hidden image, and below-threshold real comic crops as documented
negatives. `tests/extension/fixture-inventory.test.js` statically verifies that
every referenced file exists (except the intentional broken source) and that the
required cases are present.

## Phase 3.7 implementation (2026-12-02)

New modules (all content-script globals, plain JS, unit tested):

- `extension/lib/error-info.js` — `describeError(error, {sourceLanguage})` turns a
  `TranslationError` into `{category, title, message, retryable, offline}`.
  `TranslationError` now also carries the backend's HTTP `status` and API `code`
  (through the worker's error response), so a `503 OCR_READERS_UNAVAILABLE` can be
  told apart from any other 503 without parsing a message.
- `extension/lib/status-badge.js` — the per-image badge (processing / paused /
  failed with Retry / empty). It reuses the overlay's geometry through the newly
  exported `ACTOverlayRenderer.computeLayerOrigin`, sits in its own layer next to
  the image, is a polite live region, and sets text only via `textContent`.
- `extension/lib/popup-status.js` — pure helpers for the popup: which languages are
  available, and the "This page" sentence.

Changed behaviour:

- **Queue** (`translation-queue.js`): `shouldRequeue(error)`. A truthy answer puts
  the image back at the front as `queued`, emits `requeued`, and pauses the queue
  (`pause(reason)` / `resume()` / `isPaused()` / `pauseReason()`), so one outage no
  longer turns every following image into a failure. `counts()` reports images per
  state and `pendingImages()` lists the waiting ones. `stats()` is unchanged.
- **Recovery** (`content.js`): while paused for `offline`, the content script asks
  the service worker (`ACT_CHECK_BACKEND`, restricted to the allowed page origin and
  the default backend URL) whether `/health` answers, doubling the delay from 2 s to
  30 s. The delay only resets after a translation actually **completes**, so a
  backend that passes `/health` but still cannot translate cannot cause a tight loop.
  Alt+Click and the Retry button also lift a pause. Disabling the translator clears
  the pause, the poll and every badge.
- **Developer mode** (`debugMode`, default off): the debug card and the orange
  candidate outlines only exist when it is on (`<html data-act-debug>`).
- **Hidden images:** an image hidden after discovery is skipped without a request.
- **Popup:** a "This page" card (queue counts via `ACT_GET_PAGE_STATUS`, accepted
  only from this extension), language options disabled when `/ready` says their OCR
  models are missing (nothing is disabled when availability is unknown), and a
  Developer options toggle. `fetchReadiness` reads `ocr_languages` and `ocr_profile`
  from `/ready`, including from a 503 body.
- **Feed:** Escape, focus handling, reduced-motion scrolling, focus rings.

Bugs found and fixed while doing this:

1. `handleQueueEvent` had a second `failed` branch after an early `return`, so
   `translationFeed.updateFailed` never ran and failed images left no placeholder.
   The first version of the fix still did nothing when the very first image failed,
   because the feed did not exist yet; it now creates the feed.
2. The overlay layer had `position: absolute` but no `top`/`left`. The renderer's
   maths assumes the layer sits at its containing block's origin; that only held in
   flex/grid containers (probably why the fixture check passed). Found by reading,
   not confirmed on a real page — please check it on one.

## Fast mode in the popup (2026-12-02)

The popup has a **Fast mode** switch (`fastMode`, default off). It does not restart
anything: the content script sends `ocrProfile: "fast" | "accurate"` with each
translation, the worker forwards it as the `ocr_profile` form field, and the backend
applies it for that request only. How it works:

- `backend/ocr.py`: `use_ocr_profile(profile)` sets a context variable;
  `active_ocr_profile()` reads it (falling back to `ACT_OCR_PROFILE`). The context
  reaches the worker thread because `asyncio.to_thread` copies it, and it cannot leak
  between requests because each request is its own task.
- Readers are cached per profile. The server's default profile keeps the plain key
  (`"ja"`) so `/ready` and the tests are unchanged; another profile uses `"fast:ja"`.
  Both sets coexist in one process (checked live, no PaddleX fault).
- The cache fingerprint takes the request's profile, so `fast` and `accurate` results
  never answer each other (tested, and checked live: same image, two profiles, two
  cache entries).
- `/ready` adds `ocr_profiles` (installed languages per profile). The popup disables
  the switch when `fast` has no models and greys out languages missing under the
  chosen speed. A saved "on" can always be switched off.
- Changing the switch applies from the next image; finished translations are kept.

Caveat seen live: on the Japanese sample Fast mode produced a junk `200 B` region
and one wrong translation. Korean and Chinese were identical. See `PERFORMANCE.md`.

## Per-site opt-in (C.3)

Until now the extension only ran on the test fixture. The popup's **This site** card
lets the user turn it on per site:

1. The popup (`popup.js`) reads the active tab (`activeTab` grants its URL on opening
   the popup), scans it for comic-sized images and collects their image-server
   origins (`lib/sites.js`, capped at 6 per site).
2. One `chrome.permissions.request` for the site plus those servers, from the click.
   Declining changes nothing.
3. The popup messages the worker (`ACT_ENABLE_SITE`, accepted only from the popup
   page). The worker re-checks the permission, registers the content scripts
   (`lib/site-registry.js`, persistent, `allFrames: false`), saves the site to
   `chrome.storage.local.enabledSites`, and injects into the open tab.
4. Removing a site unregisters it and gives back only the permissions no other site
   still needs. `onStartup`/`onInstalled` repair registrations to match the saved list
   (and skip a site whose permission was revoked in browser settings).

Reading images: same-origin images use the page's own fetch as before. A cross-origin
image is fetched by the worker (`ACT_FETCH_IMAGE`) because CORS blocks the page. The
worker accepts the request only from the fixture or an enabled site, only for the
page's own origin or an image server that site was enabled with, only while the
browser still holds the permission; it sends no cookies, accepts only `image/*` up to
20 MiB, and its failure replies carry a short reason code, never a URL or error text.
A refused origin shows **Image server not allowed** with the hint to press **Update
image servers**.

Privacy: `manifest.json` still matches only `http://127.0.0.1:8080/*`; broad access is
`optional_host_permissions` (`http://*/*`, `https://*/*`), never `<all_urls>`. Tests
(`tests/extension/sites.test.js`) enforce this and that the registered file list equals
the manifest's static list.

Limits, deliberately not hidden: a CDN that checks the `Referer` header will refuse the
worker's request (an extension worker cannot set it); images inside iframes are not
handled; the translation overlay is positioned by the same geometry on every site but
has only been verified on the fixture; the browser permission prompt itself cannot be
exercised without a browser.

## Auto-mode leftover: wrong-reader fragments (2026-12-02)

Rule 5 in [`API.md`](../API.md#auto-mode-ocr-readers): weak letter/digit fragments from a
reader that does not own the page are dropped below 0.9, punctuation is kept. On the
26 samples, survivors from the wrong reader went from 23 to 7 (all punctuation) and
correct regions from the owning reader from 205 to 206. `CACHE_PIPELINE_VERSION` is 3.

Still open: the **manual browser verification** of everything in Phase 3.7, and C.7.

## Environment (split resolved 2026-12-02)

There is now one environment. `.venv` is **Python 3.13.15** (`uv venv --python
3.13 .venv`) with the exact pins in `requirements.txt`: PaddleOCR 3.7.0,
PaddlePaddle 3.3.1 (PaddleX 3.7.2), torch 2.15.0 (CPU build), transformers
5.25.0, numpy 2.3.5, a single OpenCV (`opencv-contrib-python` 4.10.0.84, which
PaddleX requires), fastapi 0.165.0. `pip check` is clean.

- **Rollback:** the previous Python 3.11 venv (PaddleOCR 2.9.1) is kept at
  `.venv-py311/` (git-ignored). Delete it once the new environment has proven
  itself.
- **Why not Python 3.14:** PaddlePaddle publishes no Windows 3.14 wheel
  (checked 2026-12-02).
- `/ready` from the project venv now reports `["ko","ja","zh","zh-Hant"]`;
  before, the 2.9.1 venv reported `["ja","zh"]` and Korean returned 503.
- The Marian models in `models/` load and translate under transformers 5.25:
  real `POST /translate` round trips for `ko`, `ja`, `zh` and `auto` succeed.
- Models still come from `~/.paddlex/official_models`; nothing was downloaded.
  `~/.paddleocr/whl` (the 2.x model cache) is no longer used.
- `requirements-dev.txt` no longer lists `easyocr` or `torchvision`: nothing
  imports them, and EasyOCR installs a second OpenCV that conflicts with the one
  PaddleX needs.

Integration tests: the native PaddleX fault (`exit=139`) seen under PaddlePaddle
3.0.0 no longer occurs. All 13 opt-in tests pass in **one process**
(`python -m pytest tests/integration/test_real_pipeline.py -m integration`; 4 m 29 s
and 2 m 24 s on two runs).

Gotchas found on the way:

- `OCREngine(use_gpu=True)` on a machine without CUDA falls back to CPU but then
  fails in oneDNN (`ConvertPirAttribute2RuntimeAttribute not support`). The
  default is now `use_gpu=False`; do not pass `True` without a working CUDA setup.
- `scripts/benchmark.py` refused to run on PaddleOCR 3.x (its download guard
  only knew the 2.x `maybe_download` hook). Fixed; under 3.x the backend engine
  already verifies local model files and never downloads.
- `tests/test_phase25.py::test_ocr_auto_preserves_the_reader_language` assumed
  `ja`/`zh`/`zh-Hant` use different model files (true only under 2.x); it now
  pins model signatures so it does not depend on the installed PaddleOCR.
- transformers prints "Recommended: pip install sacremoses". It is harmless and
  was not installed, to avoid a new dependency.
- **A.4 done (2026-12-02):** the PaddleOCR 2.x code path is removed from
  `backend/ocr.py` (`_paddle_model_directories`, `_require_local_paddle_model`,
  the 2.x model-file constant and every version branch). An installed PaddleOCR
  older than 3 now raises `OCRSetupError` (a controlled `503`), and
  `is_reader_available` reports `False` for it. The legacy-style reader result
  shape (`[[(polygon, (text, score))]]`) is still accepted because simple readers
  and test doubles return it. `OCREngine` now defaults to `use_gpu=False`, which
  removes the oneDNN crash described above for scripts that forgot the flag.

## OCR profiles and speed (2026-12-02)

Explicit `ja`/`zh` OCR was far slower on PaddleOCR 3.x than on the old 2.9.1 venv
(warm `ja` 1.6 s to 11.3 s). Findings, with numbers in
[`PERFORMANCE.md`](PERFORMANCE.md):

- oneDNN (`enable_mkldnn=True`) crashes on PaddlePaddle 3.3.1 with the same
  `ConvertPirAttribute2RuntimeAttribute` error; more CPU threads do not help.
- Smaller models do: `PP-OCRv6_small` (ja/zh) and `PP-OCRv5_mobile_det` (ko). The
  owner approved a one-time out-of-band download (about 42 MB into
  `~/.paddlex/official_models`: `PP-OCRv6_small_det/rec`, `PP-OCRv6_tiny_det/rec`,
  `PP-OCRv5_mobile_det`). `tiny` was rejected because it reads Japanese as garbage.
- `small` reads some lines differently (86% of Japanese lines identical to
  `medium`, a few real character losses), so it is an **opt-in** profile:
  `ACT_OCR_PROFILE=fast`. `accurate` stays the default. `/ready` reports
  `ocr_profile`, and the cache fingerprint now includes the profile and the exact
  model names (and the installed OpenCV distribution, which the old key looked up
  under a name that is no longer installed).

## Automated checks

Run on 2026-12-02 in the Python 3.13 `.venv`:

- Extension tests: `node --test "tests/extension/*.test.js"` → **293 passed, 0
  failed** (86 before Phase 3.7; the new ones cover error categories, queue
  pause/requeue/counts, the badge, content-script reliability, accessibility incl.
  contrast computed from the CSS, and popup logic).
- `pytest` → **184 passed, 15 skipped** (skips are the opt-in real-model
  integration tests). New this checkpoint: `tests/test_auto_merge.py` (19),
  `tests/test_ocr_profile.py` (18), 4 for the 3.x benchmark guard, and the
  rewritten unsupported-runtime tests.
- Opt-in integration tests: **13 passed in one process**, three times (the last
  after A.4); `tests/integration/test_live_http.py` 2 passed.
- `python -m compileall backend scripts` → clean. `pip check` → clean.
- No model downloads occurred.

## Real verification performed

- Real local OCR + translation through `POST /translate` with `auto` (above).
- The real response payload was fed through the overlay renderer geometry: a
  436 × 654 image displayed at 300 × 450 produced one layer and two regions at
  `27.5/30.3/244.3×90.8` and `17.9/168.6/245.0×73.6` px, both inside the image.

## Manual Chromium verification NOT performed

The browser harness on this machine could not attach: it requires interactive
"Allow remote debugging" approval in Chrome and the extension cannot be loaded
into a browser the harness starts. Two connection attempts were refused, so no
browser result is claimed. The servers were prepared for the check: a backend
running the fixed code is listening on `127.0.0.1:8000` (a stale backend from
the earlier session, which served the old code, was stopped), and the fixture is
served on `127.0.0.1:8080`.

## Environment and known limits

- Local PaddleX models present: `PP-OCRv6_medium_det`, `PP-OCRv6_medium_rec`,
  `PP-OCRv5_server_det`, `korean_PP-OCRv5_mobile_rec`, plus document/textline
  orientation models. Traditional Chinese is served by the shared `PP-OCRv6`
  recognizer (matching upstream PaddleOCR); there is no dedicated
  Traditional-Chinese recognizer installed.
- `/ready` still reports `ocr_ready: false` until every reader has been
  initialized in the `/ocr` pipeline process, which is the documented meaning of
  that flag; `ocr_languages` and auto-mode requests work regardless.
- Overlay typesetting is MVP: text may overflow its original OCR box for
  readability, and there is no bubble detection, inpainting, font matching, or
  curved text. These are planned Phase 4 milestones (4.1 typesetting, 4.2 bubble
  detection, 4.7 source-text cleanup), not Phase 3 gaps. Translation quality is
  not evaluated by this phase.
- The debug card is still present (collapsed) and is development UI.

## Phase 4.1 — smart typesetting (2026-12-02)

Phase 4 has started (gate record in `ROADMAP.md`). 4.1 replaces "draw the English in
the source OCR box with a font guessed from its height" with a layout engine.

- `extension/lib/typesetting.js` — pure and deterministic; the text measurer is injected.
  `layoutRegions({regions, bounds, measure})` returns, per region, `{rect, fontSize,
  lines, grown, overlaps, truncated, relaxed, original}`. The rules are listed at the top
  of the file and in `ROADMAP.md`; the main ones: the box only grows and always contains
  the source box, text is wrapped by measurement with words kept whole, boxes avoid their
  neighbours (and the original boxes of regions still to come), growth is capped, with a
  relaxed second attempt before any text is truncated.
- `extension/lib/overlay-renderer.js` calls it when `ACTTypesetting` is loaded and smart
  mode is on, and falls back to the original layout otherwise. Pre-broken lines are
  rendered with `white-space: pre` (`data-act-fit="lines"`), so the browser cannot re-wrap
  them. The measurer uses a canvas with the overlay's own font (`600 Npx system-ui`);
  lines are wrapped for a box 4% narrower than the real one as a safety margin.
- Setting `smartTypesetting` (default on), popup switch **Fit text to the page**.
  Flipping it redraws from stored results; nothing is retranslated.
- New file in the content-script list and the manifest (`lib/typesetting.js`, before the
  overlay renderer); a test keeps the manifest and the registered list identical.

Bugs found while building it: the first cost function chose skinny boxes that split
every word (`He / re / 's`) because they had the smallest area; candidates that split a
word are now rejected unless nothing else fits. Boxes could only grow symmetrically, so
a column could not grow away from its neighbour; growth to either side is now tried.
A region shorter than one line could not fit any text under the height cap; the cap now
has a one-line floor. The wrong-reader filter and the extension's double-injection guard
(`content.js` now runs once per page, because enabling a site injects into an open tab)
were fixed in the same round.

Not verified: that the canvas measurement matches Chromium's real text widths, and how
it looks on real pages. See the checks in `dev/test-site/README.md`.

## Phase 4.2 — speech bubble / text area detection (2026-12-03)

The backend now finds the speech bubble or caption box around each OCR region and returns
it as an additive `regions[].bubble`; the extension's typesetter uses it as the space to
grow into. Full description: [`API.md`](../API.md#speech-bubbles-and-text-areas-regionsbubble).

- `backend/bubbles.py` — `detect_bubbles(image_rgb, boxes, config)`, plus the pure
  `group_lines_by_bubble` and `union_area`. Tunables are in `BubbleConfig`
  (`backend/config.py`), each with its reason in a comment. Detection never raises on bad
  boxes or odd images; the pipeline also wraps it so an unexpected error falls back to the
  old grouping instead of failing a request.
- `backend/pipeline.py` — `_group_text_regions(results, image)` groups by bubble first and
  falls back to vertical proximity for lines with no bubble; `OCRResult.bubble`;
  `TranslatedRegion.bubble`; the HTTP serializer adds `bubble` (the CLI JSON shape is
  unchanged).
- Extension: `translation-api.js` sanitises `bubble`; `typesetting.js` takes
  `available`; `overlay-renderer.js` maps the bubble like the text box and sets
  `data-act-in-bubble`.
- `ACT_BUBBLE_DETECTION=false` switches detection off and restores the previous grouping
  exactly (tested).

**Translation fix found while evaluating.** The slowest sample page spent 90 s translating
junk: noise fragments made the Marian model babble to its 512-token limit, and eight texts
share a batch, so one fragment held the rest. `backend/translate.py` now caps output at
`3 x longest input + 16` tokens per batch, batches texts by length, and returns a
degenerate repeated-phrase output as a `fallback` (original text, not drawn). Real model,
real texts: 39.2 s to 11.5 s, legitimate translations identical. `CACHE_PIPELINE_VERSION`
is 5. Small note: the cache fingerprint hashes a default `TranslationConfig()` rather than
the one in the pipeline config; they are identical in the app, but a custom translation
config would not change the fingerprint by itself.

What the evidence is, and is not: synthetic scenes where the answer is known (ellipse,
caption, dark, gradient, noise, halftone, open page, leaky outline, side-by-side bubbles,
dense columns), a property test that an area always contains its box, and a look at the
drawn result on the 26 real sample pages. There is no ground-truth set, so there is no
accuracy figure. About 60% of regions on the manga samples get an area.

Not verified: how it looks in the browser. See checks 33-38 in
`dev/test-site/README.md`.

## Phase 4.3 — panels and reading order (2026-12-03)

Built: `backend/layout.py` (reading order, panel detection), integrated in
`OCRPipeline._order_regions` after grouping; `panel`/`layout` plumbed through `OCRResult`,
`OCRResponse`, `TranslatedRegion`, `FullPipelineResult` and the HTTP serializer (additive, CLI
JSON unchanged); cache fingerprint includes layout config, pipeline version 7. Contract:
`docs/API.md` "Reading order and panels". The extension needed no change: the feed already
renders regions in response order, and the validator passes the new fields through.

Bugs found and fixed on the way (documented because they were mine or silent):

1. **Merged line order** (introduced by my 4.2 grouping): lines were joined by left edge, so a
   centred Korean caption lost its first line and Japanese columns read backwards. Now joined
   by reading order.
2. **Proximity fallback ignored sideways distance**: lines sharing a height were merged
   however far apart. On `122805.png` it merged the real word `お湯を…` with three low-confidence
   fragments up to 230 px away; reading order put the noise first, the model babbled, the
   region fell back, and the integration cache test failed because the cache refuses results
   containing a fallback. Fixed with `text_group_max_gap_factor`; 15/15 integration tests pass.
3. **Panel detection, three false starts**: background estimated from the page border picked
   up a dark browser bar; a single thickest-gutter choice aborted on a bottom margin; ink
   density cannot tell text lines from panels on small crops (fixed with size gates).

Not fixed (see ROADMAP 4.3 known limits): black-band or non-white gutters give one panel;
noise on artwork may be read before dialogue; unbubbled adjacent columns stay separate regions.

## Phase 4.4 — chapter state and reading ahead (2026-12-03)

Extension: `lib/chapter-store.js` (new), priorities in `lib/translation-queue.js`
(`visible` < `resume` < `ahead`, `cancelPriority`), chapter wiring in `content.js`
(`ACT_RETRY_FAILED`, `ACT_FORGET_CHAPTER`, `chapter` in `ACT_GET_PAGE_STATUS`), popup
controls, settings `rememberChapters` and `translateAhead`. Backend: `TranslationResult` and
`TranslatedRegion` carry an internal `fallback_reason`; `TranslationCache.put` accepts
repeatable fallbacks (`fallbacks_are_repeatable`). Tooling: `scripts/eval_samples.py`.

Design points worth knowing:

- Resume covers only outcomes loaded from storage, never ones recorded in the current view
  (otherwise any `src` attribute rewrite re-requested the image; two existing tests caught it).
- The first resumed answer that is not a cache hit cancels the rest, so a cleared backend
  cache or a pipeline-version bump cannot retranslate a whole chapter nobody scrolled to.
- `syncRegistrations` now replaces a site registration whose script list is outdated.
- Fixed on the way: asking again for an image already being translated removed its
  "Translating…" badge.

## Phase 4.5 — chapter performance (2026-12-03)

`paddlepaddle` is pinned back to 3.2.2 so OCR can use oneDNN (`OCR_ONEDNN`,
`OCR_ONEDNN_CACHE_CAPACITY = 1` in `backend/config.py`; `OCREngine._infer` retries without it
only for errors that name oneDNN). No pipeline version bump: output is unchanged on the
samples. `scripts/benchmark.py` gained `--chapter`, `--profile` and `--output`. Numbers,
rejected options and what was not measured: [`PERFORMANCE.md`](PERFORMANCE.md).

Traps found: a broad retry-without-oneDNN swallowed unrelated reader errors (two existing
tests caught it); PyTorch reports 1 thread after any OCR pass, so a thread setting applied
at model load has no effect on later pages; with oneDNN, Paddle prints a few lines to stdout.

## Phase 4.6 - started (2026-12-04), no model decision yet

Built: reference set (`tests/data/translation_reference/`, 153 lines, unreviewed),
`scripts/compare_translators.py` with tests, `requirements-eval.txt` (separate environment),
and the decision rule and first beam-width scores in `docs/TRANSLATION_MODELS.md`. No backend
or extension behaviour changed. Open: download and run the remaining candidates, COMET,
timings on an idle machine, owner review of the references, blind review; then 5.3-5.5.

**Update 2026-12-04 03:11 IST:** candidates within the owner's 2 GB download limit were run;
none scored so far beats MarianMT. FuguMT still needs its rerun (the last run was stopped for
low memory). Results: `docs/TRANSLATION_MODELS.md`; next steps: `SESSION_HANDOFF.md` section 0.

## Next action

1. **Owner:** reload the unpacked extension and run the "Phase 4.1 checks" in
   [`../dev/test-site/README.md`](../../README.md): does the English now sit
   readably over vertical Japanese columns, and do the boxes cover too much art?
2. **Tune with evidence:** the growth caps, the font floor/ceiling and the 4% width margin
   are in `DEFAULTS` at the top of `typesetting.js`. Change them only against real pages.
3. **Edge:** load the extension in Edge once (not yet done).
4. **4.2 checks** (33-38 in the same file): are bubbles used, and is anything drawn over
   artwork it should not be? Restart the backend first; it caches nothing across the
   pipeline-version bump, so old results are not reused.
5. **4.3 checks** (39-44 in the same file): is the feed in story order on a manga page, and
   does a panel-heavy page read right to left? Restart the backend first.
6. **4.4 checks** (45-53): reload, read-ahead, popup progress.
7. **4.5 checks** (54-56): speed and memory, after `uv pip install -r requirements.txt`.
8. Per the owner (2026-12-03), these checks are run together after 4.7. Next build: **4.6**.

Phase 5 is documented as planned only in [`ROADMAP.md`](ROADMAP.md) and must not start
before the Phase 4 → Phase 5 condition there is met.

**Update 2026-12-03:** the plan for 4.4-4.7 and a much smaller Phase 5 (a GitHub release
with a `uv`-based setup script; no store, no paid tooling) is in [`../prompt.md`](BRIEF.md),
with the owner's decisions D1-D5. The owner will verify 4.1-4.7 together at the Phase 4 gate.
