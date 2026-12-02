"use strict";

/*
 * Phase 4.1 — the typesetting engine inside the overlay renderer, the
 * `smartTypesetting` setting, and its popup switch.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { createOverlayEnvironment, createEnvironment, successResult } = require("./harness.js");

const lib = (name) =>
  import(pathToFileURL(path.join(__dirname, "..", "..", "extension", "lib", name)).href);

function region(x1, y1, x2, y2, text, extra = {}) {
  return {
    original_text: "原文",
    translated_text: text,
    translation_status: "ok",
    source_language: "ja",
    bbox: { x1, y1, x2, y2 },
    ...extra,
  };
}

function payload(regions, width = 1000, height = 2000) {
  return { api_version: "1", source_language: "ja", target_language: "en", image: { width, height }, regions };
}

const px = (value) => parseFloat(value);
function boxOf(element) {
  return {
    left: px(element.style.left),
    top: px(element.style.top),
    width: px(element.style.width),
    height: px(element.style.minHeight),
  };
}

// natural 1000x2000 shown at 500x1000: a natural 34 x 180 column is 17 x 90 on screen
const COLUMN = [600, 400, 634, 580];

// --- smart layout in the renderer --------------------------------------------------

test("a narrow column is drawn in a wider box with whole words and a readable font", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Here's the bowl!")]));

  const [element] = env.regions();
  const box = boxOf(element);
  assert.equal(element.dataset.actFit, "lines");
  assert.equal(element.dataset.actGrown, "true");
  assert.ok(box.width > 17 * 2, `box ${box.width}px should be much wider than the 17px column`);
  assert.ok(px(element.style.fontSize) >= 11);
  assert.ok(box.left <= 300 && box.left + box.width >= 317, "must still cover the source column");
  assert.ok(box.top <= 200 && box.top + box.height >= 290);
  assert.equal(element.textContent.replace(/\n/g, " "), "Here's the bowl!");
});

test("the box stays inside the image", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  // a column right at the left edge and one right at the bottom-right corner
  env.renderer.render(
    image,
    payload([
      region(0, 100, 34, 280, "Good morning, everyone, how are you today?"),
      region(966, 1820, 1000, 2000, "See you tomorrow, my friend"),
    ]),
  );
  for (const element of env.regions()) {
    const box = boxOf(element);
    assert.ok(box.left >= -1e-6 && box.top >= -1e-6, JSON.stringify(box));
    assert.ok(box.left + box.width <= 500 + 1e-6, JSON.stringify(box));
    assert.ok(box.top + box.height <= 1000 + 1e-6, JSON.stringify(box));
  }
});

test("a box never grows outside the visible part of a cropped image", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  // object-fit: cover crops the bitmap inside the element box
  const image = env.addImage({
    naturalWidth: 1000,
    naturalHeight: 1000,
    renderedWidth: 200,
    renderedHeight: 400,
    objectFit: "cover",
  });
  env.renderer.render(image, payload([region(400, 400, 440, 560, "A fairly long sentence for a narrow place")], 1000, 1000));
  const [element] = env.regions();
  const box = boxOf(element);
  assert.ok(box.left >= -1e-6 && box.top >= -1e-6);
  assert.ok(box.left + box.width <= 200 + 1e-6);
  assert.ok(box.top + box.height <= 400 + 1e-6);
});

test("neighbouring columns are not drawn over each other when there is room", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(
    image,
    payload([
      region(600, 400, 634, 580, "I never expected this to happen"),
      region(540, 400, 574, 580, "It will become that big"),
    ]),
  );
  const [a, b] = env.regions().map(boxOf);
  const overlap =
    Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  assert.ok(overlap <= 0.05 * Math.min(a.width * a.height, b.width * b.height), `overlap ${overlap}`);
});

test("translated text is still inserted as text, never markup", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "<img src=x onerror=alert(1)> hello")]));
  assert.equal(env.document.querySelectorAll("img").filter((el) => el !== image).length, 0);
  assert.match(env.regions()[0].textContent.replace(/\n/g, " "), /<img src=x onerror=alert\(1\)>/);
});

test("fallback and empty regions are still skipped, and the rest are laid out", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(
    image,
    payload([
      region(100, 100, 300, 160, "Kept"),
      region(100, 300, 300, 360, "skipped", { translation_status: "fallback" }),
      region(100, 500, 300, 560, "   "),
      region(-5, 0, 10, 10, "out of range"),
    ]),
  );
  assert.deepEqual(env.regions().map((element) => element.textContent), ["Kept"]);
  assert.equal(env.renderer.regionCount(image), 1);
});

test("a roomy box is left at its original size", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(100, 100, 500, 220, "Hi")]));
  const box = boxOf(env.regions()[0]);
  assert.equal(box.left, 50);
  assert.equal(box.top, 50);
  assert.equal(box.width, 200);
  assert.equal(box.height, 60);
  assert.equal(env.regions()[0].dataset.actGrown, undefined);
});

// --- off, or unavailable: the original behaviour ----------------------------------------

test("with smart typesetting off, regions keep the source box and the browser wraps", () => {
  const env = createOverlayEnvironment({ typesetting: true, smart: false });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Here's the bowl!")]));
  const [element] = env.regions();
  const box = boxOf(element);
  assert.equal(element.dataset.actFit, undefined);
  assert.deepEqual([box.left, box.top, box.width, box.height], [300, 200, 17, 90]);
  assert.equal(element.textContent, "Here's the bowl!");
  assert.equal(env.renderer.isSmartTypesetting(), false);
});

test("without the typesetting module the renderer behaves exactly as before", () => {
  const env = createOverlayEnvironment({ typesetting: false });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Here's the bowl!")]));
  const [element] = env.regions();
  assert.equal(element.dataset.actFit, undefined);
  assert.deepEqual([px(element.style.left), px(element.style.width)], [300, 17]);
  assert.equal(env.renderer.isSmartTypesetting(), false);
});

test("switching smart typesetting redraws what is on screen without a new render", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Here's the bowl!")]));
  const renders = env.events.filter((e) => e.event === "rendered").length;
  assert.equal(env.regions()[0].dataset.actFit, "lines");

  env.renderer.setSmartTypesetting(false);
  assert.equal(env.regions()[0].dataset.actFit, undefined);
  assert.equal(px(env.regions()[0].style.width), 17);

  env.renderer.setSmartTypesetting(true);
  assert.equal(env.regions()[0].dataset.actFit, "lines");
  assert.ok(px(env.regions()[0].style.width) > 17);
  assert.equal(env.events.filter((e) => e.event === "rendered").length, renders, "no new render events");
  assert.equal(env.renderer.overlayCount(), 1);
});

test("setting the same mode again changes nothing", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Hello")]));
  const before = env.regions()[0];
  env.renderer.setSmartTypesetting(true);
  assert.equal(env.regions()[0], before, "the element must not be rebuilt");
});

test("resizing the image lays the text out again for the new size", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(...COLUMN, "Here's the bowl and a bit more")]));
  const before = boxOf(env.regions()[0]);

  image.rect = { ...image.rect, width: 250, height: 500, right: 250, bottom: 500 };
  image.clientWidth = 250;
  image.clientHeight = 500;
  env.resizeObservers()[0].trigger([{ target: image }]);

  const after = boxOf(env.regions()[0]);
  assert.notDeepEqual(after, before);
  assert.ok(after.left + after.width <= 250 + 1e-6);
  assert.ok(after.top + after.height <= 500 + 1e-6);
});

// --- the content script ---------------------------------------------------------------------

function wideResult() {
  const result = successResult();
  result.payload.image = { width: 1000, height: 2000 };
  result.payload.regions = [region(...COLUMN, "Here's the bowl!")];
  return result;
}

async function translated(storage) {
  const env = createEnvironment({ storage, translate: async () => wideResult() });
  const image = env.addImage({ naturalWidth: 1000, naturalHeight: 2000, renderedWidth: 500, renderedHeight: 1000 });
  await env.ready();
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  return env;
}

test("overlays are smart by default", async () => {
  const env = await translated({});
  assert.equal(env.overlayRegions()[0].dataset.actFit, "lines");
});

test("a saved 'off' keeps the source box", async () => {
  const env = await translated({ smartTypesetting: false });
  assert.equal(env.overlayRegions()[0].dataset.actFit, undefined);
  assert.equal(px(env.overlayRegions()[0].style.width), 17);
});

test("a corrupted saved value means smart", async () => {
  const env = await translated({ smartTypesetting: "no" });
  assert.equal(env.overlayRegions()[0].dataset.actFit, "lines");
});

test("flipping the setting redraws the page without retranslating", async () => {
  const env = await translated({});
  assert.equal(env.translateCalls.length, 1);

  env.changeSetting("smartTypesetting", false);
  assert.equal(env.overlayRegions()[0].dataset.actFit, undefined);
  env.changeSetting("smartTypesetting", true);
  assert.equal(env.overlayRegions()[0].dataset.actFit, "lines");
  assert.equal(env.translateCalls.length, 1, "no request may be sent for a style change");
});

// --- the setting and its switch --------------------------------------------------------------------

function installChrome(stored = {}) {
  const writes = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...stored }),
        set: async (values) => writes.push(values),
      },
    },
  };
  return writes;
}

test("smart typesetting defaults to on and round-trips", async () => {
  const { DEFAULT_SETTINGS, loadSettings } = await lib("settings.js");
  assert.equal(DEFAULT_SETTINGS.smartTypesetting, true);
  installChrome();
  assert.equal((await loadSettings()).smartTypesetting, true);
  installChrome({ smartTypesetting: false });
  assert.equal((await loadSettings()).smartTypesetting, false);
});

test("a corrupted smartTypesetting value falls back to on, and only booleans are saved", async () => {
  const { loadSettings, saveSetting } = await lib("settings.js");
  for (const bad of ["false", 0, null, {}, []]) {
    installChrome({ smartTypesetting: bad });
    assert.equal((await loadSettings()).smartTypesetting, true, JSON.stringify(bad));
  }
  const writes = installChrome();
  assert.equal(await saveSetting("smartTypesetting", false), false);
  assert.deepEqual(writes, [{ smartTypesetting: false }]);
  for (const bad of ["true", 1, null, undefined]) {
    await assert.rejects(saveSetting("smartTypesetting", bad), /text fitting/i);
  }
});

test("the file the registered scripts load includes the typesetting module before the overlay", async () => {
  const { CONTENT_SCRIPT_FILES } = await lib("sites.js");
  const list = [...CONTENT_SCRIPT_FILES];
  assert.ok(list.includes("lib/typesetting.js"));
  assert.ok(list.indexOf("lib/typesetting.js") < list.indexOf("lib/overlay-renderer.js"));
});
