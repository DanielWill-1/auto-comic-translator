# Auto Comic Translator — Environment Upgrade, Known-Issue Fixes, Phase 3.7

Plan written: 2026-12-02. Supersedes the Phase 4/5 documentation brief (done in
commit `8901a17`; still available in git history).

## STATUS (updated 2026-12-02)

```text
Part A  Python 3.13 environment         [x] done      (A.4 PaddleOCR 2.x removal: done)
Part B  Known issues                    [x] done      (B.1 gone on new runtime; B.2 fixed)
Part C  Phase 3.7                       [x] done      (owner reports it works in Chromium; Edge not tested)
Part D  Documentation                   [x] kept up to date
Part E  Phase 3 -> 4 gate               [x] recorded in docs/ROADMAP.md (owner report was a summary, not an itemised checklist)

PHASE 4.1  Smart typesetting            [~] BUILT; NOT yet verified in a browser (checks 27-32)
PHASE 4.2  Bubble / text area detection [~] BUILT + 268 backend / 370 extension tests; NOT yet verified in a browser (checks 33-38)
           brief: docs/ROADMAP.md "Milestone 4.2", handoff: docs/HANDOFF.md "Phase 4.2", API: regions[].bubble
           also: translation output cap + babble fallback (the slowest pages were translating noise)
PHASE 4.3  Panels + reading order       [~] BUILT + 331 backend / 377 extension / 15 integration tests; NOT yet verified in a browser (checks 39-44)
           brief: docs/ROADMAP.md "Milestone 4.3", API: regions[].panel + layout
           also: fixed line-join order and the proximity fallback merging far-apart lines
           next: owner runs the 4.1-4.3 checks, then 4.4 (chapter/session architecture)
```

What happened, in short (evidence in `docs/HANDOFF.md` and `docs/PERFORMANCE.md`):

- **A:** `.venv` is Python 3.13.15, PaddleOCR 3.7.0, PaddlePaddle 3.3.1, torch 2.15.0
  CPU, transformers 5.25.0 (Marian models verified), one OpenCV, exact pins in
  `requirements*.txt`. Old venv kept at `.venv-py311/`. `/ready` lists all four
  languages. pytest 125 passed / 15 skipped, extension tests 86 passed.
  **Open concern for C.6:** explicit `ja`/`zh` OCR is much slower than on the
  old 2.9.1 venv (warm `ja` 1.6 s -> 11.3 s) because PaddleOCR 3.x runs larger
  PP-OCRv6 medium models; see `docs/PERFORMANCE.md` for numbers and leads
  (`enable_mkldnn=False`, smaller models need owner approval to download).
- **A.4 done:** the 2.x code path is removed; the legacy reader result shape is
  still accepted for test doubles. `OCREngine` now defaults to `use_gpu=False`.
- **Speed:** oneDNN crashes on PaddlePaddle 3.3.1 and threads do not help. Opt-in
  `ACT_OCR_PROFILE=fast` (PP-OCRv6 small / PP-OCRv5 mobile det) is 2.3-4.6x faster
  with some accuracy loss; `accurate` stays the default. Numbers in
  `docs/PERFORMANCE.md`.
- **B.1:** the single-process integration crash does not occur any more (13 passed,
  twice). No workaround needed.
- **B.2:** auto-mode merge fixed (script-aware duplicate ranking, 0.5 floor for
  foreign-script regions, weighted page language, kanji-only labelling). Weak
  script-less fragments are still kept on purpose. `CACHE_PIPELINE_VERSION` is 2.
- Also fixed: `scripts/benchmark.py` refused to run on PaddleOCR 3.x.

- **C (2026-12-02):** backend-offline pause/resume with backoff, error categories,
  per-image badge with Retry, popup page status and language availability,
  Developer-mode gate, feed keyboard/reduced-motion/contrast, hidden-image skip.
  Found and fixed: failed images never reached the feed; the overlay layer had no
  top/left (unconfirmed on a real page).
- **C.3 + Fast mode (2026-12-02):** per-site opt-in from the popup (one browser prompt
  for the site and its image servers, persistent registered scripts, worker fetches
  CDN images only for enabled origins), and a Fast mode switch backed by a per-request
  `ocr_profile`. Also: wrong-reader letter/digit junk is dropped in auto mode.
  **Next: owner browser check on the fixture and one real site, then C.7.** See
  `docs/HANDOFF.md`.

Everything below is the original plan; Parts A and B are kept for the record.

---

This is the working brief for finishing **Phase 3**. Work through the parts **in
order**. Each part ends with acceptance criteria; do not start the next part
until the current one meets them (or the project owner explicitly says to move
on).

