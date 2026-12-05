# Chapter test fixture (Phase 3.4 / 3.5 / 3.6)

A local, comic-like page used to check the lazy queue, the on-image overlay, and
the translation feed in a real browser. Its pictures are openly licensed pages from
Pepper&Carrot by David Revoy ([credits](comics/CREDITS.md)); nothing is downloaded when the
page runs. **Try your own pages** at the top shows pictures you pick from your computer.

Serve the repository root and open the fixture:

```bash
python -m http.server 8080 --bind 127.0.0.1
# http://127.0.0.1:8080/tests/manual/
```

Start the backend first (`uvicorn backend.main:app --host 127.0.0.1 --port 8000`)
and load the unpacked `extension/` directory in Chromium.

## Detection rules the fixture is built around

`extension/lib/image-detector.js` marks an image as a candidate only when it is
connected, visible, at least `300 × 300` natural pixels, at least `150000` pixels
in area, at least 1 px in both rendered dimensions, and not an SVG or a tiny
tracking-style asset. Labels are `figcaption` elements placed outside the image,
so the reader's own content is never mistaken for page furniture.

## Inventory

Candidates (expected to be outlined and translated):

| Section | Image | Natural size | Notes |
| --- | --- | --- | --- |
| Japanese 1 | `japanese/page-1.jpg` | 900 × 1245 | three wide panels |
| Japanese 2 | `japanese/page-2.jpg` | 900 × 1245 | many speech bubbles |
| Japanese 3 | `japanese/page-3.jpg` | 900 × 1245 | captions and a poster (also the narrow case) |
| Japanese 4 | `japanese/page-4.jpg` | 900 × 1245 | panels of mixed width (also the duplicate pair) |
| Chinese 1 | `chinese/panel-1.jpg` | 900 × 433 | one bubble on a dark panel |
| Chinese 2 | `chinese/panel-2.jpg` | 900 × 350 | wide panel with bubbles |
| Chinese 3 | `chinese/panel-3.jpg` | 900 × 390 | wide panel with bubbles |
| Korean 1 | `korean/no-text.jpg` | 543 × 559 | artwork only, no text expected |
| Korean 2 | `korean/panel-1.jpg` | 1103 × 329 | wide panel |
| Duplicate A/B | `japanese/page-4.jpg` ×2 | 900 × 1245 | same source rendered twice, two entries |
| Responsive | `japanese/page-5.jpg` | 900 × 1245 | `width: 100%`, `max-width: 520px` |
| Narrow | `japanese/page-3.jpg` | 900 × 1245 | rendered 180 px wide to force wrapping |

That is 13 candidate `<img>` elements on load, all files in `comics/`. Pictures you add under
**Try your own pages** are candidates too, if they are large enough.

Rejections (expected to stay unmarked):

| Case | Image | Why it is rejected |
| --- | --- | --- |
| SVG icon | `assets/tiny-icon.svg` | SVG source, no raster dimensions |
| SVG avatar | `assets/avatar.svg` | SVG source |
| SVG banner | `assets/banner.svg` | SVG source, and only 120 px tall |
| Hidden image | `japanese/page-4.jpg` in `.hidden-card` | `display: none` |
| Broken image | `assets/missing-comic-page.png` | intentionally missing file |
| Tiny raster | `assets/tiny-panel.png` | 32 × 24, below both thresholds |
| Japanese crops | `japanese/strip-1` to `strip-3` | comic crops below the 300 px height |
| Chinese crops | `chinese/strip-1`, `strip-2` (263 px high) | below the 300 px height |
| Korean crops | `korean/strip-1`, `strip-2` (263 px high) | below the 300 px height |
| Lazy placeholder | `assets/placeholder.svg` | SVG placeholder until replaced |

The below-threshold entries are real comic crops, so the detector's size rules are exercised
by genuine material rather than only by icons.

## Controls

| Control | Effect |
| --- | --- |
| **Add dynamic comic image** | Appends a real Japanese, Chinese, or Korean page (cycling) to `#dynamic-reader` |
| **Remove dynamic image** | Removes the most recently added panel |
| **Load real image** | Replaces the SVG placeholder in `#lazy-comic-image` with a real Chinese page |
| **Toggle responsive width** | Switches the responsive card between `max-width: 520px` and `300px` to force a resize |

