"use strict";

/*
 * Phase 4.3 on the extension side. The backend now returns regions in reading order
 * (panel by panel, vertical columns right to left); the feed must show them in exactly that
 * order and the extension must tolerate the new `panel` and `layout` fields.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/translation-api.js");
const { createFeedEnvironment, createOverlayEnvironment } = require("./harness.js");

const { submitImageFromWorker } = globalThis.ACTTranslationApi;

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

function payload(regions, extra = {}) {
  return {
    api_version: "1",
    source_language: "ja",
    target_language: "en",
    image: { width: 436, height: 654 },
    regions,
    ...extra,
  };
}

// Reading order for a manga page: the right-hand column first, although it is LOWER on the
// page than the left-hand one. A top-to-bottom sort would list "left" first.
const IN_READING_ORDER = [
  region(364, 300, 395, 440, "right column (first)", { panel: 0 }),
  region(40, 74, 71, 167, "left column (second)", { panel: 0 }),
  region(300, 500, 340, 600, "next panel (third)", { panel: 1 }),
];

test("the feed lists regions in the order the backend sent them, not by position", () => {
  const env = createFeedEnvironment();
  const image = env.addImage();
  env.feed.update(image, payload(IN_READING_ORDER));
  const texts = env.document
    .querySelectorAll(".act-feed-translated")
    .map((element) => element.textContent);
  assert.deepEqual(texts, ["right column (first)", "left column (second)", "next panel (third)"]);
});

test("reversing the response reverses the feed: the order is the backend's, nothing is re-sorted", () => {
  const env = createFeedEnvironment();
  const image = env.addImage();
  env.feed.update(image, payload([...IN_READING_ORDER].reverse()));
  const texts = env.document
    .querySelectorAll(".act-feed-translated")
    .map((element) => element.textContent);
  assert.deepEqual(texts, ["next panel (third)", "left column (second)", "right column (first)"]);
});

test("every region is still drawn on the image whatever order it arrives in", () => {
  for (const regions of [IN_READING_ORDER, [...IN_READING_ORDER].reverse()]) {
    const env = createOverlayEnvironment({ typesetting: true });
    const image = env.addImage({ naturalWidth: 436, naturalHeight: 654, renderedWidth: 436, renderedHeight: 654 });
    env.renderer.render(image, payload(regions));
    assert.equal(env.regions().length, 3);
  }
});

// --- the response validator tolerates the new fields -------------------------------------------------

function fakeResponse(body) {
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => body };
}

async function submit(body) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => fakeResponse(body);
  try {
    const { payload: result } = await submitImageFromWorker({
      imageBlob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      sourceLanguage: "ja",
      backendUrl: "http://127.0.0.1:8000",
    });
    return result;
  } finally {
    globalThis.fetch = original;
  }
}

const LAYOUT = {
  reading_direction: "rtl",
  panels: [
    { x1: 0, y1: 0, x2: 436, y2: 240 },
    { x1: 0, y1: 246, x2: 436, y2: 654 },
  ],
};

test("a response with panel and layout is accepted and passed through untouched", async () => {
  const result = await submit(payload(IN_READING_ORDER, { layout: LAYOUT }));
  assert.deepEqual(result.layout, LAYOUT);
  assert.deepEqual(result.regions.map((r) => r.panel), [0, 0, 1]);
  assert.deepEqual(result.regions.map((r) => r.translated_text), IN_READING_ORDER.map((r) => r.translated_text));
});

test("a response from a backend without them is still accepted", async () => {
  const result = await submit(payload([region(10, 10, 100, 60, "plain")]));
  assert.equal(result.regions.length, 1);
  assert.equal(result.layout, undefined);
});

test("a null layout and null panels are fine", async () => {
  const result = await submit(payload([region(10, 10, 100, 60, "x", { panel: null })], { layout: null }));
  assert.equal(result.layout, null);
  assert.equal(result.regions[0].panel, null);
});

test("the order of regions is never changed by validation", async () => {
  const result = await submit(payload([...IN_READING_ORDER].reverse(), { layout: LAYOUT }));
  assert.deepEqual(result.regions.map((r) => r.translated_text), [
    "next panel (third)",
    "left column (second)",
    "right column (first)",
  ]);
});
