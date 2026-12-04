"use strict";

/* Phase 4.7: the patch over the source text, when it is allowed, and its off switch. */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/typesetting.js");
require("../../extension/lib/translation-api.js");
const { createOverlayEnvironment } = require("./harness.js");

const { layoutRegions } = globalThis.ACTTypesetting;
const { submitImageFromWorker } = globalThis.ACTTranslationApi;

// The image is 1000 x 2000 shown at half size, so image pixels halve on screen.
const region = (extra = {}) => ({
  original_text: "x",
  translated_text: "Hi there",
  translation_status: "ok",
  bbox: { x1: 400, y1: 600, x2: 480, y2: 800 },
  bubble: { x1: 300, y1: 500, x2: 600, y2: 900 },
  bubble_fill: "#ffffff",
  ...extra,
});
const payload = (...regions) => ({
  api_version: "1",
  source_language: "ja",
  target_language: "en",
  image: { width: 1000, height: 2000 },
  regions,
});

function draw(regions, options = {}) {
  const env = createOverlayEnvironment({ typesetting: true, ...options });
  const image = env.addImage();
  env.renderer.render(image, payload(...regions));
  const children = [...env.layers()[0].childNodes];
  return {
    env,
    image,
    children,
    patches: () => env.layers()[0].childNodes.filter((n) => n.dataset.actBubblePatch),
    texts: () => env.layers()[0].childNodes.filter((n) => n.dataset.actTranslationRegion),
  };
}

const px = (value) => Number.parseFloat(value);
const box = (node) => ({
  left: px(node.style.left),
  top: px(node.style.top),
  width: px(node.style.width),
  height: px(node.style.height),
});