## Phase 3.4 checks (lazy queue)

> The orange outlines and debug cards these older checks refer to are **developer
> only** since Phase 3.7. Turn on *Developer options → Developer mode* in the popup to
> see them. With it off, judge the same checks by the translation badge ("Translating…")
> and the overlay instead of an outline.

1. Load the page with the backend running and the popup's source language set to
   **Japanese**. Only the images near the viewport should be outlined, and at most
   one request should be in flight.
2. Scroll slowly through the Japanese section. Each image should be outlined,
   translated once, and keep its overlay while scrolling back up.
3. Scroll back and forth across a translated image: it must not be translated a
   second time (no repeat entries in the backend log).
4. Alt+Click an image that is already translated: the stored result is shown
   again and no new request is sent.
5. Alt+Click an image that failed: exactly one new request is sent.
6. Press **Add dynamic comic image** and scroll to it: the new image is
   discovered and translated. Press **Remove dynamic image**: no error appears.
7. Press **Load real image**, then scroll to it: the replaced source is
   discovered and translated.

## Phase 3.5 checks (overlay)

1. Each translated image shows the translated text inside the region rectangles
   of the original image, with no layout shift (the page must not reflow).
2. Press **Toggle responsive width** with an overlay visible: the overlay follows
   the image immediately (ResizeObserver) and the text stays inside its region.
3. Scroll a translated image partly out of view: overlays scroll with the page and
   stay aligned.
4. Toggle **Show translations on image** off and on in the popup: overlays
   disappear and come back without new requests.
5. Alt+Click one image: the development card expands with region details; the
   automatically translated images keep theirs collapsed.

## Phase 3.6 checks (translation feed)

1. Translate two or three images, then press the **Feed** button (bottom-right).
   Every translated image should be listed with its index, language pair, region
   summary, and each region's original and translated text.
2. Confirm the entries are in page order even if you translated a lower image
   first (scroll to image 3 before image 1).
3. Confirm the feed panel does not change the page layout (no reflow, and the
   comic reader keeps its own scroll position).
4. Click an entry header: the browser scrolls that image into view smoothly and
   **no new request** is sent.
5. Scroll the page: the entry for the image crossing the middle of the viewport
   is highlighted, and only that one.
6. Check the Korean near-square panel (no text expected): it should produce an
   empty result rather than an error, and no feed entry with invented text.
7. Alt+Click an image whose request failed: the compact "Translation unavailable"
   entry is replaced in place by the successful result.
8. Switch the popup's source language to **Korean** (or another language): every
   overlay and feed entry disappears, and scrolling back re-translates the images
   under the new language.
9. Disable the translator from the popup: overlays and the feed panel both
   disappear. Re-enable it: they come back without new requests.
10. Confirm the feed never shows request IDs, timings, or bounding boxes.

## Phase 3.7 checks (reliability and polish) — NOT YET RUN BY THE OWNER

These cover the Phase 3.7 work that is built and automatically tested but has
**not** been checked in a real browser. Load the unpacked extension from
`extension/` again first (`chrome://extensions` → reload), because new files were
added and the manifest changed.

**Quiet page by default**

1. With the popup's *Developer options → Developer mode* **off** (the default),
   scroll the fixture: no orange outline around images and no debug card under
   them. Translations still appear as overlays.
2. Turn Developer mode **on**: the outlines and debug cards come back. Turn it
   off: they disappear again without a reload.

**Per-image status badge**

3. While an image translates, a small "Translating…" badge sits in its top-right
   corner and disappears when the overlay appears. Resize the window: the badge
   stays in the corner.
4. Scroll to the Korean near-square panel (no text): a "No text found" badge
   appears and fades away by itself after a few seconds.
5. Stop the backend, then scroll to an untranslated image. The badge says
   **Waiting for backend** (amber border); the image does not turn red.
6. Start the backend again. Within about 30 seconds the badge disappears and the
   image translates by itself. Note how long it took.
