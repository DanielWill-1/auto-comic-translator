# Brief: add Docker as an extra way to run the server (version 1.1.0)

Written 2026-12-05 for a new conversation that will implement it. Read this whole file, then
[`HANDOFF.md`](HANDOFF.md). The brief for the work up to 1.0.0 is
[`docs/development/BRIEF.md`](docs/development/BRIEF.md); you do not need it for this task.

**Nothing in this plan has been built or run.** The Dockerfile and compose file below are
starting drafts.

## 1. The project in short

Auto Comic Translator: a Chromium (Manifest V3) extension in `extension/` and a local
FastAPI server in `backend/` that reads comic pages with PaddleOCR 3.7.0 and translates
Japanese, Korean and Chinese to English with MarianMT. Local only: no cloud, no account, no
paid service. Open source on GitHub, with no cost to the owner.

## 2. Where things stand

- 1.0.0 is committed on `main`, tagged `v1.0.0`, and its GitHub Release page is published.
  The extension zip was not attached when this was written.
- Last results on Windows (2026-12-05): server tests 461 passed / 15 skipped, extension
  tests 490, real-model integration tests 15.
- The development computer: Windows 11, 15 GB of memory, about 60 GB of free disk. Docker is
  installed (CLI 29.5.3, Compose 5.1.4). **Docker Desktop was not running**, and Docker has
  never been used with this project.
- Python 3.13 in `.venv`. No GitHub command line tool (`gh`).

## 3. Goal

A user picks **one of three equal ways** to run the server:

| | Way | State |
|---|---|---|
| A | Type the commands (`README.md`, "Option A") | works, unchanged |
| B | `.bat` files ("Option B") | works, unchanged |
| C | Docker ("Option C") | **to build** |

The extension is installed with **Load unpacked** in all three. Intended use of Option C:

```powershell
docker compose run --rm setup      # once: build, download the models, self-test
docker compose up -d               # start the server
docker compose down                # stop it
docker compose --profile setup --profile testpage down --volumes --rmi all   # uninstall
```

**Done means:** someone with Docker Desktop and a downloaded copy of the project can follow
only the README's Option C to set up, translate a page in the browser, and uninstall.

**Not in scope:** replacing A or B, a published image, GPU support, ARM or Apple processors,
claiming macOS or a Linux host, new features, changing translation or OCR behaviour.

## 4. Decisions

Proposed on 2026-12-05 and not objected to. Follow them unless the owner says otherwise.

- The image is **built on the user's computer** from the source. No registry.
- `x86_64` Linux containers, tested through Docker Desktop on Windows.
- Models and data live in **named volumes**, not in the image. Only the `setup` service
  downloads models.
- Inside the container `ACT_HOST=0.0.0.0`; the port is published as **`127.0.0.1` only**.
  The server has no authentication: never publish it on all interfaces.
- No automatic restart: starting with Docker would be like the sign-in shortcut, which users
  opt into.
- Package versions stay those of `requirements.txt` (including `paddlepaddle==3.2.2`).
- Docker is never the default or a requirement.

## 5. Working rules (the owner's)

- **Do not over-engineer.** One Dockerfile, one compose file, tests, documents.
- **Commit or push only when asked.** The owner commits straight to `main`.
- Translating never downloads. No telemetry. Zero cost.
- Report honestly: what was run, what failed, what was not tried. Never claim a manual
  browser check the owner has not reported.
- The HTTP API only gains optional fields. Bump `CACHE_PIPELINE_VERSION` only if backend
  changes alter output.
- Only openly licensed art in git; `samples/` stays local and ignored.
- New dependencies need a reason and a redistributable licence, listed in
  `THIRD_PARTY_LICENSES.md`.
- Add new entries to the records in `docs/development/`; do not rewrite old ones.

## 6. Facts checked in the code and on the package indexes (2026-12-05)

