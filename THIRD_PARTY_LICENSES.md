# Third-party licences

The code of this project is [MIT](LICENSE). It builds on the work below. Models and
packages are **not** part of this repository: setup downloads them from their publishers, and
their licences apply. Licences were read from the publishers' model pages and the installed
packages on 2026-12-04.

## Models downloaded by setup

| Model | Publisher | Licence |
|---|---|---|
| [`opus-mt-ja-en`](https://huggingface.co/Helsinki-NLP/opus-mt-ja-en) | Helsinki-NLP | Apache-2.0 |
| [`opus-mt-ko-en`](https://huggingface.co/Helsinki-NLP/opus-mt-ko-en) | Helsinki-NLP | Apache-2.0 |
| [`opus-mt-zh-en`](https://huggingface.co/Helsinki-NLP/opus-mt-zh-en) | Helsinki-NLP | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `PP-OCRv6_medium_det`, `PP-OCRv6_medium_rec`, `PP-OCRv6_small_det`, `PP-OCRv6_small_rec` | PaddlePaddle | Apache-2.0 |
| `PP-OCRv5_server_det`, `PP-OCRv5_mobile_det`, `korean_PP-OCRv5_mobile_rec` | PaddlePaddle | Apache-2.0 |

Attribution for the Chinese translation model: *opus-mt-zh-en* by the Language Technology
Research Group at the University of Helsinki (OPUS-MT), licensed under CC BY 4.0. Setup
stores it unchanged apart from the file format.

## Python packages installed by setup

| Package | Licence |
|---|---|
| PyTorch (`torch`) | BSD-3-Clause, with parts under Apache-2.0, BSD-2-Clause and others |
| `transformers`, `accelerate`, `huggingface_hub`, `tokenizers`, `safetensors` | Apache-2.0 |
| `sentencepiece` | Apache-2.0 |
| PaddlePaddle, PaddleOCR, PaddleX | Apache-2.0 |
| OpenCV (`opencv-contrib-python`) | Apache-2.0 |
| `numpy` | BSD-3-Clause |
| Pillow | MIT-CMU |
| FastAPI | MIT |
| Uvicorn | BSD-3-Clause |
| `python-multipart` | Apache-2.0 |
| `requests` | Apache-2.0 |

These packages bring further dependencies, each with its own licence, shown in its folder
under `.venv\Lib\site-packages`.

## Tools

| Tool | Licence |
|---|---|
| [`uv`](https://github.com/astral-sh/uv) | MIT or Apache-2.0 |
| Python | Python Software Foundation License |

## Only with Docker (Option C)

The image is built on your computer from these; the project publishes no image. System
library licences were read from the built image on 2026-12-06.

| Part | Licence |
|---|---|
| Base image [`python:3.13-slim-bookworm`](https://hub.docker.com/_/python): Debian 12 and Python | Python Software Foundation License; Debian's packages each under their own, in `/usr/share/doc` in the image |
| `libgl1` (libglvnd) | MIT-style |
| `libglib2.0-0` (GLib) | LGPL-2.1 or later |
| `libgomp1` (GCC OpenMP) | GPL-3.0 or later with the GCC Runtime Library Exception |
| PyTorch, the CPU build from `download.pytorch.org` | as `torch` above |
| [Docker Desktop](https://docs.docker.com/subscription/desktop-license/), installed by you | Docker's own terms; free for some uses only |

## Included in this repository

- Fonts in the extension popup, Inter and JetBrains Mono: SIL Open Font License 1.1
  ([`extension/fonts/`](extension/fonts/README.md)).
- The comic art in [`tests/manual/comics/`](tests/manual/comics/CREDITS.md) is from
  **Pepper&Carrot** by David Revoy, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
  with translations by its community translators. Authors, translators and the changes made
  are listed there. It is **not** covered by this project's MIT licence.
- The self-test pictures in `backend/install/selftest/` are plain sentences rendered for this
  project.