7. To provoke the "OCR language not installed" error: stop the backend, rename
   `~/.paddlex/official_models/korean_PP-OCRv5_mobile_rec` to anything else,
   start the backend, choose **Korean** in the popup and scroll. Images show
   **OCR language not installed** and name Korean, with a **Retry** button, and
   never show a file path or status code. (The popup should also grey out
   Korean.) Rename the folder back afterwards.
8. Tab to a **Retry** button: it shows a white focus ring and Enter/Space retries.

**Overlay anchoring (new fix, please look closely)**

9. On the fixture the overlay text should sit exactly over the source text, as
   before. This matters most on a **real** comic page: the overlay layer used to
   rely on its static position, which only happened to be right in flex/grid
   containers. It now has `top: 0; left: 0` explicitly. If regions appear shifted
   down by roughly the image height on any page, that is a regression — tell me
   which site.

**Feed panel with the keyboard**

10. Open the feed with the **Feed** button using Enter: focus lands on the × button.
11. Press **Escape**: the panel closes and focus returns to the **Feed** button.
12. With *reduce motion* enabled in your OS, clicking a feed entry jumps to the
    image instead of scrolling smoothly.
13. A failed image now leaves a "Translation unavailable" entry in the feed (this
    never worked through the content script before, even though the feed itself
    supported it).

**Popup**

14. The popup's site card shows live counts with coloured dots, for example
    `3 translated · 1 queued`, and "Waiting for the backend." while paused. On a
    browser page such as `chrome://extensions` it says the translator is not
    active there.
15. Languages whose OCR models are not installed are greyed out and marked
    "(not installed)"; a saved choice that cannot be served shows a note under
    the picker. If the backend is off, nothing is greyed out.

## Fast mode and per-site opt-in — NOT YET RUN BY THE OWNER

Reload the unpacked extension first. The manifest changed (new permissions), so
Chrome may ask you to approve them.

**Fast mode**

16. Turn **Fast mode** on in the popup and scroll the fixture. Translations should
    arrive noticeably sooner. Look at the Japanese pages: Fast mode is known to add
    the occasional junk region and misread a line, so judge whether that is
    acceptable for you.
17. Turn it off again: new images use the accurate models. Images already translated
    keep their text (nothing is retranslated).
18. If you rename `~/.paddlex/official_models/PP-OCRv6_small_det`, restart the
    backend and reopen the popup: the switch is greyed out with "The faster OCR
    models are not installed on the backend." Rename it back afterwards.

**This site (real comic sites)**

19. Open a real comic reader page you are allowed to read, then open the popup. The
    site card shows the host, an **Off** badge and "Not enabled on <host>. Nothing runs on this site until
    you turn it on." Confirm nothing outlined or injected anything on that page yet.
20. Press **Enable on this site**. The browser shows ONE prompt naming the site and
    the image servers its pages use. Allow it. The card changes to "Enabled on …".
    The page gets translation badges and overlays without a reload.
21. If images do not translate and show **Image server not allowed**, press **Update
    image servers** (a page loads images from servers the scan did not see yet).
22. If they show **Image can't be read**, the image server probably checks the
    `Referer` header, which an extension cannot send. Tell me the site type.
23. Reload the page: it still works (the registration is persistent). Restart the
    browser: still works.
24. Open **Enabled sites** in the popup and press **Remove** next to the site. Reload:
    nothing runs, and chrome://extensions → Details → Site access no longer lists it.
25. Press **Enable on this site** and **decline** the prompt: nothing changes and the
    popup says so.
26. On `chrome://extensions` the card says the extension can't run on that page.

## Phase 4.1 checks (smart typesetting) — NOT YET RUN BY THE OWNER

Reload the unpacked extension first (a new file, `lib/typesetting.js`, was added).

27. Scroll to a Japanese page with vertical text. The English should sit in a box that is
    **wider than the original narrow column**, in readable lines with whole words (no
    "He / re" splits), still covering the original Japanese. Compare with the same page
    after turning **Fit text to the page** off in the popup: the text should snap back to
    the original narrow boxes and spill or crowd. Turn it on again; nothing is
    retranslated (watch the backend log for new requests).
