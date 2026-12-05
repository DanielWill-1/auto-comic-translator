# Handoff

Last updated: 2026-12-06. Read this first when you come back.

**Next task:** finish Docker as an extra way to run the server (version 1.1.0).

**Not committed:** all of the Docker work is only in the working folder. The last commit is
`164f480`, the plan.

## Docker: where it stands

Done and checked without models: `Dockerfile`, `compose.yaml`, `.dockerignore`, LF rules in
`.gitattributes`, `tests/backend/test_docker.py`, the documents, and a reworded self-test
failure message (the only change in `backend/`). **No model has been downloaded or loaded in
Docker, and nothing has been translated there.**

| Milestone (in [`prompt.md`](prompt.md)) | State |
|---|---|
| 6.0 Before starting | tests green, Docker running, 60 GB disk free; **free memory never reached the 6 GB wanted** |
| 6.1 Image | passed: 2.73 GB, no `nvidia-*` packages, imports work, non-root user |
| 6.2 Compose | partly: starts healthy with empty volumes; `setup` with downloads **not run** |
| 6.3 Verification | partly: see "Verification" below |
| 6.4 Documents and tests | written; README and others say "not finished" |
| 6.5 Release 1.1.0 | not started; only when the owner asks |

### To resume

The owner deferred the model steps on 2026-12-06 because Windows had under 1 GB of memory
free. First close other programs, and stop the other project's Supabase containers if they are
not needed (11 were running in Docker; they were not touched). Start Docker Desktop, check
that nothing listens on ports 8000 and 8080, then in order:

1. `docker compose run --rm setup` from empty volumes, then once more (it must skip what is
   installed). Record the download sizes; translation models must stay within 2 GB.
2. `docker compose up -d`; `/ready` must report all languages, accurate and fast. `down`, `up`:
   models and cache kept. Try mounting `models` read-only in the server.
3. Real-model tests in the container (15 should pass).
4. Sample evaluation on Windows, then in the container with `--compare`; show the owner the
   differences.
5. Time a first and a later page, `docker stats`, look for oneDNN errors in the log; add the
   figures to `docs/development/PERFORMANCE.md`.
6. Translate on a network made with `docker network create --internal`.
7. Browser check with the test page (`docker compose --profile testpage up -d`).
8. Fresh copy from `git archive` (needs the work committed, or copy the files): follow only
   README "Option C" to set up, translate and uninstall.
9. Remove the "not finished" notes in `README.md`, `docs/INSTALL.md`, `docs/PRIVACY.md` and
   `CHANGELOG.md`, only for what has then been checked.

The commands and pass conditions are in `prompt.md`, section 8.

### Where the work differs from `prompt.md`

`prompt.md` was written before anything was built and has not been edited.

- `compose.yaml` has `pull_policy: never`; without it a first run printed "pull access denied"
  before building. Seen with Compose 5.1.4 only.
- Updating needs `docker compose run --rm --build setup`, then `docker compose up -d`.
- Plain `docker compose down` leaves the test page running; add `--profile testpage`.
- Docker Desktop can now be installed for one user without administrator rights (turning on
  WSL 2 the first time still needs them), per Docker's documentation.

## Where the project stands

| Area | State |
|---|---|
| Server and extension (Phases 1-4) | Built. The owner reported the browser checks done (2026-12-04), not item by item |
| Release 1.0.0 (Phase 5) | Checked as below, committed and tagged `v1.0.0` |
| GitHub Release page | [`v1.0.0` is published](https://github.com/DanielWill-1/auto-comic-translator/releases/tag/v1.0.0); the extension zip was not attached (as of 2026-12-05) |
| Left from Phase 5 | A person trying a clean Windows account or computer, and Microsoft Edge |
| Docker (Phase 6) | In progress, above |

## Repository layout

```text
backend/            all Python: the server
  install/          model downloads and self-test (run by setup.bat and Docker's setup)
  devtools/         sample evaluation, benchmark, release zip
  cli.py, serve.py  command line translation; everyday server start
extension/          the browser extension
scripts/            PowerShell behind setup.bat, start-backend.bat, uninstall.bat
Dockerfile          the optional Docker way, with compose.yaml and .dockerignore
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

## Verification

### Docker work (2026-12-06)

| Check | Result |
|---|---|
| Server tests, Windows and in the container | 473 passed, 15 skipped in each |
| Extension tests, Windows | 490 passed |
| Server in Docker, empty volumes | healthy; `/ready` says not ready |
| Publication | `127.0.0.1:8000` only; this computer's LAN address refused |
| `down`, `up` | volumes and log kept |
| Test page service | served on `127.0.0.1:8080` |
| Uninstall command | no container, volume, image or network left; build cache stays |

The image `auto-comic-translator:local` is on this computer; no containers or volumes of this
project were left.

### Release 1.0.0 (2026-12-05)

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

1. Finish Docker (above), and commit when ready.
2. Edit the `v1.0.0` release on GitHub and attach
   `dist\auto-comic-translator-extension-1.0.0.zip`.
3. On a clean Windows account or another computer, follow only
   [`docs/INSTALL.md`](docs/INSTALL.md). Try it in Edge too.
4. Restart any server and press **Reload** on the extension after updating your own copy.

## Open points

- **Old screenshots in history:** the comic screenshots are no longer among the repository's
  files, but earlier commits still contain them. Removing them for good means rewriting
  history and force-pushing, which also means moving the `v1.0.0` tag.
- **More languages** are listed as future scope in the README; nothing is built.

## Cautions

- Restart the server after changing `backend/`; check what is listening on port 8000 before
  trusting a result. For Docker, rebuild the image: it holds a copy of `backend/`.
- Changing the server's output means bumping `CACHE_PIPELINE_VERSION`.
- Only openly licensed art goes in the repository, with credit.
- Do not load the models while memory is short; check first.
- On Windows, write non-ASCII files with an editor, not shell redirection. Run `docker -v`
  commands from PowerShell: Git Bash rewrites the paths.
- Documents in `docs/development/` keep the old paths where they describe past work.

## More

[`docs/development/ROADMAP.md`](docs/development/ROADMAP.md) (phases and known limits) ·
[`docs/development/ENGINEERING_LOG.md`](docs/development/ENGINEERING_LOG.md) ·
[`docs/API.md`](docs/API.md)
