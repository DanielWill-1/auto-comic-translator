<img src="docs/images/logo.png" alt="" width="72">

# Auto Comic Translator

Read Japanese, Korean and Chinese comics in English, in your browser, **translated entirely
on your own computer**. A Chromium extension finds comic pages as you scroll, a small local
server reads and translates them, and the English is drawn over the page.

Free and open source. No account, no paid API, no cloud: your pages never leave your machine.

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

## Install and run

Windows 10 or 11 (64-bit), Chrome or another Chromium browser, about 4 GB of free disk, and
the internet once. No graphics card.

### 1. Get the code

Download **Source code (zip)** from the
[latest release](https://github.com/DanielWill-1/auto-comic-translator/releases/latest) and
extract it into a folder you will keep, or:

```powershell
git clone https://github.com/DanielWill-1/auto-comic-translator.git
```

### 2. Set up and start the server

Choose **one** of three ways; they do the same job. **The `.bat` files are optional**: if you
would rather not run scripts from the internet, type the commands yourself, or use Docker.

#### Option A: type the commands yourself

Install [`uv`](https://docs.astral.sh/uv/), a free tool that fetches Python and packages,
then open a new PowerShell window:

```powershell
winget install --id=astral-sh.uv -e
```

Set up once, inside the project folder:

```powershell
cd C:\path\to\auto-comic-translator
uv venv --python 3.13 .venv
uv pip install --python .venv\Scripts\python.exe -r requirements.txt
.\.venv\Scripts\python.exe -m backend.install.download_models
.\.venv\Scripts\python.exe -m backend.install.download_ocr_models --fast
.\.venv\Scripts\python.exe -m backend.install.self_test
```

Start the server whenever you want to translate:

```powershell
.\.venv\Scripts\python.exe -m backend.serve
```

Keep that window open; press **Ctrl+C** to stop. <http://127.0.0.1:8000/ready> shows whether
the models were found. There is no need to "activate" the environment or change any
PowerShell setting.

#### Option B: use the scripts

Double-click **`setup.bat`** once, then **`start-backend.bat`** whenever you want to
translate. [What they do](#what-the-bat-files-do) is described below. Windows may warn you
first because the files are not signed.

#### Option C: Docker

> **New for version 1.1 and not finished.** The image builds, the server starts in a container
> and the server tests pass there, but **a full setup with the models, and translating, have
> not been run in Docker yet**. It is not in the 1.0.0 download. Use A or B if you want a way
> that has been checked.

This runs the server in a container, without installing Python or running scripts on Windows.
It needs [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/)
with Linux containers, normally through WSL 2; turning WSL 2 on for the first time needs
administrator rights. Docker Desktop has its
[own terms](https://docs.docker.com/subscription/desktop-license/): free for personal use,
education, non-commercial open source and small businesses, paid for larger organisations.

Setup downloads a Linux image with Python, the packages and the models, and builds an image of
about 2.7 GB on your computer. Allow about 10 GB of free disk.

Start Docker Desktop, then set up once, inside the project folder:

```powershell
cd C:\path\to\auto-comic-translator
docker compose run --rm setup      # build, download the models, self-test
```

Start and stop the server:

```powershell
docker compose up -d               # start
docker compose down                # stop
```

It listens on `127.0.0.1:8000` only, and does not start again by itself after a restart.
<http://127.0.0.1:8000/ready> shows whether the models were found. Do not run it at the same
time as the server from Option A or B: both use that address.

After downloading a newer version of the project, rebuild before starting:

```powershell
docker compose run --rm --build setup
docker compose up -d
```

To uninstall, run this in the project folder, then remove the extension and delete the folder:

```powershell
docker compose --profile setup --profile testpage down --volumes --rmi all
```

That removes the containers, the image, the models and the translation cache. Docker keeps its
build cache; `docker builder prune` clears it, including that of your other Docker projects.
[`docs/SETUP_DETAILS.md`](docs/SETUP_DETAILS.md#docker) has more.

### 3. Add the extension and translate

1. In `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose
   the `extension` folder.
2. Open a comic page, click the extension, press **Enable on this site**, and scroll.

**[`docs/INSTALL.md`](docs/INSTALL.md)** walks through each step, including updating and
uninstalling.

### Try it with your own pages or the samples

No comic site to hand? With the server running, serve the built-in test page from the project
folder:

```powershell
.\.venv\Scripts\python.exe -m http.server 8080 --bind 127.0.0.1
```

With Docker, use `docker compose --profile testpage up -d` instead, and
`docker compose --profile testpage down` to stop both it and the server.

Open <http://127.0.0.1:8080/tests/manual/>. Use **Try your own pages** to pick pictures from
your computer (they are not sent to the internet), or scroll down to the sample pages from
[Pepper&Carrot](https://www.peppercarrot.com) by David Revoy
([CC BY 4.0](tests/manual/comics/CREDITS.md)).

For more openly licensed comics, Pepper&Carrot publishes all its episodes in Japanese, Korean
and Chinese, among many languages. Check the licence before reusing pages from anywhere else.

## What the `.bat` files do

Each `.bat` file is a few lines that run the PowerShell script of the same job in
[`scripts/`](scripts), then keep the window readable. They are plain text: open them in
Notepad before running them. They start PowerShell with `-ExecutionPolicy Bypass`, which lets
that one run use the script and does not change your Windows settings. They do not ask for
administrator rights.

### `setup.bat` (once) → [`scripts/setup.ps1`](scripts/setup.ps1)

| Step | What happens | Comes from | Ends up in |
|---|---|---|---|
| 1 | Looks for `uv`. If it is missing, **asks first**, then runs uv's official installer (`irm https://astral.sh/uv/install.ps1 \| iex`). Install `uv` yourself beforehand to skip this | astral.sh | your user profile |
| 2 | Creates a private Python 3.13 environment (replacing a broken one) and installs the packages listed in [`requirements.txt`](requirements.txt) | uv's Python builds, PyPI | `.venv\`, plus uv's shared cache in your user profile |
| 3 | Downloads the Japanese, Korean and Chinese translation models and tries each on a sentence | Hugging Face | `models\marian-*` |
| 4 | Downloads the text recognition models, including those for Fast mode, unless PaddleX already has them on your computer | PaddleX's model host (Hugging Face by default) | `models\paddlex\` |
| 5 | Reads and translates one sample picture per language to prove the installation works | nothing | nothing |
| Last | **Asks** whether to start the server when you sign in; `y` puts a shortcut in your Startup folder. `setup.bat -NoStartup` skips the question | nothing | your Startup folder |

It stops at the first failure and says so. Running it again skips what is already installed.

### `start-backend.bat` (each time) → [`scripts/start-backend.ps1`](scripts/start-backend.ps1)

1. Checks that setup has been done.
2. If a server already answers on `127.0.0.1:8000`, says so and stops there.
3. Otherwise runs `python -m backend.serve` in a minimised window, waits up to three minutes
   for it to answer, and shows the end of the log if it does not.

Close the minimised window to stop the server. It downloads nothing.

### `uninstall.bat` → [`scripts/uninstall.ps1`](scripts/uninstall.ps1)

1. Refuses to run outside the project folder, or while the server is running.
2. Lists what it will delete and **asks**: `.venv`, the translation and text recognition
   models in `models\`, the translation cache and logs in `data\`, and the sign-in shortcut
   if it points to this folder.
3. Leaves everything else, including your own files, the browser extension (remove it in the
   browser) and `uv`.

To uninstall by hand, close the server and delete the project folder.
[`docs/SETUP_DETAILS.md`](docs/SETUP_DETAILS.md) lists what is kept outside it.

## Using it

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

## Known limitations

- Translation is by small models that run on your computer: names, slang and sentences split
  across bubbles are often wrong. The **Names and terms** list fixes names.
- Sound effects and stylised lettering are often missed or mistranslated.
- A text area is found for only about 60% of text, and clean bubbles works well on captions
  and plain webtoon bubbles, much less on dense Japanese pages.
- Speed depends on your processor: on a six-core laptop a typical page takes a few seconds,
  a dense one much longer.
- Sites that block image requests from extensions cannot be translated.
- Windows only. Microsoft Edge has had only an automated check; macOS and Linux have not
  been tried.
- The extension is installed with **Load unpacked** and the scripts are unsigned, so the
  browser and Windows may warn you. Store listings and signing cost money; this project
  does not.

## Future scope: more languages

Planned for after the first release. **None of these works yet**, and none has been tested.
The text recognition library the project uses (PaddleOCR) lists all of them, and each has a
public translation model to try:

| Language | Translation model to evaluate (`Helsinki-NLP/…`) | Model licence |
|---|---|---|
| Spanish | `opus-mt-es-en` | Apache-2.0 |
| French | `opus-mt-fr-en` | Apache-2.0 |
| German | `opus-mt-de-en` | Apache-2.0 |
| Italian | `opus-mt-it-en` | Apache-2.0 |
| Portuguese | `opus-mt-ROMANCE-en` (shared by several Romance languages) | Apache-2.0 |
| Indonesian | `opus-mt-id-en` | Apache-2.0 |
| Vietnamese | `opus-mt-vi-en` | Apache-2.0 |
| Thai | `opus-mt-th-en` | Apache-2.0 |
| Russian | `opus-mt-ru-en` | CC-BY-4.0 |
| Arabic | `opus-mt-ar-en` (also needs right-to-left reading order) | Apache-2.0 |

Adding a language means: its recognition and translation models in setup (as an **optional**
download, so the default install does not grow), the language settings in the server and the
popup, sample pages to judge quality on, and tests. **Auto detect** will need extra work,
because most of these share an alphabet and cannot be told apart by their characters alone.

Translating *into* languages other than English could follow later.

## Documentation

| File | Contents |
|---|---|
| [`docs/INSTALL.md`](docs/INSTALL.md) | Install, run, update, uninstall |
| [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) | When something does not work |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | What is sent and stored |
| [`docs/`](docs/README.md) | All documents, including setup details and the API |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Development, tests, project layout, releasing |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed in each version |
| [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) | Models and packages used |

## License

[MIT](LICENSE). Downloaded models and packages have their own
[licences](THIRD_PARTY_LICENSES.md). The comic art in
[`tests/manual/comics/`](tests/manual/comics/CREDITS.md) is from Pepper&Carrot by David Revoy,
under CC BY 4.0, not MIT.