| Fact | Where |
|---|---|
| `ACT_HOST` and `ACT_PORT` are read from the environment; `0.0.0.0` is accepted, `*` is not | `backend/config.py` |
| Models are expected in `<project>/models/marian-{ja,ko,zh}-en` | `backend/config.py`, `LOCAL_MODELS` |
| OCR models are looked up in `$PADDLE_PDX_CACHE_HOME/official_models` | `backend/ocr.py`, `_paddlex_model_directories` |
| Without that variable the project's `models/paddlex` is used only if it already exists at import; set it explicitly in the container | `backend/config.py`, `use_project_paddle_models` |
| Cache `data/cache.sqlite3`, log `data/backend.log` | `backend/config.py`, `backend/serve.py` |
| The model downloader keeps its temporary cache inside `models/` | `backend/install/download_models.py` |
| CORS allows extension origins only; `/health` and `/ready` exist | `backend/main.py` |
| Version number: `APP_VERSION` and `extension/manifest.json` | |
| `torch-2.15.0+cpu` has a Linux `x86_64` Python 3.13 package at `https://download.pytorch.org/whl/cpu` | package index |
| `paddlepaddle 3.2.2`, `paddleocr 3.7.0`, `opencv-contrib-python 4.10.0.84`, `numpy`, `tokenizers`, `sentencepiece` have Linux `x86_64` Python 3.13 packages | PyPI |

## 7. Files to add (drafts)

All at the project root.

### `Dockerfile`

```dockerfile
FROM python:3.13-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
# Needed by OpenCV and Paddle; confirm by importing them in the built image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
# CPU-only PyTorch first: the ordinary index would pull in gigabytes of CUDA libraries.
RUN pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu \
 && pip install -r requirements.txt

COPY backend/ backend/
RUN useradd --create-home --uid 1000 act \
 && mkdir -p models data && chown act:act models data
USER act

ENV ACT_HOST=0.0.0.0 ACT_PORT=8000 PADDLE_PDX_CACHE_HOME=/app/models/paddlex
EXPOSE 8000
CMD ["python", "-m", "backend.serve"]
```

### `compose.yaml`

```yaml
name: auto-comic-translator

x-app: &app
  image: auto-comic-translator:local
  build: .

services:
  server:
    <<: *app
    ports: ["127.0.0.1:8000:8000"]
    volumes: [models:/app/models, data:/app/data]
    environment:
      HF_HUB_OFFLINE: "1"
      TRANSFORMERS_OFFLINE: "1"
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"]
      interval: 10s
      retries: 30

  setup:
    <<: *app
    profiles: ["setup"]
    volumes: [models:/app/models, data:/app/data]
    command: >
      sh -c "python -m backend.install.download_models
      && python -m backend.install.download_ocr_models --fast
      && python -m backend.install.self_test"

  testpage:
    <<: *app
    profiles: ["testpage"]
    ports: ["127.0.0.1:8080:8080"]
    volumes: ["./tests/manual:/srv/tests/manual:ro"]
    command: python -m http.server 8080 --bind 0.0.0.0 --directory /srv

volumes:
  models:
  data:
```

Check: that both services sharing one `build` does not build twice; whether the server can
mount `models` read-only (PaddleX may want to write there); that `--rmi all` removes the
image. The build cache stays after uninstall; document `docker builder prune`.

### `.dockerignore` (allow list, so models and personal pages can never enter the image)

```text
*
!requirements.txt
!backend
**/__pycache__
```

### `.gitattributes`

Add `Dockerfile`, `compose.yaml` and `.dockerignore` as `text eol=lf`.

## 8. Milestones

Finish and report each before the next.

### 6.0 Before starting

- `git status` clean and up to date; both test suites green.
- Ask the owner to start Docker Desktop. Check free memory (want 6 GB or more) and disk
  (20 GB or more). Earlier, a long run was killed for low memory.
- Nothing listening on ports 8000 and 8080 (stop any Windows server).

### 6.1 Image

- Add `Dockerfile`, `.dockerignore`, `.gitattributes` lines; `docker compose build`.
- **Pass:** builds from a clean checkout; `pip list` shows no `nvidia-*` packages; `torch`,
  `paddle`, `cv2` and `paddleocr` import (keep the Torch-before-Paddle order); runs as a
  non-root user; image size recorded.

### 6.2 Compose

