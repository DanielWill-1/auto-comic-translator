# Changelog

## 1.1.0 (not released)

- Docker as an optional third way to run the server, beside the typed commands and the `.bat`
  files (README, "Option C"). Not finished: a full setup and translating in Docker have not
  been run yet.
- A failed self-test no longer tells everyone to run `setup.bat`.

## 1.0.0 (2026-12-05)

First release. Read Japanese, Korean and Chinese comics in English in a Chromium browser,
translated entirely on your own Windows computer.

### What works

- Pages translated as you scroll, drawn over the artwork or listed in a translation feed
- Japanese, Korean, Chinese (Simplified and Traditional) to English
- Per-site permission, chapter memory, names list, fast mode, light and dark
- Setup by typing a few commands, or with optional one-click scripts on Windows
- A built-in test page with openly licensed sample comics, where you can also try pictures
  from your own computer
- No account, no cloud service, no outside connections while translating

### Known limitations

- Small local models: names, slang and sentences split across bubbles are often wrong
- Sound effects and stylised lettering are often missed
- Text areas are found for about 60% of text; clean bubbles is weak on dense Japanese pages
- A dense page can take many seconds on a laptop processor
- Some sites block image requests from extensions
- Windows only; Microsoft Edge has had only an automated check
- Unsigned scripts and a developer-mode extension: expect warnings from Windows and Chrome

### Installing

Download **Source code (zip)** from the release and follow
[`docs/INSTALL.md`](docs/INSTALL.md). Windows 10 or 11 (64-bit), about 4 GB of disk,
internet only during setup. The attached extension zip is the extension on its own; the
server comes from the source download.