---

# WHERE THE PROJECT IS (verified 2026-12-02)

```text
Phase 1   — Core OCR + translation prototype          [x]
Phase 2   — Comic processing pipeline                 [x]
Phase 2.5 — Backend hardening                         [x]
Phase 3   — Chromium extension MVP                    [~]
            3.1 – 3.6                                  [x] manually verified 2026-10-01
            3.7 Reliability / performance / polish     [ ] ← THIS BRIEF
Phase 4   — Advanced reading quality                  [ ] planned only
Phase 5   — Productization and general release        [ ] planned only
```

Baseline checks run on 2026-12-02, before any change:

- `node --test "tests/extension/*.test.js"` → **86 passed, 0 failed**
- `.venv` `pytest -q` → **102 passed, 15 skipped** (skips = opt-in real-model tests)

Already done (do NOT redo):

- Auto mode runs each distinct OCR model set once (`_reader_model_signature()`),
  49.6 s → 15.0 s on a Chinese sample.
- Auto mode labels regions by the script of the recognized text, not the reader key.
- Missing readers are skipped in auto mode; explicit languages return
  `503 OCR_READERS_UNAVAILABLE`.

Open problems this brief addresses:

1. **Split Python environment.** The project `.venv` is Python **3.11.0** with
   PaddleOCR **2.9.1** (only `ja`/`zh` models available → Korean returns 503). The
   global Python 3.11 has PaddleOCR **3.7.0** with all four languages. The venv
   also carries conflicting packages (`opencv-python` 4.11 **and**
   `opencv-contrib-python` 4.10 **and** `opencv-python-headless` 4.11; `paddlex`
   3.7.2 next to `paddleocr` 2.9.1; CUDA `torch` although `TranslationConfig.device`
   is `"cpu"`).
2. **Integration tests crash in one process** (PaddleX native access violation,
   `exit=139`, after several model sets are built in one process).
3. **Auto-mode false positives.** The Korean reader can add a low-confidence,
   Korean-labelled junk region on non-Korean pages.
4. **Phase 3.7 not started.** Includes a finding from this review: the content
   script only matches `http://127.0.0.1:8080/*` (the test fixture), and images are
   fetched from the page context, so **the extension cannot run on real comic
   sites yet.**

---

# HARD RULES (apply to every part)

- Local-first stays: no cloud inference, telemetry, accounts, or paid providers.
- **Requests never download models.** Model files already present locally are
  the only models used. Installing Python packages during Part A is allowed;
  downloading new OCR/translation model files is **not** without the owner's
  explicit approval.
- API v1 stays frozen unless a genuine compatibility defect is found. Any change
  must be additive and documented in `docs/API.md`.
- Do not start Phase 4 or Phase 5 work. Do not add Phase 4 modules, placeholders,
  or tests.
- Do not lower `OCR_CONFIDENCE_THRESHOLD` (0.15) globally.
- No new dependency without a written reason in the final report.
- Every behavior change gets automated tests. Run the full suites after each part.
- Never claim a manual browser check passed unless the project owner reported it.
- Don't rewrite historical verification records in the docs; add new records.

---

# PART A — UPGRADE `.venv` TO THE NEWEST WORKING PYTHON

## A.0 Decision: Python 3.13

PyPI wheel check on 2026-12-02 (`pip index versions … --platform win_amd64`):

| Package | Py 3.12 | Py 3.13 | Py 3.14 |
|---|---|---|---|
| paddlepaddle | 3.3.1 | 3.3.1 | **no wheel** |
| paddleocr | 3.7.0 | 3.7.0 | 3.7.0 |
| torch | 2.15.0 | 2.15.0 | 2.15.0 |
| transformers | 5.25.0 | 5.25.0 | 5.25.0 |
| numpy | 2.5.5 | 2.5.5 | 2.5.5 |
| opencv-python | 5.1.0.95 | 5.1.0.95 | 5.1.0.95 |

**Python 3.14 is blocked by PaddlePaddle → target Python 3.13.** Fallback: 3.12
(`C:\Python312` and uv `3.12.10` are already installed). Re-run the wheel check
first; if paddlepaddle now ships 3.14 wheels, report it and ask before choosing.

Python 3.13 is not installed yet. `uv` 0.12.9 is available:
`uv python install 3.13`.

## A.1 Keep a rollback

- Rename the current `.venv` to `.venv-py311` (do not delete it). Confirm
  `.gitignore` excludes it; add it if not.