28. Look for text that **runs outside its box** or is **cut off**. The engine measures
    text with a canvas and wraps for a box 4% narrower than the drawn one; if you see any
    line touching or crossing a box edge, tell me the page and your zoom level.
29. Look at neighbouring columns/bubbles: boxes should not sit on top of each other. A
    few overlaps are expected in dense pages; many are a problem.
30. Look for boxes that now cover **too much of the artwork**. Note which page and how it
    compares to the original text area.
31. Resize the window and change the browser zoom: the layout should adapt (lines and
    font size change) and stay inside the image.
32. A very long translation (the longer Korean/Chinese sample pages): the text should
    still be fully readable; a trailing "…" means it was truncated, which is a defect worth
    reporting with the page.

## Phase 4.2 checks (speech bubble detection) — NOT YET RUN BY THE OWNER

Restart the **backend** first (it has new code), then reload the unpacked extension. The
backend's cache ignores results from before this change on its own.

33. On a Japanese page with white bubbles, the English should now fill **the bubble** rather
    than just grow around the narrow column. The box should stay inside the bubble outline.
    (With the Developer options on you can tell an in-bubble box by its
    `data-act-in-bubble` attribute in DevTools; with them off, judge by eye.)
34. Look at pages where several bubbles sit side by side at the same height: each bubble
    should have its **own** English text. Before this change, text from neighbouring bubbles
    was merged into one string.
35. The two columns of one bubble should read as **one** translated block, not two separate
    fragments.
36. Find text drawn directly on artwork (no bubble). It should look as it did in 4.1: a box
    grown around the source text, not stretched over a large part of the picture.
37. Compare with detection **off**: start the backend with `ACT_BUBBLE_DETECTION=false`, reload
    the page, and see whether the bubble version is better or worse on the pages you care
    about. If it is worse anywhere, tell me the page.
38. Timing: a dense page should now finish in a fraction of the time. Note how long the
    densest page takes from scroll to overlay. If a region that is real dialogue shows no
    overlay (the feed says "Translation unavailable"), tell me the page: it is the case
    where real text got merged with noise and the model's output was rejected as babble.

## Phase 4.3 checks (reading order and panels) — NOT YET RUN BY THE OWNER

Restart the **backend** first, then reload the extension and the page.

39. Open the translation feed on a Japanese manga page with several panels. The entries
    should follow the story: top panel first, then across each row **right to left**.
40. In a bubble with vertical columns, the single translated block should read the right
    column first. A centred caption should read top to bottom.
41. On an English, Korean or Chinese page the feed should go top to bottom, left to right.
42. On a page with black bands or odd gutters, the order may look like plain top-to-bottom.
    That is expected (one panel); tell me the page if the order is clearly wrong.
43. Compare with analysis **off**: start the backend with `ACT_LAYOUT_ANALYSIS=false` and see
    whether the feed order is better or worse. Tell me any page where it is worse.
44. Text beside a bubble that used to be glued to far-away fragments should now be its own
    entry; a real line should no longer show as "Translation unavailable" because of noise.

## Phase 4.4 checks (chapters and reading ahead) — NOT YET RUN BY THE OWNER

Restart the **backend** first, then reload the extension (an already-enabled site picks up
the new script by itself) and the page. Use a page with several comic images.

45. Open the popup while reading: the site card should also show "Chapter N of M · x%" over a
    thin progress bar.
46. Scroll to one page and wait without scrolling further: the **next two** pages should get
    translated too. Scroll on: they should already be done.
47. Set "Translate ahead" to Off, reload, and check that only pages near the screen are
    translated.
48. Reload a half-read chapter: pages translated before should get their overlays back
    quickly, **without** scrolling to them. Pages never translated should not.
49. While old pages are coming back, scroll to a new page: it should not wait for all of them.
50. Make one page fail (stop the backend mid-translation is not enough, as that pauses; use a
    page whose image cannot be fetched), then press "Retry failed".
51. "Forget this chapter", reload: nothing should come back by itself.
52. "Clear all chapter data", and "Remember chapters" off: no chapter line, and a reload
    behaves like before 4.4.
53. On a real comic site, reload a chapter and say whether pages come back. If they never do,
    its image addresses probably change on every load: tell me the site.

