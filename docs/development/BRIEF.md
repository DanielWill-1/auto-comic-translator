# Auto Comic Translator — Working Brief: Phase 4.4 → Phase 5 (Release)

> **Paths in this document are as they were when written.** On 2026-12-04 the repository
> was reorganised; the table of moves is in [`HANDOFF.md`](../../HANDOFF.md).

Written: 2026-12-03. Replaces the previous brief (environment upgrade, Phase 3.7, 4.1-4.3),
which is in git history at commit `4983f45`.

How to use this file: work top to bottom, one milestone at a time. Update the STATUS block
when a milestone changes state. Read `SESSION_HANDOFF.md` first if you are new to the project.

## STATUS (updated 2026-12-04)

```text
DONE (committed in 4983f45)
  Phase 1-3.6   backend, extension, overlay, feed           [x] verified by owner 2026-10-01
  Phase 3.7     reliability, fast mode, per-site opt-in     [x] owner: "works" in Chromium; Edge untested
  Phase 4.1     smart typesetting                           [~] built, owner check deferred to Phase 4 gate
  Phase 4.2     bubble / text-area detection                [~] built, owner check deferred to Phase 4 gate
  Phase 4.3     panels + reading order                      [~] built, owner check deferred to Phase 4 gate

TO DO (this brief)
  Phase 4.4     chapter / session state                     [~] built (checks 45-53 at the gate)
  Phase 4.5     performance for a whole chapter             [~] built (checks 54-56 at the gate)
  Phase 4.6     translation model comparison + context      [~] built: MarianMT kept, 4 beams, glossary; 5.4 not built (checks 57-60)
  Phase 4.7     clean bubble rendering (hide source text)   [~] built (checks 61-66 at the gate)
  UI redesign   popup, icons, in-page styles (owner design) [~] built (checks 67-75 at the gate)
  Repo prep     README rewritten, archive/, OCR setup script  [x] 2026-12-04
  GATE 4 -> 5   owner verifies everything 4.1-4.7           [x] owner report 2026-12-04, not itemised
  Phase 5.1     freeze and clean up                         [x] 2026-12-04
  Phase 5.2     setup / start / uninstall scripts           [~] built; setup steps 1-4 run, rest unrun
  Phase 5.3     release documentation                       [x] 2026-12-04
  Phase 5.4     release check and publish                   [ ] not released

DECISIONS D1-D5 answered by the owner 2026-12-03 (see section 9).
```

Last automated results (after 4.7, 2026-12-04): backend 412 passed / 15 skipped, extension 453
passed, real-model integration 15 passed. Sample evaluation (26 pages, 132 regions, 2
fallbacks): same text as after 4.6. The 4.6 model comparison is closed and its tool removed
(docs/TRANSLATION_MODELS.md). **Next: the owner's gate (section 7).**

**Repository prep (2026-12-04).** Legacy and unused files moved to `archive/` (left out of
release downloads). README rewritten with install and run steps. Already in place for
section 8: `scripts/download_ocr_models.py` (5.2 step 3 can call it; PaddleX stores the
models in `~/.paddlex/official_models`, movable with `PADDLE_PDX_CACHE_HOME`), and both
download scripts work with redirected output. 5.3 still has to shorten the README into
`INSTALL.md` and friends. Results after the prep: backend 420 passed / 15 skipped,
extension 484, real-model integration 15.

---

# 1. WHERE WE STOPPED

- Phase 4.1-4.3 are built and tested by automation and on the sample screenshots in `datas/`,
  never in a live browser. **The owner decided (2026-12-03) to verify once, after 4.7**, not
  after each milestone.
- Consequence of that decision: 4.4-4.7 stack on unverified work. To keep problems traceable,
  every milestone must keep an **off switch** and add its **manual checks** to
  `dev/test-site/README.md`, so the owner can bisect at the gate (turn stages off one by one).
- Open known limits carried forward (details: `SESSION_HANDOFF.md` §6.3, `docs/ROADMAP.md`):
  bubbles found for ~60% of regions; noise on artwork still creates junk regions; results that
  contain a `fallback` region are never cached (so such pages are retranslated every time);
  panels fail safe to one panel on black-band pages; MarianMT is weak on fragments.