- Record the old environment: `.venv-py311\Scripts\python -m pip freeze >
  <scratch>/freeze-py311.txt` (not committed).

## A.2 Create the new environment

- `uv venv --python 3.13 .venv` (or `py -3.13 -m venv .venv`).
- Target stack (resolve the latest compatible, then **pin exact versions**):
  - `paddlepaddle` 3.3.x, `paddleocr` 3.7.x (pulls `paddlex`)
  - `torch` latest **CPU** wheel from PyPI (the backend runs on `device="cpu"`;
    the cu121 build is unnecessary). Note it in the report if GPU should come back.
  - `transformers` / `tokenizers` / `sentencepiece` / `safetensors` /
    `huggingface_hub` / `accelerate`: try latest 5.x first. **Verify the
    MarianMT models in `models/marian-{ko,ja,zh}-en` load and translate.** If
    5.x breaks Marian loading or output, pin the latest working 4.x and record why.
  - `numpy` 2.x (paddle 3.3 supports it).
  - Exactly **one** OpenCV distribution. Use whatever `paddlex` requires
    (`opencv-contrib-python`); remove the others.
  - `fastapi`, `uvicorn[standard]`, `python-multipart`, `Pillow`, `requests`: latest.
- Dev requirements: `pytest`, `httpx`, `tqdm` latest. `torchvision` must match
  the new `torch`. `easyocr` and `deep-translator` are experiments only: keep
  them if they install cleanly on 3.13, otherwise move them to a comment saying
  they are unsupported on the current runtime.
- Rewrite `requirements.txt` and `requirements-dev.txt` with the exact resolved
  pins and a header comment: `# Python 3.13, verified 2026-12-xx`.

## A.3 Models (no downloads)

