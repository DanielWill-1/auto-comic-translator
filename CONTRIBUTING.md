# Contributing

Issues and pull requests are welcome.

## Set up for development

Run `setup.bat` (or follow [`docs/SETUP_DETAILS.md`](docs/SETUP_DETAILS.md)), then:

```powershell
uv pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m backend.main        # server with auto-reload
```

Load the `extension` folder with **Load unpacked**; press **Reload** on it after changes.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest                                    # server, no models needed
node --test "tests/extension/*.test.js"                                 # extension (Node 18 or newer)
.\.venv\Scripts\python.exe -m pytest tests/backend/integration -m integration   # real models, slow
```

Manual browser checks are listed in [`tests/manual/README.md`](tests/manual/README.md).
Serve the test page with `.\.venv\Scripts\python.exe -m http.server 8080 --bind 127.0.0.1`
and open <http://127.0.0.1:8080/tests/manual/>.

### In Docker

`pytest` includes checks of the Docker files that need no Docker. To run the server tests
inside the image (in PowerShell; Git Bash rewrites the paths):

```powershell
docker compose build
docker run --rm -v "${PWD}:/work:ro" -w /work auto-comic-translator:local sh -c "pip install --user -q -r requirements-dev.txt && python -m pytest -p no:cacheprovider"
```

The image holds a copy of `backend/`, so rebuild after changing it.

## Tools

```powershell
.\.venv\Scripts\python.exe -m backend.cli page.png -s ja       # translate one image; -j for JSON
.\.venv\Scripts\python.exe -m backend.devtools.eval_samples    # snapshot of your pages in samples/
.\.venv\Scripts\python.exe -m backend.devtools.benchmark page.png --source ja
.\.venv\Scripts\python.exe -m backend.cache stats
```

## How it fits together

```text
comic page ──► extension (finds images, draws results)
                   │  POST /translate  (127.0.0.1)
                   ▼
              FastAPI server ──► PaddleOCR 3.x ──► bubbles, panels, reading order
                                                        │
                                  SQLite cache ◄── MarianMT (ja, ko, zh → en)
```

| Path | Contents |
|---|---|
| `backend/` | All the Python: the server and the OCR and translation pipeline |
| `backend/install/` | Model downloads and the self-test, run by `setup.bat` |
| `backend/devtools/` | Sample evaluation, benchmark, release zip |
| `extension/` | The Chromium Manifest V3 extension |
| `scripts/` | PowerShell behind `setup.bat`, `start-backend.bat` and `uninstall.bat` |
| `Dockerfile`, `compose.yaml`, `.dockerignore` | The optional Docker way to run the server |
| `tests/backend/` | Python tests; `integration/` uses real models |
| `tests/extension/` | Extension tests, on Node |
| `tests/manual/` | The local test page and the browser checklist |
| `samples/` | Your own comic pages for measurements; [never committed](samples/README.md) |
| `docs/` | [All documents](docs/README.md) |

## Rules

- **Only openly licensed art in the repository**, with its credit. Your own pages go in
  `samples/`, which git ignores.
- **Local only.** No cloud translation, telemetry, accounts or paid services.
- **Translating never downloads.** Downloads happen only in setup.
- The HTTP API (version 1) only gains optional fields; document them in `docs/API.md`.
- A guess-based step needs an off switch and must fail safely, never fail the request.
- Bump `CACHE_PIPELINE_VERSION` when the server's output changes.
- Behaviour changes come with tests.
- New dependencies need a reason and a licence that allows free redistribution; add it to
  [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

## Making a release

1. Set the version in `extension/manifest.json` and `APP_VERSION` in `backend/config.py`.
2. Run all three test suites, and try `setup.bat` and the README's Docker steps from a freshly
   extracted copy.
3. `.\.venv\Scripts\python.exe -m backend.devtools.build_release` writes the extension zip to `dist\`.
4. Tag the commit `v<version>`, push the tag, and create a GitHub Release from it with the
   zip attached and the notes from [`CHANGELOG.md`](CHANGELOG.md).
