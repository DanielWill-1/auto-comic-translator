# Setup in detail

What the three scripts do, and how to do all of it by hand if you prefer not to run scripts
you have not read. Commands are for PowerShell, in the project folder.

## What `setup.bat` does

`setup.bat` only starts [`scripts/setup.ps1`](../scripts/setup.ps1). The option
`-NoStartup` skips the sign-in question.

| Step | By script | By hand |
|---|---|---|
| 1. `uv` | Looks for it; if missing, asks, then runs the official installer | `winget install --id=astral-sh.uv -e`, then reopen PowerShell |
| 2. Python and packages | Creates `.venv` with Python 3.13 (rebuilds a broken one) and installs the pinned packages | `uv venv --python 3.13 .venv` then `uv pip install -r requirements.txt` |
| 3. Translation models | `backend/install/download_models.py` | `.\.venv\Scripts\python.exe -m backend.install.download_models` |
| 4. OCR models | `backend/install/download_ocr_models.py --fast` | `.\.venv\Scripts\python.exe -m backend.install.download_ocr_models --fast` |
| 5. Self-test | `backend/install/self_test.py` | `.\.venv\Scripts\python.exe -m backend.install.self_test` |
| Sign-in start (optional) | A shortcut to `start-backend.bat` in your Startup folder | Press Win+R, type `shell:startup`, add the shortcut yourself |

Notes:

- Installed models are skipped, so running setup again is quick. `--force` downloads the
  translation models again; `download_ocr_models.py --check` only reports.
- `--fast` adds the smaller OCR models that **Fast mode** uses.
- Downloading happens only here. The running server never downloads anything.

## What `start-backend.bat` does

Checks that setup has been done and whether a server is already running, then starts
[`backend/serve.py`](../backend/serve.py) in a minimised window and waits until
it answers. By hand:

```powershell
.\.venv\Scripts\python.exe -m backend.serve
```

It listens on `127.0.0.1:8000`. <http://127.0.0.1:8000/ready> shows whether the models were
found.

## What `uninstall.bat` does

Lists what it will delete, asks, and removes `.venv`, the models, the translation cache, the
log and the sign-in shortcut, all belonging to this folder. It leaves your files, the
extension (remove it in the browser) and `uv`.

## Where things are

| What | Where | Size, about |
|---|---|---|
| Python environment | `.venv\` | 1.4 GB |
| Translation models | `models\marian-ja-en`, `-ko-en`, `-zh-en` | 0.9 GB |
| OCR models | `models\paddlex\` | 0.3 GB |
| Translation cache | `data\cache.sqlite3` | grows with use |
| Server log | `data\backend.log` (plus two older ones) | at most 3 MB |
| `uv`, its package cache and its Python | `%USERPROFILE%\.local\bin`, `%LOCALAPPDATA%\uv`, `%APPDATA%\uv` | shared, outside the folder |

To free what `uv` keeps outside the folder: `uv cache clean`, `uv python uninstall 3.13`,
and to remove `uv` itself see its
[uninstall instructions](https://docs.astral.sh/uv/getting-started/installation/#uninstallation).
Do this only if nothing else on your computer uses it.

OCR models that were already complete in PaddleX's own cache (`%USERPROFILE%\.paddlex`) are
used from there instead of being downloaded again.

## Docker

[Option C](../README.md#option-c-docker) uses two files you can read first:
[`Dockerfile`](../Dockerfile) (how the image is built) and
[`compose.yaml`](../compose.yaml) (how it runs).

| Service | What it does | Started by |
|---|---|---|
| `server` | The server, published on `127.0.0.1:8000` only; downloads no models | `docker compose up -d` |
| `setup` | Downloads the models that are missing, then runs the self-test | `docker compose run --rm setup` |
| `testpage` | Serves `tests/manual/` on `127.0.0.1:8080` | `docker compose --profile testpage up -d` |

| What | Where |
|---|---|
| Program and Python packages | the image `auto-comic-translator:local`, about 2.7 GB |
| Translation and OCR models | the volume `auto-comic-translator_models` |
| Translation cache and server log | the volume `auto-comic-translator_data` |

Models downloaded for Option A or B are not shared with Docker; setup downloads its own.

With the server running:

```powershell
docker compose logs --tail 50 server                      # recent messages
docker compose exec server python -m backend.cache stats
docker compose exec server python -m backend.cache clear
```

To set one of the options below, add it under `environment:` of the `server` service in
`compose.yaml` and run `docker compose up -d` again. Leave `ACT_HOST` and `ACT_PORT` as they
are: inside the container the server must listen on `0.0.0.0`, and what your computer exposes
is set by `ports:`. Never remove the `127.0.0.1:` there.

## Server options

Set as environment variables before starting.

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
| `ACT_HOST`, `ACT_PORT` | `127.0.0.1`, `8000` | Where the server listens |
| `PADDLE_PDX_CACHE_HOME` | see above | Another place for the OCR models |

If you change the port, set the same address in the popup under **Developer options**. The
extension is only granted `127.0.0.1:8000` by default.

Binding to anything but `127.0.0.1` exposes a server with **no authentication or
encryption** to your network. Do not do that without a firewall and a reason.

`paddlepaddle` is held at 3.2.2 on purpose (3.3.1 cannot use CPU acceleration with these
models), and Python 3.14 is not supported because PaddlePaddle publishes no Windows build
for it.
