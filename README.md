# Auto Comic Translator

Read Japanese, Korean and Chinese comics in English, in your browser, **translated entirely
on your own computer**. A Chromium extension finds comic pages as you scroll, a small local
server reads and translates them, and the English is drawn over the page.

No account, no paid API, no cloud: your pages never leave your machine.

> **Status: pre-release.** The application works from source (steps below). The newest
> features are still waiting for a full check in a real browser, and the one-click Windows
> setup of the first release (v1.0.0) is not built yet. See [Status](#status).

![The popup, dark and light](docs/images/popup.png)

![The translation feed, dark and light](docs/images/feed.png)

*Rendered from the extension's own files with sample data.*

## Features

- **Translates as you scroll**, a page or two ahead. Alt+Click translates one image.
- **On the page:** English over the artwork, re-flowed to fit. Plain speech bubbles can be
  cleaned so only the English shows.
- **Translation feed:** every page's original and English text in reading order; click an
  entry to jump to its page.
- **Only where you allow it:** nothing runs on a site until you enable it.
- **Remembers chapters**, so a reload brings translations back.
- **Names and terms:** your own list, so character names come out the same every time.
- **Light and dark**, following your computer or set with the sun/moon button.

| Language | Source setting |
|---|---|
| Japanese | `Japanese` or `Auto detect` |
| Korean | `Korean` or `Auto detect` |
| Chinese (Simplified) | `Chinese (Simplified)` or `Auto detect` |
| Chinese (Traditional) | `Chinese (Traditional)`; auto detect treats it as Simplified |

The target language is English.

## Requirements

| | |
|---|---|
| System | Windows 10 or 11, 64-bit. Developed and tested on Windows 11; macOS and Linux are untested |
| Browser | Chrome or another Chromium browser. Microsoft Edge is untested |
| Memory | 8 GB or more recommended; the server uses about 2-3 GB while translating |
| Disk | About 4 GB for the Python environment and the models |
| Network | Needed **once**, for the installation. Translating needs none |
| Tools | [`uv`](https://docs.astral.sh/uv/), which also fetches the right Python (3.13) for you |

No graphics card is needed.

## Install (once)

All commands are for **PowerShell**.

**1. Install `uv`** (skip if `uv --version` already works), then close and reopen PowerShell:

```powershell
winget install --id=astral-sh.uv -e
```

**2. Get the project.** Either `git clone` this repository, or use **Code → Download ZIP** on
its page and unzip it. Then open PowerShell in the project folder (the one containing this
README).

**3. Create the environment and install the packages.** Your system Python, if any, is not
touched.

```powershell
uv venv --python 3.13 .venv
uv pip install -r requirements.txt
```

**4. Download the models** (about 1.2 GB; this is the slow step):

```powershell
.\.venv\Scripts\python.exe scripts\download_models.py
.\.venv\Scripts\python.exe scripts\download_ocr_models.py --fast
```

The first fetches the three translation models into `models\`. The second fetches the OCR
models into `%USERPROFILE%\.paddlex\`; `--fast` adds the smaller ones used by **Fast mode**.
If a download stops moving, press **Ctrl+C** and run the same command again; it continues
where it stopped. `download_ocr_models.py --check` shows which OCR models are installed.

## Run

**1. Start the server** from the project folder, and leave the window open:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000/ready> in a browser: `"status": "ready"` means the models were
found. Stop the server with **Ctrl+C**.

**2. Load the extension** (once):

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Press **Load unpacked** and choose the project's `extension` folder.
4. Pin **Auto Comic Translator** to the toolbar.

**3. Translate:**

1. Open a comic page.
2. Click the extension's icon. The pill at the top should say **Connected**.
3. Press **Enable on this site** and allow the browser's prompt.
4. Scroll. The first page takes longer while the models load. Press **Feed** (bottom right
   of the page) to read the text as a list.

Next time, only step 1 (start the server) is needed.

### Try it without a comic site

The repository includes a test page with sample images, always enabled. With the server
running, open a **second** PowerShell window in the project folder:

```powershell
.\.venv\Scripts\python.exe -m http.server 8080 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8080/dev/test-site/>.

### Update

Get the new files (`git pull`, or download again), then run
`uv pip install -r requirements.txt`, restart the server, press **Reload** on the extension
at `chrome://extensions`, and refresh open comic tabs. Copying a new download over the old
folder keeps your `models\`.

### Uninstall

Remove the extension at `chrome://extensions` and delete the project folder. That removes
the environment, the translation models and the translation cache. The OCR models are in
`%USERPROFILE%\.paddlex` and Hugging Face may keep a download cache in
`%USERPROFILE%\.cache\huggingface`; delete those only if nothing else on your computer uses
them.

## Settings

| Setting | What it does |
|---|---|
| Translator | Turns translation on or off |
| Source language | Choose it if you know it: faster and more accurate than auto detect |
| Fit text to the page | Re-flows the English so it is readable |
| Clean bubbles | Paints over the original text in plain, one-colour bubbles and captions. Everything else keeps a dark box, so artwork is never wiped on a guess |
| Show translations on image | Hides or shows the English on the page without retranslating |
| Fast mode | Smaller OCR models: several times quicker, but misses or changes some characters. Off by default |
| Translate ahead | How many pages past the one you are reading to translate in advance |
| Remember chapters | Keeps each chapter's progress in the browser; **Clear all chapter data** deletes it |
| Names and terms | One `name as written = English` per line |
| Developer options | The server address, and a debug view that changes the page layout |

"Preferred display" is saved but not used yet.

## Troubleshooting

| Problem | What to do |
|---|---|
| The pill says **Offline** | Start the server (Run, step 1), then press the pill |
| `/ready` shows `"translation_ready": false` | Run `scripts\download_models.py` again and read its last lines |
| A language is marked "(not installed)" | Run `scripts\download_ocr_models.py` |
| "Port 8000 is already in use" | The server is probably already running in another window |
| Nothing happens on a site | Open the popup there and press **Enable on this site**. Only images of at least 300 × 300 pixels count as comic pages |
| **Image server not allowed** | Press **Update image servers** in the popup |
| **Image can't be read** | That site's image server refuses requests from extensions |
| A `ModuleNotFoundError` or setup error after updating | Run `uv pip install -r requirements.txt` again |

## Privacy

- Reading and translating happen in the local server, which listens on `127.0.0.1` only by
  default. Translating never downloads anything and calls no online service.
- The extension fetches the images of pages on sites you enabled and sends them to your
  local server. The popup and its fonts load nothing from the internet.
- **Server cache** (`data\cache.sqlite3`): translated and recognised text, never images.
  Clear it with `.\.venv\Scripts\python.exe -m backend.cache clear`.
- **Browser storage:** your settings, and for remembered chapters their addresses, titles,
  image addresses and statuses, at most 50 chapters. Never translations or images.

## Known limitations

- Machine translation by small local models: names, slang and sentences split across bubbles
  are often wrong. The **Names and terms** list fixes names.
- Sound effects and stylised lettering are often missed or mistranslated.
- Clean bubbles works well on captions and plain webtoon bubbles, much less on dense
  Japanese pages.
- CPU speed: on a six-core laptop processor a typical page takes a few seconds, a dense one
  much longer. See [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md).
- Sites that block image requests from extensions cannot be translated.

## For developers

### How it works

```text
comic page ──► extension (finds images, draws results)
                   │  POST /translate  (127.0.0.1)
                   ▼
              FastAPI server ──► PaddleOCR 3.x ──► bubbles, panels, reading order
                                                        │
                                  SQLite cache ◄── MarianMT (ja, ko, zh → en)
```

### Layout

| Path | Contents |
|---|---|
| `backend/` | The server and the OCR and translation pipeline |
| `extension/` | The Chromium Manifest V3 extension |
| `scripts/` | Model downloads, benchmark, sample evaluation |
| `tests/` | Python tests; `tests/extension/` runs on Node; `tests/integration/` uses real models |
| `dev/test-site/` | The local test page and the manual browser checklist |
| `datas/` | Sample comic images |
| `docs/` | Documentation and the pictures above |
| `logo/` | The logo the extension icons are made from |
| `cli.py` | Translate one image from the command line |
| `archive/` | Old, unused material kept for reference; not part of releases |
| `models/`, `data/` | Created on your machine; not in the repository |

### Tests

```powershell
uv pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest                 # server (no models needed)
node --test "tests/extension/*.test.js"              # extension (Node 18 or newer)
.\.venv\Scripts\python.exe -m pytest tests/integration -m integration   # real models, slow
```

Manual browser checks are in [`dev/test-site/README.md`](dev/test-site/README.md).

### Command line and tools

```powershell
.\.venv\Scripts\python.exe cli.py page.png -s ja          # add -j for JSON
.\.venv\Scripts\python.exe scripts\eval_samples.py        # snapshot of all samples
.\.venv\Scripts\python.exe scripts\benchmark.py page.png --source ja
.\.venv\Scripts\python.exe -m backend.cache stats
```

### Server options (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `ACT_OCR_PROFILE` | `accurate` | `fast` uses the smaller OCR models for requests that do not choose |
| `ACT_OCR_ONEDNN` | on | `false` turns off CPU acceleration (3-5 times slower) |
| `ACT_TRANSLATION_BEAMS` | `4` | Translation search width; `6` is slower |
| `ACT_BUBBLE_DETECTION` | on | Speech bubble detection |
| `ACT_LAYOUT_ANALYSIS` | on | Panel detection and reading order |
| `ACT_CACHE_ENABLED` | on | `false` disables the server cache |
| `ACT_CACHE_PATH` | `data/cache.sqlite3` | Where the cache lives |
| `ACT_MAX_CONCURRENT_INFERENCE` | `1` | Pages processed at once |
| `ACT_HOST`, `ACT_PORT` | `127.0.0.1`, `8000` | Used by `python -m backend.main`, which also auto-reloads on code changes |

Binding to anything but `127.0.0.1` exposes a server with **no authentication or TLS** to
your network. Do not do that without a firewall and a reason.

`paddlepaddle` is pinned to 3.2.2 on purpose (3.3.1 cannot use CPU acceleration with these
models), and Python 3.14 is not supported because PaddlePaddle publishes no Windows build
for it.

### Documentation

| File | Contents |
|---|---|
| [`docs/API.md`](docs/API.md) | The server's HTTP contract, languages, auto detection, cache, errors |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Phases, milestones, known limits |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | Engineering log |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Speed and memory measurements |
| [`docs/TRANSLATION_MODELS.md`](docs/TRANSLATION_MODELS.md) | Why MarianMT; the models compared |
| [`SESSION_HANDOFF.md`](SESSION_HANDOFF.md) | Where work stopped and what is next |
| [`prompt.md`](prompt.md) | The working brief, including the Phase 5 plan |

## Status

| Phase | What | State |
|---|---|---|
| 1-2.5 | Local OCR and translation server | Done |
| 3 | Browser extension: detection, queue, overlay, feed, per-site permission | Done; checked in Chrome. Edge untested |
| 4 | Text fitting, bubbles, panels and reading order, chapters, speed, names list, clean bubbles | Built; waiting for the owner's browser check |
| - | Redesigned popup and feed, light and dark | Built; waiting for the same check |
| 5 | Release v1.0.0: version freeze, privacy and licence files, one-click setup, install guide, clean-machine test | Next |

Phase 5 is described in [`prompt.md`](prompt.md) (section 8). It stays free: GitHub only, no
browser store, no paid signing.

## License

[MIT](LICENSE). The bundled popup fonts, Inter and JetBrains Mono, are under the SIL Open
Font License ([`extension/fonts/`](extension/fonts/README.md)). The models you download have
their own licences from their publishers.