# 2. HARD RULES (every milestone)

- Local-first: no cloud inference, telemetry, accounts or paid providers.
- **Translation requests never download models.** Downloading happens only in an explicit
  setup step (Phase 5) the user runs on purpose.
- API v1 stays frozen. Changes are **additive and nullable** and documented in `docs/API.md`.
- Every heuristic stage has an **off switch** (env var or setting) that restores the previous
  behaviour exactly, and a failure inside it falls back instead of failing the request.
- Bump `CACHE_PIPELINE_VERSION` whenever the pipeline's output changes.
- Every behaviour change gets automated tests. After each milestone run **all three suites**
  (backend, extension, real-model integration) and the sample evaluation (§3, step 0).
- No new dependency without a written reason (and a license check: no non-commercial licenses).
- Never claim a manual browser check passed unless the owner reported it.
- Don't rewrite historical records in the docs; add new ones.
- On Windows, write non-ASCII files with file tools, not shell heredocs (they corrupted files).
- Restart the backend after backend changes; check what is listening on port 8000 before
  trusting a result.
- **Don't over-engineer.** Build the smallest version that solves the stated problem; record
  bigger ideas under "later" instead of building them.

---

# 3. PHASE 4.4 — CHAPTER / SESSION STATE

**Problem.** Work is per image. Reloading a chapter shows nothing until each image is sent
again; there is no sense of progress through a chapter; images below the viewport are only
translated when scrolled to, so the reader waits on every page.

