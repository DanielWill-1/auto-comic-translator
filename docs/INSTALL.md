# Install

Windows 10 or 11 (64-bit) and Chrome or another Chromium browser. You need the internet
**once**, for about 2 GB of downloads, and about 4 GB of free disk space. No graphics card,
account or payment.

## 1. Download

On the [releases page](https://github.com/DanielWill-1/auto-comic-translator/releases),
download **Source code (zip)** of the latest release. Right-click the file →
**Properties** → tick **Unblock** if the box is there → **OK**. Then **Extract All** into a
folder you will keep, for example `C:\AutoComicTranslator`. The program runs from this
folder.

## 2. Set up (once)

To use Docker instead of steps 2 and 3, follow
[Option C in the README](../README.md#option-c-docker), then continue at step 4. It is new and
not yet fully checked.

The `.bat` files in steps 2 and 3 are **optional**. To type the commands yourself instead, follow
[Option A in the README](../README.md#option-a-type-the-commands-yourself), then continue at
step 4. [What the scripts do](../README.md#what-the-bat-files-do) is listed there too.

With the scripts: double-click **`setup.bat`**.

It explains each step, asks before installing [`uv`](https://docs.astral.sh/uv/) if you do
not have it, downloads Python, the packages and the models into the folder, and ends by
translating a sample in each language. Wait for **Setup finished**. At the end it offers to
start the translator whenever you sign in; answer `n` if unsure.

**Windows may warn you first** ("Windows protected your PC" or "Open File - Security
Warning"). That is expected: these are plain scripts from the internet without a paid
signing certificate. Choose **More info → Run anyway**, or **Run**. You can read them first;
[`SETUP_DETAILS.md`](SETUP_DETAILS.md) also shows how to do everything by hand.

If a download stops moving, press **Ctrl+C**, close the window and run `setup.bat` again. It
continues where it stopped.

## 3. Start the translator

Double-click **`start-backend.bat`**. When it says **Ready**, the server runs in a
minimised window. Close that window to stop it. Do this each time you want to translate
(unless you chose to start it at sign-in).

## 4. Add the extension to your browser (once)

1. Open `chrome://extensions` (in Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. Press **Load unpacked** and choose the **`extension`** folder inside your folder.
4. Pin **Auto Comic Translator** to the toolbar.

The browser may remind you that a developer-mode extension is installed. That is because the
extension is not published in a paid browser store; keep it enabled.

## 5. Translate your first page

1. Open a comic page.
2. Click the extension's icon. The pill at the top should say **Connected**.
3. Press **Enable on this site** and allow the browser's prompt.
4. Scroll. The first page is the slowest, while the models load. Press **Feed** at the bottom
   right to read the text as a list. **Alt+Click** translates a single image.

![The popup in dark and light](images/popup.png)

![The translation feed in dark and light](images/feed.png)

## Check it with the built-in test page (optional)

With the server running, open PowerShell in your folder and run:

```powershell
.\.venv\Scripts\python.exe -m http.server 8080 --bind 127.0.0.1
```

(With Docker: `docker compose --profile testpage up -d`.)

Then open <http://127.0.0.1:8080/tests/manual/>. This one page is always enabled. It has openly
licensed sample pages, and **Try your own pages** for pictures from your computer.

## Update

Close the server window. Download and extract the new version **over the same folder**
(your models are kept), run `setup.bat` again (or the setup commands), then press **Reload** on the extension at
`chrome://extensions` and refresh your comic tabs.

With Docker, run `docker compose --profile testpage down` first, and rebuild with
`docker compose run --rm --build setup` instead of running `setup.bat`, then
`docker compose up -d`.

## Uninstall

Close the server window, double-click **`uninstall.bat`** (optional: it tidies the folder and
the sign-in shortcut), remove the extension at `chrome://extensions`, and delete the folder.

With Docker, first run
`docker compose --profile setup --profile testpage down --volumes --rmi all` in the folder.

Something wrong? See [`TROUBLESHOOTING.md`](TROUBLESHOOTING.md).
