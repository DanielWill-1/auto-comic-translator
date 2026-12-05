# Privacy

Auto Comic Translator has no account, no analytics, no advertising and no cloud service.
Reading and translating happen on your computer. The project receives nothing from you.

## While translating

- The extension runs only on sites you enable, plus the built-in test page at
  `http://127.0.0.1:8080`.
- To read a page it fetches the comic image, from the site itself or from an image server you
  allowed for that site. Those servers see a request for the image, as they do when your
  browser shows it. Requests to a different server than the page are sent without cookies.
- The image is sent to the local server at `127.0.0.1:8000`. If you change the server
  address under **Developer options**, images go to the address you enter.
- The server makes no outside network connections. This was checked on 2026-12-04 by
  loading all models and translating Japanese, Korean and Chinese pages with outgoing
  connections recorded: there were none.

## What is stored, and how to remove it

| Where | What | Remove it |
|---|---|---|
| `data\cache.sqlite3` | Recognised and translated text, with a fingerprint of each image. No images. It has no size limit | `.\.venv\Scripts\python.exe -m backend.cache clear`, or delete the file |
| `data\backend.log` | Times, request numbers, counts and errors. No images or comic text; error messages can contain folder paths | Delete the file |
| Browser extension storage | Settings, your names list, enabled sites, and for remembered chapters their addresses, titles, image addresses and statuses (at most 50 chapters). No translations or images | **Clear all chapter data** in the popup; removing the extension removes everything |

`uninstall.bat` removes the cache and the log.

With Docker, the cache and the log are in the volume `auto-comic-translator_data`; the
[uninstall command](../README.md#option-c-docker) removes it.

## During setup

Setup downloads software and models, so these services see your IP address and what you
download: Astral (`uv`) and GitHub (`uv` and Python), the Python Package Index (packages),
Hugging Face (translation models) and PaddleOCR's model hosts (OCR models). Their own
privacy policies apply. Nothing about you or your comics is sent.

Setup with Docker contacts Docker Hub (the base image), Debian's package servers (system
libraries), the Python Package Index and PyTorch's package index (packages), Hugging Face and
PaddleOCR's model hosts. Docker Desktop is a separate product with its own privacy policy and
usage settings. The check above for outside connections while translating has not yet been
repeated in Docker.

## Security

The server has no password. It listens on `127.0.0.1`, so other computers cannot reach it,
but programs on your own computer can. Browsers let only extensions read its answers. Do not
change it to listen on your network. In Docker the server listens on all addresses *inside its
container*, and `compose.yaml` publishes it on your computer's `127.0.0.1` only; keep it so.
