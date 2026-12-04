# Handoff

Last updated: 2026-12-04. Work is **paused** here. Read this first when you come back.

## Where the project stands

| Area | State |
|---|---|
| Server and extension (Phases 1-4) | Built. The owner reported the browser checks done (2026-12-04), not item by item |
| Release work (Phase 5.1-5.3) | Built: version 1.0.0, setup/start/uninstall scripts, release documents |
| Release check and publishing (Phase 5.4) | **Not done. v1.0.0 is not released** |
| Repository layout | Reorganised on 2026-12-04 (below) |
| Commits | Everything after `9d87ab3` ("4.7") is **uncommitted** |

## Repository layout

```text
backend/            all Python: the server
  install/          model downloads and self-test (run by setup.bat)
  devtools/         sample evaluation, benchmark, release zip
  cli.py, serve.py  command line translation; everyday server start
extension/          the browser extension
scripts/            PowerShell behind setup.bat, start-backend.bat, uninstall.bat
tests/backend/      Python tests (integration/ loads real models)
tests/extension/    extension tests (Node)
tests/manual/       local test page and browser checklist
samples/            sample comic pictures
docs/               user documents; docs/development/ for roadmap, log, measurements
```

`models/`, `data/`, `dist/` and `.venv/` are created locally and ignored by git.

What moved:

| Before | Now |
|---|---|
| `cli.py` | `backend/cli.py` |
| `scripts/*.py` | `backend/install/`, `backend/devtools/`, `backend/serve.py` |
| `tests/*.py`, `tests/integration/` | `tests/backend/` (the "phase" test files have descriptive names) |
| `dev/test-site/` | `tests/manual/` |
| `datas/japanes/` | `samples/japanese/` (and `chinese`, `korean`) |
| `INSTALL.md`, `TROUBLESHOOTING.md`, `PRIVACY.md` | `docs/` |
| `SESSION_HANDOFF.md` | this file |
| `docs/HANDOFF.md`, `prompt.md` | `docs/development/ENGINEERING_LOG.md`, `BRIEF.md` |
| `docs/ROADMAP.md`, `PERFORMANCE.md`, `TRANSLATION_MODELS.md` | `docs/development/` |
| `logo/logo.png` | `docs/images/logo.png` |
| `archive/` | removed; `git checkout 9d87ab3 -- archive` brings it back |

## Verification

| Check | Result |
|---|---|
| Server tests | 459 passed, 15 skipped (after the reorganisation) |
| Extension tests | 488 passed (after the reorganisation) |
| Moved commands, script syntax | the Python commands start; the `.ps1` files parse; `uninstall.bat` removed the right files from a stand-in folder |
| Real-model integration tests | last passed (15) before Phase 5; **not run since** |
| Sample evaluation | no output change against Phase 4.7, run before the reorganisation |
| `setup.bat` in a fresh copy | steps 1-4 passed; **step 5 (self-test) stopped by low memory**; run before the reorganisation |
| `start-backend.bat` | **never run** |
| `uninstall.bat` on a real installation | **never run** |
| Clean computer, Microsoft Edge | **not tried** |

## What to do next, in order

1. Close games and other large programs (the models need about 3 GB free).
2. Run the integration tests:
   `.\.venv\Scripts\python.exe -m pytest tests/backend/integration -m integration`
3. In a freshly extracted copy of the project run `setup.bat`, `start-backend.bat`, translate
   one page, then `uninstall.bat`. The layout changed, so all of setup needs this run.
4. Re-time the sample evaluation (`python -m backend.devtools.eval_samples`): the last run
   took 345 s against 105 s after Phase 4.7, with memory short. The comparison baseline is
   `data/eval/v1.0.0-new-paths.json` (local, not in git).
5. Restart any server started before these changes; reload the extension.
6. Decide about the comic screenshots in `samples/` (see "Open decisions").
7. Commit and push, tag `v1.0.0`, and create the GitHub Release as described in
   [`CONTRIBUTING.md`](CONTRIBUTING.md#making-a-release). The release page has to be made in
   the browser unless the GitHub command line tool is installed.
8. Follow only [`docs/INSTALL.md`](docs/INSTALL.md) on a clean Windows account; try Edge.

## Open decisions

- **Sample comic screenshots** (`samples/`): they belong to their publishers, are already in
  the repository and would be in the release download. A rights holder could ask GitHub to
  take the repository down. Keep them, or replace them with pictures made for this project
  (the test page, tests and measurements use them).

## Cautions

- Restart the server after changing `backend/`; check what is listening on port 8000 before
  trusting a result.
- Changing the server's output means bumping `CACHE_PIPELINE_VERSION`.
- On Windows, write non-ASCII files with an editor, not shell redirection.
- Documents in `docs/development/` keep the old paths where they describe past work.

## More

[`docs/development/ROADMAP.md`](docs/development/ROADMAP.md) (phases and known limits) ·
[`docs/development/BRIEF.md`](docs/development/BRIEF.md) (the Phase 5 plan, section 8) ·
[`docs/development/ENGINEERING_LOG.md`](docs/development/ENGINEERING_LOG.md) ·
[`docs/API.md`](docs/API.md)
