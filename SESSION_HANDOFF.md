# Auto Comic Translator — Session Handoff

Written: 2026-12-03, last updated 2026-12-04 03:11 IST. Read this first when you come back. It says where the project is, what
was done in the last stretch of work, what is verified and what is not, and what to do next.

Deeper references (this file points to them rather than repeating them):

| Need | File |
|---|---|
| Plan and status of every phase, milestone briefs, known limits | `docs/ROADMAP.md` |
| Detailed engineering log, bugs found/fixed, per-phase notes | `docs/HANDOFF.md` |
| HTTP contract (`/translate`, regions, `bubble`, `panel`, `layout`) | `docs/API.md` |
| Measurements and speed history | `docs/PERFORMANCE.md` |
| **Working brief for 4.4 → Phase 5, with decisions D1-D5 and a STATUS block** | `prompt.md` |
| Manual browser checklist (checks 1-56) | `dev/test-site/README.md` |

---

## 0. LATEST - 2026-12-04, 03:11 IST (+05:30). Start here.

Stopped for the day in the middle of **Phase 4.6** (translation model comparison).

### Where we stopped
- **4.5 is built** (oneDNN OCR, PaddlePaddle 3.2.2). Typical page about twice as fast on the
  samples, output unchanged. `.venv` already updated.
- **4.6 comparison mostly run.** No challenger scored so far beats MarianMT in any language, so
  **MarianMT stays for now**. Full tables: `docs/TRANSLATION_MODELS.md`.

| chrF++ / COMET (provisional) | ja | ko | zh |
|---|---|---|---|
| MarianMT (current) | 31.9 / 0.685 | 41.9 / 0.764 | 43.2 / 0.783 |
| opus-big (zh only) | - | - | 35.6 / 0.770 |
| M2M100 418M | 23.1 / 0.628 | 27.6 / 0.708 | 34.9 / 0.716 |
| ELAN-MT (ja only) | 21.1 / 0.596 | - | - |
| FuguMT (ja only) | not scored yet | - | - |

- **Owner's limit:** a user downloads at most **2 GB** of translation models (today 0.9 GB).
- **4 beams instead of 6** (not adopted, owner decides; recommended): quality level, 10 lines
  take 3.29 -> 1.80 s (ja), 2.40 -> 1.81 s (ko), 2.94 -> 2.26 s (zh); 15 of 153 lines change.
  No extra download. Adopting it means bumping `CACHE_PIPELINE_VERSION`.
- The last run (rerun with the game closed) was **stopped by Claude Code because the system ran
  critically low on memory**. Only the four MarianMT runs had finished.
- 2026-12-04: deleted the two useless downloads (Qwen3.5 0.8B, too slow on CPU; the Korean
  opus-tc-big, broken as published). Everything else is kept.

### Nothing since commit `9ff135f phase 4.3` is committed
That commit holds the work up to 4.4. Uncommitted: all of 4.5 and the start of 4.6
(see `git status`).

### Last test results
Backend 365 passed / 15 skipped, extension 429 passed, real-model integration 15 passed (all
after 4.5). The comparison tool's 29 tests passed on 2026-12-04; the full suites were **not**
rerun after they were added (4.6 has not changed backend or extension code).

### What we do next, in order
1. Commit 4.5 and the 4.6 start (when the owner asks).
2. Owner decides: switch to 4 beams? 
3. Finish the comparison (close heavy apps first; scoring needs about 3 GB of free RAM). The
   stored candidate results are partly stale, so rerun all four:
   ```
   .venv\Scripts\python scripts\compare_translators.py translate fugumt opus-big elan-bt m2m100-418m --threads 6
   %USERPROFILE%\.cache\act-eval-venv\Scripts\python.exe scripts\compare_translators.py score
   ```
   If Claude Code stops it for low memory again, run these in your own PowerShell window.
4. Owner reviews the reference translations (`tests/data/translation_reference/*.json`,
   drafted by Claude). More Korean and Chinese screenshots in `datas/` would help: the samples
   hold only 4 ko and 12 zh regions, the other lines are written.
