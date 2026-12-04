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

Windows 10 or 11 (64-bit), Chrome or another Chromium browser, about 4 GB of disk, and the
internet once. No graphics card.

1. Download the latest [release](https://github.com/DanielWill-1/auto-comic-translator/releases)
   (**Source code (zip)**) and extract it.
2. Double-click **`setup.bat`** (once).
3. Double-click **`start-backend.bat`**.
4. In `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose
   the `extension` folder.
5. Open a comic page, click the extension, press **Enable on this site**, and scroll.

**[`docs/INSTALL.md`](docs/INSTALL.md)** walks through each step, including the Windows warnings to
expect, updating and uninstalling.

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
- Windows only. Microsoft Edge, macOS and Linux have not been tested.
- The extension is installed with **Load unpacked** and the scripts are unsigned, so the
  browser and Windows may warn you. Store listings and signing cost money; this project
  does not.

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
[licences](THIRD_PARTY_LICENSES.md), and the sample comic screenshots in `samples/` are not
covered by it.