## Phase 4.5 checks (speed) — NOT YET RUN BY THE OWNER

First update the environment: `uv pip install -r requirements.txt`, then restart the
**backend**.

54. Read a chapter at your normal pace with "Translate ahead" at 2: is the next page usually
    ready when you reach it? Note any page that takes more than about 15 seconds.
55. Watch the backend's memory in Task Manager during a long chapter of **full-size** pages:
    it should level off (about 2-3 GB), not keep climbing. If it climbs, set
    `ACT_OCR_ONEDNN=false` and tell me.
56. The backend log should not say "OCR failed with oneDNN". A few
    "ReduceMeanCheckIfOneDNNSupport" lines are harmless library output.

## Phase 4.6 checks (names and terms) - NOT YET RUN BY THE OWNER

Restart the **backend** and reload the **extension** first.

57. In the popup, open "Names and terms", add `name as written = English` for a name on a
    page (copy the original text from the translation feed), press "Save names", then
    translate a page that has the name and has not been translated yet. Does it come out as
    you wrote it, and does the rest of the sentence still read normally?
58. Type a line without `=` and press "Save names": it should name the line number and keep
    the old list. Close and reopen the popup: the saved list is still there, and the box fits
    the popup without sideways scrolling.
59. Change the list and reload the chapter: pages translated with the old list do not come
    back by themselves; they are translated again with the new list when you reach them.
60. Empty the box and save: translations behave as they did without a list.

## Phase 4.7 checks (clean bubbles) - NOT YET RUN BY THE OWNER

Restart the **backend** and reload the **extension** first.

61. Translate a Korean or Chinese caption page with "Clean bubbles" on: is the original
    text gone, the English dark on the bubble's own colour, with no leftover bits of the old
    characters around it?
62. Turn "Clean bubbles" off while looking at it: the dark boxes come back at once, without
    retranslating. Turn it on again.
63. On a Japanese page, some bubbles are cleaned and others keep the dark box. Look for
    anything painted over **drawing** or over a bubble's outline, and for bare English lying
    across other text. Either is a bug: tell me the page.
64. Note small kana left beside cleaned Japanese text (furigana). This is a known limit; say
    whether it bothers you.
65. Resize the window and zoom: patches stay on their text.
66. Turn "Show translations on image" off: patches and English disappear together and the
    page is as it was.

## Redesigned popup (2026-12-04)

Reload the extension at `chrome://extensions` first.

67. The toolbar icon and the popup header show the new logo, with no white corners.
68. Open the popup on the test page: it looks like the design (cards, switches, progress
    bar). Switch Windows between light and dark: the popup follows.
69. The popup is taller than the browser allows, so it scrolls. Check nothing is cut off
    sideways, and say if you would rather have it more compact.
70. **Tab** through the popup: every switch, list, button and the two collapsed sections
    show where focus is, and work from the keyboard.
71. Stop the backend and press the **Connected** pill: it turns to **Offline** with one line
    saying why. Start it and press again.
72. Open the translation feed in light and dark; the feed and its button follow the system.
    Boxes on the artwork stay dark in both.
73. Press the sun/moon button in the popup: popup and feed change together, and stay that
    way after closing the popup and reloading the page. Press it again: back to following
    Windows.
74. Press the same button in the feed, then open the popup: it matches.
75. The feed shows its image and region counts, a green, amber or red dot per image, and
    clicking an image's heading still scrolls to it. Look for page styles leaking into the
    feed on a real site.

## Known limits of this fixture

- The full pages are all Japanese; Chinese and Korean are single panels and crops.
- The Korean near-square panel contains no text, so it is the fixture's zero-region case, not
  a translation case.
- Pepper&Carrot is typeset with horizontal text; vertical Japanese is only covered by pages
  of your own.
- A full scroll translates 13 images and takes several minutes on CPU-only
  inference. Test section by section.
- With **Auto** selected, the readers that share one model set now run once, and
  the source language is resolved from the script of the recognized text rather
  than from the reader that happened to produce it. Han-only pages resolve to
  `zh` (Simplified); select `zh-Hant` explicitly for Traditional Chinese. Auto is
  still slower than an explicit language — prefer one when the page's language is
  known.