5. Record the model decision (FuguMT is CC-BY-SA: owner's call even if it wins). If nothing
   wins, 5.3 (adopting a model) is skipped.
6. Rest of 4.6: join sentences split across bubbles (5.4; plain joining hurt ja and zh with
   MarianMT) and a glossary for names (5.5). Brief: `prompt.md` section 5.
7. Phase 4.7, clean bubbles. Then the owner's browser checks for 4.1-4.7 (the gate), then
   Phase 5, the small GitHub release.

### On this machine, outside the repository
| What | Where | Size | Needed for |
|---|---|---|---|
| Candidate models (m2m100, opus-big zh, elan, fugumt) | `%USERPROFILE%\.cache\act-eval-models` | about 3.1 GB | step 3 |
| COMET scoring model | `%USERPROFILE%\.cache\huggingface\hub` | 2.2 GB | step 3 |
| Scoring environment | `%USERPROFILE%\.cache\act-eval-venv` | 0.9 GB | step 3 |

All three can be deleted once the model decision is recorded; users never download them.

---

## 1. What the project is

A local-first browser extension that translates comics on the page you are reading.
A Chromium MV3 extension finds comic images, sends them to a local FastAPI backend, which runs
OCR (PaddleOCR), translates (MarianMT, offline), and returns regions with positions. The
extension draws the English over the image and also lists it in a translation feed.
Nothing leaves the machine; no paid or cloud service is required.

## 2. Where it stands

```text
Phase 1-3.6   backend, extension, overlay, feed                 [x] done, verified by owner (2026-10-01)
Phase 3.7     reliability / performance / polish                [x] built; owner reports it works in Chromium; Edge untested
Environment   .venv upgraded to Python 3.13.15                  [x] done
Fast mode     UI option + per-request OCR profile               [x] done
Per-site      "Enable on this site" opt-in                      [x] done
Phase 4.1     smart typesetting                                 [~] BUILT, not verified in a browser (checks 27-32)
Phase 4.2     speech bubble / text area detection               [~] BUILT, not verified in a browser (checks 33-38)
Phase 4.3     panels + reading order                            [~] BUILT, not verified in a browser (checks 39-44)
Phase 4.4     chapter state, reading ahead                      [~] BUILT, not verified in a browser (checks 45-53)
Phase 4.5     chapter performance (faster OCR)                  [~] BUILT, not verified in a browser (checks 54-56)
Phase 4.6     context-aware local translation                   [~] model comparison started, no decision
Phase 4.7     native-looking rendering / text cleanup           [ ] not started
Phase 5       release v1.0.0 on GitHub (re-planned, small)      [ ] after the Phase 4 -> 5 gate
```

Commit state and next steps: section 0.

## 3. What was done, in order

### A. Environment and known issues
- `.venv` moved to Python 3.13.15 with the newest working stack: PaddleOCR 3.7.0,
  PaddlePaddle 3.2.2 (since 4.5), transformers 5.25, torch 2.15 (CPU), numpy 2.3.5, one OpenCV
  distribution (contrib 4.10). The PaddleOCR 2.x code path was removed.
- Known issues fixed (auto-mode merge logic): script-based language labelling, dedup ranking by
  script tier, a minority-script floor, and a filter for wrong-reader fragments
  (`AUTO_FOREIGN_READER_MIN_CONFIDENCE = 0.9`).
- oneDNN crashes on PaddlePaddle 3.3.1, so PaddlePaddle is held at 3.2.2 with oneDNN on (4.5).

### B. Phase 3.7 and extension features
- Reliability and polish (error info, status badge, popup status, double-injection guard).
- **Fast mode**: OCR profile `accurate` (default) or `fast`, selectable in the popup, sent per
  request (`use_ocr_profile` via contextvars; separate cached reader per profile). Env:
  `ACT_OCR_PROFILE`.
- **Per-site opt-in**: `optional_host_permissions`, `scripting.registerContentScripts`,
  `activeTab`, a site registry, and worker-side image fetch for cross-origin CDNs.
- Manifest is v0.2.0, `minimum_chrome_version` 96.

### C. Phase 4.1 — smart typesetting (`extension/lib/typesetting.js`)
Fits English into the space available: the box only grows, wraps by measurement on whole
words, avoids neighbours, grows in the direction with room, relaxes if it would truncate, and
truncates only as a last resort. Wired into the overlay renderer behind `setSmartTypesetting`.

### D. Phase 4.2 — bubble detection (`backend/bubbles.py`)
Classical OpenCV, no model. Samples a colour ring just outside the text, flood-fills in Lab,
rejects leaks, grows the largest inscribed rectangle. Adds `regions[].bubble`, groups OCR lines
by bubble instead of only by height, and feeds the typesetter a real available area
(`data-act-in-bubble`). Switch: `ACT_BUBBLE_DETECTION=false`.
Also: the translation model's output is capped (3x input + 16 tokens), texts are batched by
length, and babble is replaced with a `fallback`. This took the slowest dense page's
translation stage from 114 s to 9.6 s.

### E. Phase 4.3 — panels and reading order (`backend/layout.py`)
- `order_boxes`: XY-cut ordering, rows top to bottom, columns right to left for vertical text.
- `detect_panels`: recursive XY-cut over an ink mask (white gutters first, then black), size
  gates so small crops are one panel. `order_page`: panels in reading order, then regions
  inside each panel. Japanese pages read right to left, others left to right.
- API: `regions[].panel` and top-level `layout` (additive; CLI JSON unchanged). Regions are
  returned in reading order and the feed shows them in that order. Switch:
  `ACT_LAYOUT_ANALYSIS=false`. Analysis failure never fails a request.
- Cache pipeline version is now **7**, and the layout config is part of the cache fingerprint.

### F. Bugs found and fixed (details in `docs/HANDOFF.md`)
1. Merged line order, a regression from my own 4.2 grouping: lines were joined by left edge, so
   a centred Korean caption lost its first line and Japanese columns read backwards.
2. The proximity fallback grouped lines by shared height only, however far apart sideways.
   On `datas/japanes/Screenshot 2026-06-29 122805.png` it merged the real word `お湯を…` with
   noise fragments up to 230 px away; the model babbled, the region became a fallback, and the
   cache (which refuses results containing a fallback) missed. Fixed with
   `text_group_max_gap_factor` (default 3; 0 restores the old behaviour).
3. Panel detection false starts: a dark browser bar taken as the page background, a margin
   aborting a cut, small text crops over-cut.
4. Earlier: skinny word-splitting typesetting boxes, truncation, translation slowness from
   junk fragments babbling to 512 tokens, stale servers on port 8000 giving invalid results,
   shell heredoc corruption of files (use the Write/Edit tools, not heredocs, for non-ASCII).

## 4. Verification status

**After Phase 4.5 (2026-12-03):** backend 365 passed / 15 skipped, extension 429 passed,
integration 15 passed, sample output unchanged; OCR about 3x faster on the samples. Run
`uv pip install -r requirements.txt` (PaddlePaddle is now 3.2.2). Next: Phase 4.6
(`prompt.md` §5). Details: `docs/HANDOFF.md` "Phase 4.5". Older entries follow.

**After Phase 4.4 (2026-12-03):** backend 357 passed / 15 skipped, extension 429 passed,
integration 15 passed, sample output unchanged. Details of 4.4: `docs/HANDOFF.md` "Phase 4.4".
Work after commit `4983f45` is not committed yet. Next: Phase 4.5 (`prompt.md` §4). The
table below is the earlier, pre-4.4 record.

| Suite | Result (2026-12-03) |
|---|---|
| Backend unit (`pytest`) | 336 passed, 15 skipped |
| Extension (`node --test "tests/extension/*.test.js"`) | 377 passed |
| Real-model integration (`pytest tests/integration -m integration`) | 15 passed (about 2.5 minutes) |
| Owner browser checks 27-44 | **not run** |
| Edge | **never tried** |

## 5. How to run things

All commands from the project root, with the venv Python.

```text
Start backend      .venv\Scripts\python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
Backend tests      .venv\Scripts\python -m pytest -q
Integration tests  .venv\Scripts\python -m pytest tests/integration -m integration -q -p no:cacheprovider
Extension tests    node --test "tests/extension/*.test.js"
Load extension     chrome://extensions -> Developer mode -> Load unpacked -> extension\
```

Environment switches: `ACT_BUBBLE_DETECTION`, `ACT_LAYOUT_ANALYSIS`, `ACT_OCR_PROFILE`, `ACT_OCR_ONEDNN`,
`ACT_CACHE_ENABLED`, `ACT_CACHE_PATH`, `ACT_HOST`, `ACT_PORT`, `ACT_MAX_CONCURRENT_INFERENCE`.

Cautions:
- **Restart the backend after any backend change.** A stale server on port 8000 once produced
  results that looked like regressions. Check what is listening before trusting a result.
- The cache is keyed by a config fingerprint plus `CACHE_PIPELINE_VERSION`, so old results are
  not reused after a version bump. Change the pipeline's output and you must bump it.
- Sample images are in `datas/` (japanes, korean, chinese). The measurements in the docs refer
  to files like `Screenshot 2026-06-29 122805.png`.

## 6. What is left, in priority order

The order of work is in section 0. Details for the owner's browser check, which the owner
runs once, after 4.7:

### 1. Owner: browser verification (the Phase 4 -> 5 gate)
1. Run `uv pip install -r requirements.txt` if the environment is older than 4.5, restart
   the backend, reload the unpacked extension, reload the page.
2. Run checks **27-56** in `dev/test-site/README.md` (and 1-26 if not done since 3.7).
3. Compare against the off switches (`ACT_BUBBLE_DETECTION=false`,
   `ACT_LAYOUT_ANALYSIS=false`, `ACT_OCR_ONEDNN=false`) and report any page where the new
   behaviour is worse.
4. Try Edge once, and one real comic site (the checks so far used the local fixture).

### 2. Known limits to fix or accept (all measured, none hidden)
- **Bubbles:** an area is found for roughly 60% of regions. Big bubbles around short text, text
  on artwork and bubbles with broken outlines get none, and the generic 4.1 layout applies.
- **Text with no bubble** is grouped by height with the new sideways limit. Two columns of one
  bubble with no detected bubble (`お湯を…` beside `ちょうど沸騰した` on 122805) stay two regions,
  so the sentence is translated in two pieces. A real fix needs better bubble detection on
  screentone backgrounds.
- **Noise on artwork** (sound effects, screentone fragments) still produces junk regions. A
  region mixing real text with noise can come back as a `fallback`. Since 4.4 (decision D1)
  results whose only fallbacks are rejected babble are cached; missing or failed models are not.
- **Panels:** found on clean white-gutter pages (122754 -> 5, 122757 -> 3, 122805 -> 2). Pages
  with black bands or non-white gutters (122747, 122810) report one panel; borderless or
  overlapping panels are not found; large text-only crops can be over-split, so treat
  `layout.panels` as a hint.
- **Reading order within a panel** is geometric, so noise can be read before dialogue. The
  direction is a page-level guess from the dominant language (`ja` -> right to left).
- **Translation quality** is limited by MarianMT on short or fragmentary text. Context-aware
  translation is a later milestone.
- No ground truth exists for bubbles, panels or order; evidence is synthetic scenes plus looking
  at real pages. If accuracy matters, hand-label a few pages and measure.

### 3. Remaining roadmap

Rest of 4.6, then 4.7, the gate, and Phase 5 (freeze to 1.0.0, `uv`-based setup scripts,
install and troubleshooting docs, clean-machine test, GitHub Release; no Chrome Web Store,
paid signing or `.exe`). Briefs and decisions D1-D5: `prompt.md`.

## 7. Suggested way to resume

1. Read section 0, then `git status` and `git log --oneline -3`.
2. Check that port 8000 has no stale backend, then run the suites (section 5) and compare
   with the results in section 0. If anything differs, find out why before changing code.
3. Continue with "What we do next" in section 0.

## 8. Working notes for whoever picks this up

- The docs are the source of truth for contracts; update `docs/API.md` whenever a response
  field changes, and bump `CACHE_PIPELINE_VERSION` when output changes.
- Keep new response fields additive and nullable, and keep an off switch for each heuristic
  stage, as 4.2 and 4.3 do. A heuristic that fails must fall back to the previous behaviour,
  never fail the request.
- On Windows, do not write non-ASCII files through shell heredocs; the file was corrupted more
  than once that way. Use proper file tools.
- Test the real-model integration suite after any pipeline change. Unit tests alone missed the
  proximity-grouping bug; the cache integration test caught it.