PaddleOCR 3.x reads `C:\Users\danie\.paddlex\official_models\`, which already
holds `PP-OCRv6_medium_det`, `PP-OCRv6_medium_rec`, `PP-OCRv5_server_det`,
`korean_PP-OCRv5_mobile_rec`. Marian models live in the repo's `models/`.
Nothing new should be needed. If anything asks for a download, **stop and ask**.

## A.4 Remove the PaddleOCR 2.x code path (after A.5 is green)

`backend/ocr.py` branches on `_paddleocr_major_version()` and still supports
2.x (`~/.paddleocr/whl`, `maybe_download` patching). Once the pinned runtime is
3.x and the suite is green:

- Remove the 2.x-only branches and make 3.x the only supported OCR runtime.
  Startup with PaddleOCR < 3 should fail with a clear setup error, not a 500.
- Update `tests/test_ocr_compat.py` and any 2.x fixtures accordingly.
- Keep `is_reader_available()` local-files-only and the no-download guarantee.

This is a recommended cleanup. If it turns out larger than expected, stop after
A.5, report, and leave the 2.x path in place.

## A.5 Acceptance criteria

- `.venv\Scripts\python --version` → 3.13.x
- `pip check` → no broken requirements
- `pytest -q` → same or more passing than the baseline (102 passed), no new failures
- `node --test "tests/extension/*.test.js"` → 86 passed
- `python -m compileall backend scripts` → clean
- Backend started from `.venv` → `/ready` reports
  `"ocr_languages": ["ko","ja","zh","zh-Hant"]`
- Real `POST /translate` round trips succeed for `ko`, `ja`, `zh`, and `auto`
  using the samples in `datas/`
- Opt-in integration tests pass (per group if B.1 isn't done yet)
- `scripts/benchmark.py` cold/warm/cache-hit numbers recorded and compared with
  `docs/PERFORMANCE.md`. A slowdown of more than ~20% must be reported, not hidden.
- README setup instructions updated (Python 3.13, `uv`/venv commands). The
  "Environment split" section in `docs/HANDOFF.md` is replaced by a short note
  that the split is resolved.

---

# PART B — FIX THE KNOWN ISSUES

## B.1 Integration tests crash in a single process

1. **Re-test first under the new runtime:**
   `pytest tests/integration/test_real_pipeline.py -m integration -q`.
   PaddlePaddle 3.3 may have fixed the native fault. If it passes, record that
   and stop here.
2. If it still crashes, make isolation automatic so one command runs the whole
   integration suite:
   - Preferred: a `conftest.py` mechanism (or a small `scripts/run_integration.py`)
     that runs each model-family group in its own subprocess and aggregates
     the results/exit code. `pytest-forked` is not an option (no `fork` on
     Windows).
   - Do not mask the crash inside application code. The served app already
     builds its readers once and is not affected.
3. Document the single command in README and `docs/HANDOFF.md`.

Acceptance: one documented command runs all 13+ integration tests on this
machine and reports pass/fail correctly (a deliberately failing test must
make it exit non-zero).

## B.2 Auto-mode false positives from other readers

Problem: in auto mode every installed reader runs; the Korean reader can
produce a low-confidence Hangul-labelled region on a Japanese/Chinese page,
which is then translated with the Korean model.

1. **Reproduce first.** Find the sample(s) in `datas/japanes/` or
   `datas/chinese/` that show the issue and record the offending regions (text,
   confidence, bbox, reader). Add a unit test with fake reader output that
   reproduces it.
2. Fix it **in auto mode only** (`OCREngine.recognize`):
   - **Cross-reader duplicate suppression:** when regions from different
     readers overlap strongly (e.g. IoU ≥ 0.5, tune with evidence), keep one:
     prefer the region whose script matches the page's dominant language, then
     the higher confidence.
   - **Minority-script floor:** a region whose script differs from the page's
     dominant language is kept only if its confidence clears a stricter
     auto-only threshold (start around 0.5; choose with evidence). Add it to
     `backend/config.py` as a named constant.
   - Mixed-language pages with real high-confidence text in two scripts must
     keep both.
3. Explicit `source_language` behavior must not change at all.

Acceptance: new unit tests cover duplicate suppression, the minority floor,
genuinely mixed pages, and explicit mode being unchanged. A real auto request
on the reproducing sample no longer yields the junk Korean region, and every
Korean sample still resolves to `ko` with its regions intact. Update the
caveat in `docs/HANDOFF.md`.

---

# PART C — PHASE 3.7 RELIABILITY AND POLISH

Goal: the Phase 3 MVP behaves predictably when things go wrong, works on real
comic sites the user opts into, and is accessible. It is still an MVP; final
product UX is Phase 5.5.

Do the milestones in this order.

## C.1 Failure handling

Current behavior: queue errors are terminal for automatic queueing (no retry
storm) and can be retried manually; requests time out at 60 s; the feed shows a
compact "Translation unavailable" entry.

Add:

- **Backend offline detection.** When a request fails because the backend is
  unreachable, pause the lazy queue instead of marking every following image as
  failed. Poll `/health` with backoff (e.g. 2 s → 30 s cap) and resume when it
  answers. Images already marked failed for "offline" go back to queued.
- **Error categories** mapped to short user-facing messages (no raw backend
  text): offline, timeout, OCR readers unavailable (503
  `OCR_READERS_UNAVAILABLE`, naming the language), image cannot be read
  (fetch/CORS/size), backend error (5xx), invalid response.
- **Per-image status badge** on the image overlay layer: processing / failed
  (with a Retry button) / no text found. Keyboard-accessible, removed with the
  overlay, `textContent` only.
- **Popup status:** connection state, queue counts (queued / done / failed) for
  the active tab.
- Keep: no automatic retries for non-offline errors, `MAX_CONCURRENT_TRANSLATIONS
  = 1`.

## C.2 Settings

- Popup reads `/ready` `ocr_languages` and marks source languages not
  installed as unavailable (disabled with an explanation), so the user isn't sent
  to a 503.
- Settings changes apply live (language/backend URL invalidation already
  exists; verify the overlay toggle and enable/disable do too).
- Validate stored settings defensively (already partly done in
  `lib/settings.js`); add tests for corrupted storage values.

## C.3 Real-site support (opt-in per site)

The largest item. Today `manifest.json` limits the content script to
`http://127.0.0.1:8080/*` and `content.js` `fetchImageBlob()` fetches with page
credentials from the content-script context, which cross-origin comic CDNs will
block (CORS, hotlink/Referer checks).

Design to implement (confirm with the owner before coding if any part changes):

- **Per-site opt-in:** popup button "Enable on this site". Uses
  `optional_host_permissions` (`https://*/*`, `http://*/*`) requested at click
  time for that origin only, and `chrome.scripting.registerContentScripts` to
  inject for enabled origins. Popup lists enabled sites with "Remove". The
  `127.0.0.1:8080` fixture stays enabled by default for development.
- **Image bytes:** fetch order:
  1. already-decoded image → canvas (works only if not tainted);
  2. content-script `fetch` (same-origin);
  3. service-worker `fetch` with host permission for the image's origin
     (request that origin's permission as part of the opt-in when it differs,
     e.g. a CDN).
  Report a clear "image cannot be read" error if all fail. Never send cookies to
  the backend; the backend still only receives image bytes.
- Keep the `host_permissions` for the backend loopback URL only.
- **Privacy:** nothing is injected into a site the user did not enable.

