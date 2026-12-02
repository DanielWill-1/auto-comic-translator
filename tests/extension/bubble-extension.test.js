"use strict";

/*
 * Phase 4.2 on the extension side: the typesetter using the speech bubble / text area
 * the backend found, the renderer mapping it, and the response validator sanitising it.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/typesetting.js");
require("../../extension/lib/translation-api.js");
const { createOverlayEnvironment } = require("./harness.js");

const { DEFAULTS, layoutRegions } = globalThis.ACTTypesetting;
const { submitImageFromWorker } = globalThis.ACTTranslationApi;

const measure = (text, fontPx) => text.length * fontPx * 0.5;
const BOUNDS = { left: 0, top: 0, width: 600, height: 900 };

const lay = (regions, bounds = BOUNDS) => layoutRegions({ regions, bounds, measure });
const one = (text, rect, available, bounds) => lay([{ text, rect, available }], bounds)[0];

const contains = (outer, inner, tolerance = 1e-6) =>
  outer.left <= inner.left + tolerance &&
  outer.top <= inner.top + tolerance &&
  outer.left + outer.width >= inner.left + inner.width - tolerance &&
  outer.top + outer.height >= inner.top + inner.height - tolerance;

function fitsItsBox(result) {
  const inner = result.rect.width - 2 * DEFAULTS.paddingX;
  const widest = Math.max(...result.lines.map((line) => measure(line, result.fontSize)));
  const height = result.lines.length * result.fontSize * DEFAULTS.lineHeight + 2 * DEFAULTS.paddingY;
  return widest <= inner + 1e-6 && height <= result.rect.height + 1e-6;
}

const COLUMN = { left: 300, top: 400, width: 17, height: 90 };
// a bubble around the column, 120 wide and 200 tall
const BUBBLE = { left: 250, top: 350, width: 120, height: 200 };

// --- the typesetter -------------------------------------------------------------------------

test("a region with a bubble is laid out inside it", () => {
  const result = one("Here's the bowl and a little more", COLUMN, BUBBLE);
  assert.equal(result.inBubble, true);
  assert.ok(contains(BUBBLE, result.rect), "the box must stay inside the bubble");
  assert.ok(contains(result.rect, COLUMN), "and still cover the source text");
  assert.ok(fitsItsBox(result));
  assert.equal(result.truncated, false);
  assert.equal(result.lines.join(" "), "Here's the bowl and a little more");
});

test("the generic growth caps do not apply inside a bubble", () => {
  // generic caps would stop this box at 17 x 8 = 136 px wide; the bubble is 400 wide
  const wide = { left: 100, top: 400, width: 400, height: 120 };
  const result = one("A sentence long enough to want more room than the caps give", COLUMN, wide);
  assert.equal(result.inBubble, true);
  assert.ok(contains(wide, result.rect));
});

test("without a bubble nothing changes: it is the 4.1 layout", () => {
  const withNull = one("Here's the bowl!", COLUMN, null);
  const without = lay([{ text: "Here's the bowl!", rect: COLUMN }])[0];
  assert.deepEqual(withNull, without);
  assert.equal(without.inBubble, false);
});

test("a bubble that does not contain the text is ignored, not trusted", () => {
  const elsewhere = { left: 10, top: 10, width: 100, height: 100 };
  const result = one("Here's the bowl!", COLUMN, elsewhere);
  assert.equal(result.inBubble, false);
  assert.ok(contains(result.rect, COLUMN));
});

test("a bubble that only just misses the text box is ignored", () => {
  const almost = { left: 300, top: 400, width: 14, height: 90 };
  assert.equal(one("Hello", COLUMN, almost).inBubble, false);
});

test("a bubble is clipped to the visible image before it is used", () => {
  const sticking = { left: 250, top: 350, width: 600, height: 200 }; // runs off the right edge
  const result = one("Here's the bowl and a little more", COLUMN, sticking);
  assert.equal(result.inBubble, true);
  assert.ok(result.rect.left + result.rect.width <= BOUNDS.width + 1e-6);
});

test("text too long for the bubble falls back to the generic layout rather than failing", () => {
  const tiny = { left: 295, top: 395, width: 30, height: 100 };
  const result = one("A very long sentence that cannot possibly fit in such a small place at all", COLUMN, tiny);
  assert.equal(result.inBubble, false);
  assert.ok(fitsItsBox(result) || result.truncated);
  assert.ok(contains(result.rect, COLUMN));
  assert.ok(result.rect.left >= 0 && result.rect.left + result.rect.width <= BOUNDS.width + 1e-6);
});

test("two regions in one bubble do not cover each other", () => {
  const bubble = { left: 200, top: 300, width: 260, height: 260 };
  const first = { left: 340, top: 340, width: 17, height: 120 };
  const second = { left: 300, top: 340, width: 17, height: 120 };
  const [a, b] = lay([
    { text: "I never expected this to happen", rect: first, available: bubble },
    { text: "It will become that big", rect: second, available: bubble },
  ]);
  const w = Math.min(a.rect.left + a.rect.width, b.rect.left + b.rect.width) - Math.max(a.rect.left, b.rect.left);
  const h = Math.min(a.rect.top + a.rect.height, b.rect.top + b.rect.height) - Math.max(a.rect.top, b.rect.top);
  const overlap = w > 0 && h > 0 ? w * h : 0;
  assert.ok(overlap <= 0.05 * Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height));
  assert.ok(a.inBubble && b.inBubble);
});

test("a bubble does not let one region cover the original text of another", () => {
  const bubble = { left: 200, top: 300, width: 300, height: 260 };
  const first = { left: 340, top: 340, width: 17, height: 120 };
  const later = { left: 300, top: 340, width: 30, height: 120 };
  const [a] = lay([
    { text: "A long first sentence that wants lots of room", rect: first, available: bubble },
    { text: "Later", rect: later, available: bubble },
  ]);
  const w = Math.min(a.rect.left + a.rect.width, later.left + later.width) - Math.max(a.rect.left, later.left);
  const h = Math.min(a.rect.top + a.rect.height, later.top + later.height) - Math.max(a.rect.top, later.top);
  const overlap = w > 0 && h > 0 ? w * h : 0;
  assert.ok(overlap <= 0.04 * a.rect.width * a.rect.height);
});

test("every flag is present on every result", () => {
  for (const result of [
    one("Hi", COLUMN, BUBBLE),
    one("Hi", COLUMN, null),
    one("word ".repeat(3000), COLUMN, null),
  ]) {
    for (const key of ["rect", "fontSize", "lines", "grown", "overlaps", "truncated", "relaxed", "inBubble", "original"]) {
      assert.ok(key in result, key);
    }
  }
});

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("300 random pages with bubbles keep every invariant", () => {
  const random = mulberry32(4242);
  const words = ["I", "the", "bowl", "water", "Hello", "everyone", "tomorrow", "boiled", "it's", "gonna", "be", "so", "big...", "really?"];
  for (let page = 0; page < 300; page += 1) {
    const bounds = { left: 0, top: 0, width: 200 + Math.floor(random() * 600), height: 300 + Math.floor(random() * 700) };
    const regions = [];
    for (let i = 0; i < 1 + Math.floor(random() * 6); i += 1) {
      const width = 8 + Math.floor(random() * 80);
      const height = 20 + Math.floor(random() * 160);
      const left = Math.floor(random() * (bounds.width - width));
      const top = Math.floor(random() * (bounds.height - height));
      const rect = { left, top, width, height };
      const available = random() < 0.7
        ? {
            left: Math.max(0, left - Math.floor(random() * 80)),
            top: Math.max(0, top - Math.floor(random() * 80)),
            width: 0,
            height: 0,
          }
        : null;
      if (available) {
        available.width = Math.min(bounds.width - available.left, left - available.left + width + Math.floor(random() * 80));
        available.height = Math.min(bounds.height - available.top, top - available.top + height + Math.floor(random() * 80));
      }
      regions.push({
        text: Array.from({ length: 1 + Math.floor(random() * 12) }, () => words[Math.floor(random() * words.length)]).join(" "),
        rect,
        available,
      });
    }
    const results = layoutRegions({ regions, bounds, measure });
    results.forEach((result, index) => {
      const label = `page ${page} region ${index}`;
      assert.ok(result, label);
      assert.ok(contains(result.rect, result.original), `${label}: covers the source`);
      assert.ok(contains(bounds, result.rect), `${label}: inside the image`);
      assert.ok(fitsItsBox(result), `${label}: text fits`);
      if (result.inBubble) {
        assert.ok(regions[index].available, `${label}: only regions with a bubble can be in one`);
        assert.ok(contains(regions[index].available, result.rect, 1.0001), `${label}: stays inside its bubble`);
      }
    });
  }
});

// --- the renderer -----------------------------------------------------------------------------

function region(bbox, text, bubble) {
  return {
    original_text: "原文",
    translated_text: text,
    translation_status: "ok",
    source_language: "ja",
    bbox,
    ...(bubble === undefined ? {} : { bubble }),
  };
}

function payload(regions) {
  return { api_version: "1", source_language: "ja", target_language: "en", image: { width: 1000, height: 2000 }, regions };
}

const px = (value) => parseFloat(value);
const boxOf = (element) => ({
  left: px(element.style.left),
  top: px(element.style.top),
  width: px(element.style.width),
  height: px(element.style.minHeight),
});

// natural 1000x2000 drawn at 500x1000 (scale 0.5)
const NATURAL_COLUMN = { x1: 600, y1: 800, x2: 634, y2: 980 };
const NATURAL_BUBBLE = { x1: 500, y1: 700, x2: 740, y2: 1100 };

test("a region's bubble is mapped onto the drawn image and used by the typesetter", () => {
  const env = createOverlayEnvironment({ typesetting: true });
  const image = env.addImage();
  env.renderer.render(image, payload([region(NATURAL_COLUMN, "Here's the bowl and a little more", NATURAL_BUBBLE)]));
  const [element] = env.regions();
  const box = boxOf(element);
  assert.equal(element.dataset.actInBubble, "true");
  // the bubble on screen is 250..370 x 350..550
  assert.ok(box.left >= 250 - 1e-6 && box.left + box.width <= 370 + 1e-6);
  assert.ok(box.top >= 350 - 1e-6 && box.top + box.height <= 550 + 1e-6);
});

test("no bubble, a null bubble, and a bubble that misses the text all mean the 4.1 layout", () => {
  for (const bubble of [undefined, null, { x1: 0, y1: 0, x2: 50, y2: 50 }]) {
    const env = createOverlayEnvironment({ typesetting: true });
    const image = env.addImage();
    env.renderer.render(image, payload([region(NATURAL_COLUMN, "Here's the bowl!", bubble)]));
    const [element] = env.regions();
    assert.equal(element.dataset.actInBubble, undefined, JSON.stringify(bubble));
    assert.equal(element.dataset.actFit, "lines");
  }
});

test("with smart typesetting off the bubble is ignored", () => {
  const env = createOverlayEnvironment({ typesetting: true, smart: false });
  const image = env.addImage();
  env.renderer.render(image, payload([region(NATURAL_COLUMN, "Here's the bowl!", NATURAL_BUBBLE)]));
  const [element] = env.regions();
  assert.equal(element.dataset.actInBubble, undefined);
  assert.equal(px(element.style.width), 17);
});

// --- the response validator ---------------------------------------------------------------------

function fakeResponse(body) {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
}

async function validated(regionExtras, bbox = { x1: 100, y1: 100, x2: 200, y2: 160 }) {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    fakeResponse({
      api_version: "1",
      source_language: "ja",
      target_language: "en",
      image: { width: 800, height: 600 },
      regions: [
        {
          original_text: "原文",
          translated_text: "Text",
          translation_status: "ok",
          source_language: "ja",
          bbox,
          ...regionExtras,
        },
      ],
    });
  try {
    const { payload: result } = await submitImageFromWorker({
      imageBlob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      sourceLanguage: "ja",
      backendUrl: "http://127.0.0.1:8000",
    });
    return result.regions[0];
  } finally {
    globalThis.fetch = original;
  }
}

test("a valid bubble is kept", async () => {
  const result = await validated({ bubble: { x1: 50, y1: 50, x2: 300, y2: 250 } });
  assert.deepEqual(result.bubble, { x1: 50, y1: 50, x2: 300, y2: 250 });
});

test("a missing or null bubble becomes null", async () => {
  assert.equal((await validated({})).bubble, null);
  assert.equal((await validated({ bubble: null })).bubble, null);
});

test("a malformed bubble is dropped, and the response still succeeds", async () => {
  for (const bubble of [
    "big",
    42,
    [],
    {},
    { x1: "a", y1: 0, x2: 10, y2: 10 },
    { x1: NaN, y1: 0, x2: 10, y2: 10 },
    { x1: 50, y1: 50, x2: 40, y2: 250 },
    { x1: 50, y1: 50, x2: 300, y2: 50 },
    { x1: -5, y1: 50, x2: 300, y2: 250 },
    { x1: 50, y1: 50, x2: 900, y2: 250 },
    { x1: 50, y1: 50, x2: 300, y2: 700 },
  ]) {
    const result = await validated({ bubble });
    assert.equal(result.bubble, null, JSON.stringify(bubble));
    assert.equal(result.translated_text, "Text", "the rest of the region is untouched");
  }
});

test("a bubble that does not contain the text box is dropped", async () => {
  assert.equal((await validated({ bubble: { x1: 120, y1: 50, x2: 300, y2: 250 } })).bubble, null);
  assert.equal((await validated({ bubble: { x1: 50, y1: 50, x2: 150, y2: 250 } })).bubble, null);
});

test("only the four coordinates survive from a bubble", async () => {
  const result = await validated({ bubble: { x1: 50, y1: 50, x2: 300, y2: 250, evil: "<script>", kind: "x" } });
  assert.deepEqual(Object.keys(result.bubble).sort(), ["x1", "x2", "y1", "y2"]);
});
