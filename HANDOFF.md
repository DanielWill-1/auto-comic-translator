# Handoff

Last updated: 2026-12-05. Read this first when you come back.

**Next task:** Docker as an extra way to run the server. The full brief is
[`prompt.md`](prompt.md).

## Where the project stands

| Area | State |
|---|---|
| Server and extension (Phases 1-4) | Built. The owner reported the browser checks done (2026-12-04), not item by item |
| Release 1.0.0 (Phase 5) | Checked as below, committed and tagged `v1.0.0` |
| GitHub Release page | [`v1.0.0` is published](https://github.com/DanielWill-1/auto-comic-translator/releases/tag/v1.0.0); the extension zip was not attached |
| Left from Phase 5 | A person trying a clean Windows account or computer, and Microsoft Edge |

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
tests/manual/       local test page, its openly licensed comics, browser checklist
samples/            your own pages; only its README is in git
docs/               user documents; docs/development/ for roadmap, log, measurements
```

`models/`, `data/`, `dist/`, `.venv/` and the pictures in `samples/` stay on your computer.

What moved on 2026-12-04:

| Before | Now |
|---|---|
| `cli.py` | `backend/cli.py` |
| `scripts/*.py` | `backend/install/`, `backend/devtools/`, `backend/serve.py` |
| `tests/*.py`, `tests/integration/` | `tests/backend/` (the "phase" test files have descriptive names) |
| `dev/test-site/` | `tests/manual/` |
| `datas/japanes/` | `samples/japanese/` (and `chinese`, `korean`); no longer in git since 2026-12-05 |
| `INSTALL.md`, `TROUBLESHOOTING.md`, `PRIVACY.md` | `docs/` |
| `SESSION_HANDOFF.md` | this file |
| `docs/HANDOFF.md`, `prompt.md` | `docs/development/ENGINEERING_LOG.md`, `BRIEF.md` |
| `docs/ROADMAP.md`, `PERFORMANCE.md`, `TRANSLATION_MODELS.md` | `docs/development/` |
| `logo/logo.png` | `docs/images/logo.png` |
| `archive/` | removed; `git checkout 9d87ab3 -- archive` brings it back |

## Verification (2026-12-05)

| Check | Result |
|---|---|
| Server tests | 461 passed, 15 skipped |
| Extension tests | 490 passed |
| Real-model integration tests | 15 passed |
| Sample evaluation, the owner's 26 local pages | no output change; 104 s (105 s after Phase 4.7) |
| `setup.bat`, fresh copy, empty user profile | all five steps, 4.1 minutes; saying no to `uv` changes nothing |
| `start-backend.bat` | ready in 21 s; says so if already running |
| `uninstall.bat` | refuses while running; "n" keeps everything; "y" removes it |
| README's typed commands, second fresh copy | install 3.3 minutes; Japanese, Korean and Chinese pages translated |
| Extension in headless Microsoft Edge | a picture chosen on the test page was translated and drawn |

Not tried: `setup.bat` installing `uv` itself (answering yes), a different computer, a
person using Edge. The fresh copies ran on the development computer with `uv` already
installed, and the second one reused `uv`'s package cache.

## What to do next

1. Edit the `v1.0.0` release on GitHub and attach
   `dist\auto-comic-translator-extension-1.0.0.zip`.
2. On a clean Windows account or another computer, follow only
   [`docs/INSTALL.md`](docs/INSTALL.md). Try it in Edge too.
3. Restart any server and press **Reload** on the extension after updating your own copy.
4. Version 1.1: Docker as an extra option. Follow [`prompt.md`](prompt.md); nothing is
   built yet.

## Open points

- **Old screenshots in history:** the comic screenshots are no longer among the repository's
  files, but earlier commits still contain them. Removing them for good means rewriting
  history and force-pushing, which also means moving the `v1.0.0` tag.
- **More languages** are listed as future scope in the README; nothing is built.

## Cautions

- Restart the server after changing `backend/`; check what is listening on port 8000 before
  trusting a result.
- Changing the server's output means bumping `CACHE_PIPELINE_VERSION`.
- Only openly licensed art goes in the repository, with credit.
- On Windows, write non-ASCII files with an editor, not shell redirection.
- Documents in `docs/development/` keep the old paths where they describe past work.

## More

[`docs/development/ROADMAP.md`](docs/development/ROADMAP.md) (phases and known limits) ·
[`docs/development/ENGINEERING_LOG.md`](docs/development/ENGINEERING_LOG.md) ·
[`docs/API.md`](docs/API.md)