test("a flat bubble gets a patch of its colour under the English", () => {
  const { children, patches, texts, env, image } = draw([region()]);
  assert.equal(patches().length, 1);
  assert.equal(children[0].dataset.actBubblePatch, "true", "the patch lies under the text");
  assert.equal(patches()[0].style.backgroundColor, "#ffffff");
  assert.equal(texts()[0].dataset.actClean, "dark");
  assert.match(texts()[0].style.textShadow, /#ffffff/);
  assert.equal(env.renderer.regionCount(image), 1, "a patch is not a region");
});

test("the patch covers the source box, padded as far as the backend looked", () => {
  const { patches } = draw([region()]);
  // pad = 2 + min(6, round(0.08 * 80)) = 8 image pixels = 4 on screen
  assert.deepEqual(box(patches()[0]), { left: 196, top: 296, width: 48, height: 108 });
});

test("the patch never reaches past the bubble", () => {
  const tight = region({ bubble: { x1: 398, y1: 600, x2: 600, y2: 802 } });
  const { patches } = draw([tight]);
  assert.deepEqual(box(patches()[0]), { left: 199, top: 300, width: 45, height: 101 });
});

test("a dark bubble gets light text", () => {
  assert.equal(draw([region({ bubble_fill: "#191923" })]).texts()[0].dataset.actClean, "light");
});

test("black or white always reaches a 4.5:1 contrast on the fill", () => {
  const { env } = draw([region()]);
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((at) => {
      const c = parseInt(hex.slice(at, at + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let v = 0; v < 256; v += 1) {
    const fill = `#${v.toString(16).padStart(2, "0").repeat(3)}`;
    const ink = env.api.inkFor(fill) === "dark" ? 0 : 1;
    const [high, low] = [luminance(fill), ink].sort((a, b) => b - a);
    assert.ok((high + 0.05) / (low + 0.05) >= 4.5, fill);
  }
});

for (const [name, extra] of [
  ["without a fill colour", { bubble_fill: null }],
  ["without a bubble", { bubble: null, bubble_fill: null }],
  ["when the English does not fit inside the bubble", {
    bubble: { x1: 398, y1: 598, x2: 482, y2: 802 },
    translated_text: "A very long sentence that cannot possibly fit in so little room ".repeat(3),
  }],
]) {
  test(`nothing is painted ${name}`, () => {
    const { patches, texts } = draw([region(extra)]);
    assert.equal(patches().length, 0);
    assert.equal(texts()[0].dataset.actClean, undefined);
  });
}

test("a region meeting untranslated text keeps the usual look", () => {
  const stray = region({
    translation_status: "fallback",
    bbox: { x1: 380, y1: 640, x2: 520, y2: 760 },
    bubble: null,
    bubble_fill: null,
  });
  assert.equal(draw([region(), stray]).patches().length, 0);
});

test("two boxes that land on each other are not drawn as bare text", () => {
  const neighbour = region({ bbox: { x1: 410, y1: 620, x2: 470, y2: 780 }, bubble: null, bubble_fill: null });
  assert.equal(draw([region(), neighbour]).patches().length, 0);
});

test("a neighbour far away does not matter", () => {
  const far = region({
    bbox: { x1: 800, y1: 1600, x2: 880, y2: 1800 },
    bubble: { x1: 700, y1: 1500, x2: 990, y2: 1900 },
  });
  assert.equal(draw([region(), far]).patches().length, 2);
});

test("patches go with their overlay", () => {
  const { env, image } = draw([region()]);
  env.renderer.remove(image);
  assert.equal(env.document.querySelectorAll('[data-act-bubble-patch="true"]').length, 0);
});

test("the switch redraws from the stored result, both ways", () => {
  const { env, patches, texts } = draw([region()]);
  env.renderer.setCleanBubbles(false);
  assert.equal(patches().length, 0);
  assert.equal(texts()[0].dataset.actClean, undefined);
  assert.equal(texts()[0].style.textShadow, undefined);
  env.renderer.setCleanBubbles(true);
  assert.equal(patches().length, 1);
});

test("without text fitting nothing is painted", () => {
  assert.equal(draw([region()], { smart: false }).patches().length, 0);
});

// --- words stay whole -----------------------------------------------------------------------

const measure = (text, fontPx) => text.length * fontPx * 0.5;
const bounds = { left: 0, top: 0, width: 600, height: 900 };
const column = { left: 300, top: 400, width: 20, height: 150 };

test("a bubble too narrow for whole words gives way to a box that keeps them whole", () => {
  const narrow = { left: 296, top: 390, width: 28, height: 180 };
  const [result] = layoutRegions({
    regions: [{ text: "Chicken ramen, please.", rect: column, available: narrow }],
    bounds,
    measure,
  });
  assert.equal(result.broken, false);
  assert.equal(result.inBubble, false);
  assert.equal(result.lines.join(" "), "Chicken ramen, please.");
});

test("a word nothing can hold whole stays in the bubble", () => {
  const narrow = { left: 290, top: 50, width: 40, height: 800 };
  const [result] = layoutRegions({
    regions: [{ text: "a".repeat(200), rect: column, available: narrow }],
    bounds,
    measure,
  });
  assert.equal(result.inBubble, true);
  assert.equal(result.broken, true);
});

// --- what the extension accepts from the backend --------------------------------------------

async function validated(regionExtra) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => payload(region({ source_language: "ja", ...regionExtra })),
  });
  try {
    const { payload: result } = await submitImageFromWorker({
      imageBlob: new Blob(["x"], { type: "image/png" }),
      sourceLanguage: "ja",
      backendUrl: "http://127.0.0.1:8000",
    });
    return result.regions[0].bubble_fill;
  } finally {
    globalThis.fetch = original;
  }
}

test("only a plain hex colour with a usable bubble is passed on", async () => {
  assert.equal(await validated({}), "#ffffff");
  for (const bad of ["white", "#fff", "#ffffff;display:none", "url(x)", 5, null, undefined]) {
    assert.equal(await validated({ bubble_fill: bad }), null);
  }
  assert.equal(await validated({ bubble: null }), null);
});