- Add `compose.yaml`.
- **Pass:** `docker compose run --rm setup` succeeds from empty volumes with all three
  self-test languages; a second run skips what is installed; `docker compose up -d` becomes
  healthy; `/ready` reports OCR and translation ready for all languages, accurate and fast;
  `down` then `up` keeps the models and cache; download sizes recorded (translation models
  must stay within the owner's 2 GB limit).

### 6.3 Verification

| Check | How | Pass |
|---|---|---|
| Server tests in the container | mount the repository read-only at `/work`, install `requirements-dev.txt` for the user, run `pytest -p no:cacheprovider` | all pass; any Windows-only assumption is fixed without weakening the test |
| Real-model tests | as above, with the `auto-comic-translator_models` volume at `/work/models` and `PADDLE_PDX_CACHE_HOME=/work/models/paddlex` | 15 pass |
| Output against Windows | first on Windows `python -m backend.devtools.eval_samples --root tests/manual/comics --output data/eval/comics-windows.json`; then the same in the container with `--compare` | differences listed and shown to the owner |
| Speed and memory | time a first and a later page; `docker stats`; check the log for oneDNN errors | recorded next to Windows figures in `PERFORMANCE.md` |
| No outside connections while translating | run the server on a network made with `docker network create --internal`, translate from inside it | translation succeeds |
| Local only | `docker compose port server 8000`; request the computer's LAN address | published on `127.0.0.1`; LAN address refused |
| Browser | serve the test page (`docker compose --profile testpage up -d`), load the extension, translate a picture through **Try your own pages** | translation drawn; say whether it was automated or seen by the owner |
| Windows ways still work | all test suites on Windows | unchanged |
| Fresh copy | extract `git archive` output into a new folder and follow only Option C | setup, translate, uninstall; no volumes or image left |

For the browser check, headless Edge with `--load-extension` and the DevTools protocol worked
on 2026-12-05 (`DOM.setFileInputFiles` on `#own-pages`, then wait for
`.act-translation-region` elements).

### 6.4 Documents and tests

- `tests/backend/test_docker.py`, reading the files as text: port bound to `127.0.0.1`;
  server offline variables; only `setup` downloads; CPU PyTorch index; non-root `USER`;
  `.dockerignore` begins with `*`.
- `README.md`: "Option C: Docker" beside A and B, saying what it needs (Docker Desktop, which
  needs administrator rights to install and usually WSL2), what it downloads and how to
  uninstall; replace "Future scope: Docker".
- `docs/INSTALL.md`, `SETUP_DETAILS.md`, `TROUBLESHOOTING.md` (port already used by the
  Windows server; Docker not running; low memory), `PRIVACY.md` (setup also contacts Docker
  Hub, Debian and the PyTorch index), `THIRD_PARTY_LICENSES.md` (base image, system
  libraries), `CONTRIBUTING.md`, `CHANGELOG.md`.
- A new entry in `docs/development/ENGINEERING_LOG.md`; mark Phase 6 in `ROADMAP.md`.

### 6.5 Release 1.1.0 (only when the owner asks)

- Version 1.1.0 in `APP_VERSION` and the manifest; `python -m backend.devtools.build_release`.
- Update `HANDOFF.md`; commit, tag `v1.1.0`, push.
- The owner publishes the GitHub Release in the browser and attaches the zip.

## 9. Risks and fallbacks

| Risk | What to do |
|---|---|
| oneDNN fails on Linux | set `ACT_OCR_ONEDNN=false` for Docker, measure (3-5 times slower on Windows), tell the owner before going on |
| Missing system library at import | add the one package, note why |
| Memory runs out in WSL2 | measure first; document the Docker Desktop memory setting |
| Output differs from Windows | report examples; do not change Windows behaviour to match |
| Image or downloads very large | report sizes and ask before releasing |

## 10. Traps seen on this computer

- Git Bash rewrites paths in `docker -v` arguments: run Docker from PowerShell, or set
  `MSYS_NO_PATHCONV=1`.
- Shell heredocs have collapsed backslashes: edit files with the editing tools.
- Check what is listening on port 8000 before trusting a result.
- Do not load the models while memory is short; check first.