**What already exists (build on it, don't replace it).** The backend SQLite cache returns a
repeated image in ~40-50 ms, so reload is already cheap on the backend. The extension has a
lazy queue (`translation-queue.js`, 1 concurrent), a feed, and settings in
`chrome.storage.local`.

### Step 0 — make the sample evaluation durable (small tooling, do first)
The real-page evaluation scripts used for 4.2/4.3 lived in a temp folder. Commit one script,
`scripts/eval_samples.py`: run the full pipeline over `datas/**` (or a chosen subset), print per
page region count, order, panel, bubble count, statuses and translations, and timings, and
write a JSON snapshot. Used after every milestone to compare before/after. No new dependency.

### Build
1. **Chapter identity.** A chapter is the page URL without its fragment (and without known
   tracking query parameters). Images are identified by their resolved `src` URL; the
   backend's image hash stays the true cache key.
2. **Chapter record** in `chrome.storage.local`: chapter id, title, languages, image list in
   DOM order with status per image (`pending / done / failed / no-text`), last-visited time,
   and the furthest image read. **No translation results are stored in the extension**; the
   backend cache already holds them.
3. **Resume on reload/revisit.** Images marked `done` are re-requested at once (cache hits,
   fast) so overlays appear without waiting for scroll.
4. **Translate ahead.** When the reader is on image N, queue N+1..N+k (default k = 2,
   setting) at low priority behind visible images. This is the visible speed win for 4.4.
5. **Progress.** Popup shows "chapter: 12 / 40 translated, 1 failed"; a "retry failed" button;
   a "forget this chapter" button.
6. **Housekeeping.** Keep at most 50 chapter records (least recently visited dropped). A
   "clear all chapter data" control in settings.
7. **Cache reuse policy (D1, decided).** Cache results whose fallbacks come from the babble
   guard (deterministic); never cache results whose fallbacks come from a missing or failed
   model (transient). Needs an internal fallback reason; the public
   `translation_status` stays as it is.

### Out of scope
Accounts, sync, server-side chapter storage, chapter navigation across different URLs
(next/previous chapter links), storing images.

### Acceptance
- Tests: chapter id normalisation; record create/update/eviction; resume requests only
  `done` images first; translate-ahead never starves visible images; progress counts; forget
  and clear; storage failures don't break translation. Backend: D1 caching rules.
- Off switch: setting "Translate ahead" off and "Remember chapters" off restore 4.3 behaviour.
- Manual checks added (45+): reload a half-read chapter, see overlays return quickly, see
  progress in the popup, scroll and notice the next page is ready.

---

# 4. PHASE 4.5 — PERFORMANCE FOR A WHOLE CHAPTER

**Problem.** A dense manga page takes ~8-25 s end to end on CPU (OCR is most of it); a
40-page chapter is minutes. With translate-ahead (4.4) the target becomes: **the next page is
usually ready before the reader reaches it.**

### Approach: measure first, then take the cheapest wins
1. **Benchmark a chapter.** Extend `scripts/benchmark.py` (or `eval_samples.py`) with a
   chapter mode: N sample pages in sequence, cold and warm, explicit language vs auto, accurate
   vs fast. Record in `docs/PERFORMANCE.md` (keep cold / warm / cache hit / auto / explicit
   separate, as today).
2. **Candidate wins, in order (stop when the target is met):**
   - Skip images with no text quickly (cheap detection pass or size/aspect gates) so
     decorative images don't occupy the queue.
   - Downscale very large images before OCR to a tested maximum side, mapping boxes back.
   - Reuse preprocessing between bubble detection, layout and OCR (decode once).
   - Batch translation across all regions of a page (partly done in 4.2), and keep models warm.
   - Allow 2 concurrent requests when the machine has the cores (`ACT_MAX_CONCURRENT_INFERENCE`
     already exists): measure, don't assume.
   - Only if still short: try ONNX Runtime or int8 quantization for MarianMT (translation is
     the cheap part, so likely not needed), then for OCR.
3. Any adopted change must show the measured gain and unchanged output on the samples
   (`eval_samples.py` diff), or a documented, accepted quality trade-off.

If 4.6 adopts a different translation model, rerun the chapter benchmark afterwards: the
budget set here applies to it.

### Out of scope
GPU support as a requirement, switching OCR engines, rewriting the pipeline.

### Acceptance
Chapter benchmark before/after in `docs/PERFORMANCE.md`; all suites green; sample output
unchanged or differences explained.

---

# 5. PHASE 4.6 — TRANSLATION QUALITY: MODEL COMPARISON + CONTEXT

**Problem.** Two separate problems:
1. **The model was never compared.** MarianMT (`Helsinki-NLP/opus-mt-{ja,ko,zh}-en`) was picked
   to get something working, not because it was measured to be the best local option. It is
   weak on short, casual, fragmentary comic dialogue.
2. **Each region is translated alone**: sentences split across bubbles come out in pieces,
   names and terms drift.

The model question comes first: whether a better model handles context natively changes how
much of the context work is needed.

### 5.1 Reference set (build first; everything below is scored on it)
- **About 150 lines: 50 Japanese, 50 Korean, 50 Chinese**, taken from the OCR output of the
  samples in `datas/` (so they include real OCR noise and fragments), plus a few multi-bubble
  sequences in reading order (to test context later).
- Each line gets a reference English translation. Claude drafts, **the owner reviews**: the
  references decide the winner, so they must not simply favour one model's style.
- Stored in `tests/data/translation_reference/` as JSON (source, language, reference, the
  sample page it came from, and a sequence id for multi-bubble runs).
- Tag each line: `dialogue / short / sfx / name / fragment`, so results can be read per kind.

### 5.2 Proper model comparison (owner decision D2: yes, do it properly)
A standalone evaluation script, `scripts/compare_translators.py`. It is **not** part of the
pipeline and its dependencies go in `requirements-dev.txt` only. It translates the reference
set with each candidate and writes a report.

**Candidates.** Search Hugging Face at evaluation time for the newest options. The groups to cover:

| Group | Examples to look for (verify they exist and check the license on the model card) |
|---|---|
| Baseline | current `Helsinki-NLP/opus-mt-ja-en`, `-ko-en`, `-zh-en` |
| Bigger OPUS-MT | `Helsinki-NLP/opus-mt-tc-big-*` variants for these pairs, where they exist |
| Multilingual MT | `facebook/m2m100_418M` / `m2m100_1.2B`; `facebook/nllb-200-distilled-600M` / `1.3B`; `google/madlad400-3b-mt` |
| Small local LLMs | current small instruct models (roughly 0.5B-4B) with good CJK coverage, run on CPU through `transformers` first; a GGUF runtime (e.g. llama.cpp bindings) only if `transformers` is too slow and the quality gain is worth a new dependency |
| Manga-specific | any openly licensed ja→en model trained on manga/light-novel text, if one exists with a clear license |

At most **2-3 per group** make the final run. Anything that cannot run on the owner's CPU in
reasonable time is dropped early, with the reason recorded.

**What is measured, per model and per language:**
- **Quality, automatic:** chrF++ (sacrebleu) and COMET (e.g. `Unbabel/wmt22-comet-da`; the
  evaluator model is downloaded once, for evaluation only). Report both, broken down by tag.
- **Quality, human:** a **blind side-by-side** sheet of about 40 lines. The owner picks the
  better translation without knowing which model wrote it. This decides close calls.
- **Cost on CPU:** model load time, time per line, time for a typical page's batch, peak RAM,
  disk size.
- **Robustness:** rate of empty output, copied source and babble (the existing
  `looks_degenerate` check) on noisy fragments.
- **License:** taken from the model card. **NLLB-200 is CC-BY-NC (non-commercial)** and some
  LLM licenses carry restrictions. The project is open source and free, so a model is adopted
  only under a permissive license (Apache-2.0, MIT, CC-BY, or similar). Non-permissive models
  may be measured for reference only, and the owner decides if one is clearly the best.

**Decision rule (written down before the run):** adopt a model for a language only if it
- beats MarianMT clearly on that language (chrF++ and COMET both higher, and preferred in the
  blind review),
- keeps a page's translation inside the 4.5 time budget on the owner's machine (or the owner
  accepts the slowdown), and
- is permissively licensed.

The winner may differ per language. If nothing clears the bar, keep MarianMT and record why.

**Report:** `docs/TRANSLATION_MODELS.md`, with the table, per-tag results, cost, licenses, the
blind-review outcome, the decision, and how to rerun.

### 5.3 Adopt the winner (only if one clears the bar)
- Add it as a new `TranslationProvider` (the protocol already exists in `backend/translate.py`),
  selectable **per language** in config. MarianMT stays as the fallback and behind an off switch.
- Model files are fetched only by `scripts/download_models.py` / setup, never during a request.
- The cache fingerprint includes the provider and model, so switching never reuses stale
  translations (the fingerprint already has the shape for this).
- Keep the existing guards: output length cap, babble detection, fallback status.

### 5.4 Context: sentence continuation
Using 4.3's reading order: when a region does not end a sentence (no `。！？!?…` and similar)
and the next region in the same panel continues it, translate them together and split the
English back over the two regions. If splitting reads badly, put the joined translation in the
first region and a continuation marker in the second; let the reference set's multi-bubble
sequences decide. An LLM winner may take the previous 1-2 regions as context instead. Measure
both ways on the sequences.

### 5.5 Glossary
A per-user term list (source → English, for character names and recurring terms) in extension
settings. It is sent with the request and applied with placeholder substitution so the model
cannot mangle names. Add a per-chapter glossary only if it is trivial on top of 4.4.

### Out of scope
Cloud or paid APIs, any model that needs a GPU, full-chapter context, fine-tuning our own model.

### Acceptance
- `docs/TRANSLATION_MODELS.md` holds the comparison and the decision.
- The reference-set scores before and after 4.6 are recorded.
- Tests cover the provider selection, glossary substitution and continuation splitting.
- Off switches (`ACT_CONTEXT_TRANSLATION=false`, an empty glossary, provider = marian) restore
  the 4.5 behaviour.
- The cache fingerprint includes the provider and model. The glossary is either in the
  fingerprint or applied after the cache lookup.

---

# 6. PHASE 4.7 — CLEAN BUBBLE RENDERING

**Problem.** English is drawn over the Japanese/Korean/Chinese text, so both show and the page
looks annotated rather than translated.

### Build (simple cases only)
1. **Backend:** for regions with a detected bubble (4.2), also return the bubble's fill colour
   (the ring colour 4.2 already samples): additive field `regions[].bubble_fill` as `#rrggbb`
   or `null`.
2. **Extension:** when `bubble_fill` is present and "Clean bubbles" is on, paint an opaque
   patch in that colour over the source-text area (union of the region's line boxes, slightly
   padded, clipped to the bubble), then typeset the English on it. Regions without a bubble
   keep today's look.
3. **Safety:** never cover outside the bubble area; if the fill is not near-uniform (gradient,
   screentone) do not clean that region. Easy toggle in the popup to compare with the original.
4. **Later, not now:** classical inpainting (`cv2.inpaint`) for text on artwork, returned as an
   image patch. Record as a follow-up unless the simple version is done early and it is cheap.

### Out of scope
Generative/AI inpainting, redrawing sound effects, matching the original font.

### Acceptance
Synthetic tests (white, tinted, dark bubbles; gradient refused); extension tests that the patch
stays inside the bubble and is removed with the overlay; off switch restores 4.6 look; manual
checks added.

---

# 7. GATE: PHASE 4 → PHASE 5 (owner)

Before Phase 5 starts:
1. Owner runs `dev/test-site/README.md` checks 27 onward (4.1-4.7) in Chrome, once in Edge,
   and on one or two real comic sites. Uses the off switches to tell which stage causes any
   problem.
2. Fix what the checks find (bugs first; tuning only from real pages).
3. All automated suites green; `eval_samples.py` snapshot reviewed.
4. Record the gate in `docs/ROADMAP.md` the same way the Phase 3 → 4 gate was recorded.

---

# 8. PHASE 5 — RELEASE v1.0.0 (deliberately small)

**Goal:** someone who is not the developer can install it on Windows, use it and uninstall it,
by following one page of instructions. That is the whole phase.

**Ground rules (owner, 2026-12-03):**
- **Open source, zero cost to the owner.** Distribution is GitHub only.
- **No Chrome Web Store**: it charges a developer fee.
- **No paid code-signing certificate** and no paid hosting.
- **No installer `.exe`.** The release is the repository plus a zip.
- Documentation is part of the deliverable, not an afterthought.

The 10-milestone Phase 5 in `docs/ROADMAP.md` was replaced by this plan on 2026-12-03 (the
roadmap records the change).

### 5.1 Freeze and clean up
- Version 1.0.0 in `extension/manifest.json`, backend `/health`, docs.
- Developer-only UI hidden behind a debug setting; remove dead code and stale flags.
- Permissions review:
  - keep only the permissions that are used;
  - the backend listens on loopback only;
  - CORS stays limited to the extension;
  - confirm the request size limits that already exist.
- `PRIVACY.md`: nothing leaves the machine; what the cache stores, where it lives and how to
  clear it; that model files are downloaded once from Hugging Face / PaddleOCR during setup.
- `THIRD_PARTY_LICENSES.md`:
  - the licenses of the models the setup downloads (MarianMT or the 4.6 winner, PaddleOCR
    models);
  - the licenses of `uv` and the main Python packages.

  Models are not committed to the repository; they are downloaded by the user's setup.
- Confirm `.gitignore` covers everything generated (models, cache, venv, eval snapshots).

### 5.2 One-click setup and start (Windows), using `uv` (owner decision D4)
Why `uv`: it downloads a private copy of the right Python version and creates the environment
itself, so the user installs nothing by hand and the system Python, if there is one, is not
touched. It is free and open source (MIT / Apache-2.0).

- **`setup.bat`** (a thin wrapper around `setup.ps1`), each step printing what it does:
  1. If `uv` is missing, explain what it is and install it with the official installer after
     the user confirms.
  2. `uv` installs the pinned Python version (3.13) and creates `.venv` from the pinned
     requirements.
  3. Downloads the translation models (`scripts/download_models.py`) and the PaddleOCR models,
     **once, here**. First confirm where PaddleOCR 3.x stores them, and keep them inside the
     project folder if possible so uninstall is clean.
  4. Self-test: translate a bundled sample image and print "Ready" or a clear error with the
     next step.
  5. Re-running `setup.bat` is safe: it repairs what is missing and skips what is done.
- **`start-backend.bat`**: starts the server in a minimised window, says where the log is, and
  stops with a clear message if setup was not run.
- **Start with Windows (optional)**: setup offers to add a shortcut to the user's Startup folder.
  No service, no admin rights.
- **`uninstall.bat`** removes `.venv`, the downloaded models and the cache. It does not remove
  `uv` (that is shared and could be in use elsewhere). The docs say how to remove `uv` too.
- The extension's "backend not running" message points to `start-backend.bat`.

### 5.3 Documentation (D4: "keep proper documentation")
| File | Content |
|---|---|
| `INSTALL.md` | One page, with screenshots: download the release, run `setup.bat`, load the extension (Developer mode → Load unpacked), enable it on a site, first translation. Explains the expected Windows warnings: SmartScreen / "downloaded file" prompts for unsigned scripts, and Chrome's developer-mode extension notice. Says why they appear (no paid signing or store) and that they are expected. |
| `docs/SETUP_DETAILS.md` | What setup does step by step and **how to do every step by hand without the script** (for people who don't run scripts they haven't read). Where Python, the environment, models, cache and logs live. How to update: download the new release, re-run setup (the cache is versioned, so old results are not reused). |
| `TROUBLESHOOTING.md` | Backend not running; port 8000 already in use; model missing; setup failed half-way (re-run it); first page slow (models loading); a site doesn't work (enable on this site); antivirus or SmartScreen blocking. |
| `README.md` | Short: what it is, a screenshot, supported languages, honest known limitations (from the gate), links to the docs above. |
| `CONTRIBUTING.md` (short) | How to run the tests and the dev setup, so others can help. It is open source. |

Why a zip and not a `.crx`: Chrome on Windows does not install self-hosted `.crx` extensions
from outside the store. "Load unpacked" from the release zip is the free route. `INSTALL.md`
says so plainly.

### 5.4 Release check and publish
- Test on a **clean** Windows user account or VM, following only `INSTALL.md`, from
  download to the first translated page, then run `uninstall.bat`. Fix whatever the docs got
  wrong.
- Try it once in Edge as well (Edge uses the same "Load unpacked" flow).
- All automated suites green.
- Tag `v1.0.0` and publish a GitHub Release containing:
  - `auto-comic-translator-extension-1.0.0.zip` (the `extension/` folder);
  - the source archive (GitHub adds it automatically);
  - release notes listing what works, the known limitations and the supported languages.

### Not in Phase 5 (recorded as "later" in the roadmap)
Chrome Web Store or any paid listing, a paid signing certificate, an installer `.exe`, a
companion tray app, automatic updates, a model manager UI, macOS/Linux scripts, and a broad
site-compatibility matrix.

---

# 9. DECISIONS (owner, 2026-12-03)

| # | Decision | Answer |
|---|---|---|
| D1 | Cache results that contain a `fallback` region? | **Default accepted.** Cache babble-guard fallbacks (they are deterministic). Never cache fallbacks caused by a missing or failed model (transient). Built in 4.4. |
| D2 | Try other translation models? | **Yes, properly.** The owner has not compared models; MarianMT was a stopgap. 4.6 runs a full comparison of Hugging Face candidates: a reviewed reference set, chrF++ and COMET, a blind owner review, CPU cost and licenses. Adopt only on a clear, permissively licensed win. See §5.2. |
| D3 | Chrome Web Store? | **No.** The project is open source with no cost to the owner, and the store charges a fee. GitHub Releases only; users load the unpacked extension from the zip. |
| D4 | How do users get Python? | **Default accepted.** Setup uses `uv`, which fetches Python itself, with full documentation, including how to do every step by hand. See §5.2 and §5.3. |
| D5 | When does the owner verify? | **Once, after 4.7** (the Phase 4 → 5 gate). Each milestone keeps off switches and adds manual checks so problems can be traced. |

# 10. REPORT AFTER EACH MILESTONE

What was built; test counts for all three suites; `eval_samples.py` differences on the samples;
measured timings where relevant; bugs found and fixed; known limits; manual checks added (by
number); docs updated (`docs/API.md`, `docs/ROADMAP.md`, `docs/HANDOFF.md`,
`SESSION_HANDOFF.md`, this STATUS block).