Acceptance: unit tests for the permission/registration logic and the fetch
fallback order (mocked `chrome.*`); fixture still works; the owner verifies on
at least one real manga/manhwa site of their choosing (record which, by type
not URL, if they prefer).

## C.4 Development UI cleanup

- The Phase 3.3 debug card and Alt+Click result card become **off by default**
  behind a `debugMode` setting (popup → "Developer options"). Alt+Click
  translate stays available.
- No debug-only strings visible to normal users.

## C.5 Accessibility

- Overlays: translated text readable by screen readers (e.g. `role="note"` /
  `aria-label` on the layer mentioning "Translation"), not just decoration.
- Feed panel: keyboard-operable open/close, focus moves into the panel on open
  and back to the toggle on close, `Escape` closes, entries reachable by Tab.
- Visible focus styles; contrast ≥ 4.5:1 for overlay and feed text; respects
  `prefers-reduced-motion` for any smooth scrolling.
- Popup: every control labelled (mostly done), status messages in `aria-live`.

## C.6 Obvious performance inefficiencies (not Phase 4.5)

Only cheap, measured wins, e.g.:

- skip re-encoding: send the original bytes when the format is already
  accepted, avoid base64 round trips if the message path allows binary;
- don't fetch/translate images that become hidden or are replaced before their
  turn (verify the queue's skip-on-detach covers `display:none`);
- verify cache hits on page reload (same image → backend cache hit) and
  report the timing.

Anything needing model/runtime changes belongs to Phase 4.5. Record before/after numbers.

## C.7 Browser compatibility

- Load the unpacked extension in **Chrome** and **Edge** (both Chromium); note
  the minimum version required by the APIs used (`scripting.registerContentScripts`,
  `optional_host_permissions`) in `manifest.json` (`minimum_chrome_version`).
- Firefox/Safari are out of scope for Phase 3.
- Bump `manifest.json` `version` to `0.2.0` when Phase 3.7 is complete.

## C.8 Phase 3.7 acceptance

- All extension tests pass, with new tests for C.1–C.6.
- `pytest` green; integration suite green via the single command from B.1.
- Owner runs the updated manual checklist in `dev/test-site/README.md` in Chrome
  (and Edge if available) and on one real site, and reports the result.
- No new raw backend error text, request IDs, or bboxes reach the normal UI.

---

# PART D — DOCUMENTATION

Update as each part lands (not all at the end):

- `docs/ROADMAP.md`: Phase 3.7 checklist with `[x]`/`[ ]` per C-milestone; add a
  "Phase 3.7 validation record"; mark the Phase 3 → Phase 4 gate items.
- `docs/HANDOFF.md`: current state, environment (Python 3.13), resolved issues,
  next action.
- `README.md`: setup on Python 3.13, the integration-test command, how to enable
  the extension on a site.
- `docs/PERFORMANCE.md`: new-runtime benchmark next to the old numbers.
- `docs/API.md`: only if an additive API change was made.
- `dev/test-site/README.md`: manual checks for offline/resume, retry, per-site
  opt-in, debug mode, keyboard/feed accessibility.

---

# PART E — PHASE 3 → PHASE 4 GATE

Phase 3 is complete when all of these are true and recorded in `docs/ROADMAP.md`:

```text
[ ] Python 3.13 environment is the only project environment, tests green
[ ] integration suite runs with one command
[ ] auto-mode false-positive fix verified on real samples
[ ] 3.7 reliability work finished (C.1–C.7)
[ ] overlay ownership, lazy queue, feed stable (no regressions)
[ ] real Chromium verification complete (fixture + one real site)
[ ] major Phase 3 regression tests passing
```

Then, and only then, Phase 4 starts at **4.1 Smart Typesetting** with its own brief.

---

# CHECKPOINTS THAT NEED THE PROJECT OWNER

Stop and ask at these points:

1. Before Part A if paddlepaddle now supports Python 3.14 (version choice).
2. If anything in Part A wants to download model files.
3. If transformers 5.x breaks Marian (accept the 4.x pin?).
4. Before coding C.3 if the per-site design above has to change.
5. Manual browser verification after C.8 (only the owner can confirm).

---

# EXPECTED REPORT AFTER EACH PART

1. What changed (files and why).
2. Commands run and their exact results (test counts, `/ready` output, timings).
3. Anything skipped or deferred, and why.
4. New dependencies or version pins and why.
5. What the owner needs to check manually.
6. Updated status line, e.g.
   `Part A [x] · Part B [~] · 3.7: C.1 [ ] C.2 [ ] …`
