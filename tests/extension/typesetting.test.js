"use strict";

/*
 * Phase 4.1 — smart typesetting engine. Deterministic: text width is
 * `characters * fontPx * 0.5`, so every expectation can be worked out by hand.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/typesetting.js");
const { DEFAULTS, ELLIPSIS, createMeasurer, normalizeText, wrapText, layoutRegions, preferredFontSize } =
  globalThis.ACTTypesetting;

const measure = (text, fontPx) => text.length * fontPx * 0.5;
const BOUNDS = { left: 0, top: 0, width: 600, height: 900 };

function lay(regions, bounds = BOUNDS, options) {
  return layoutRegions({ regions, bounds, measure, options });
}

function one(text, rect, bounds = BOUNDS, options) {
  return lay([{ text, rect }], bounds, options)[0];
}

const contains = (outer, inner) =>
  outer.left <= inner.left + 1e-6 &&
  outer.top <= inner.top + 1e-6 &&
  outer.left + outer.width >= inner.left + inner.width - 1e-6 &&
  outer.top + outer.height >= inner.top + inner.height - 1e-6;

const inside = (rect, bounds) =>
  rect.left >= bounds.left - 1e-6 &&
  rect.top >= bounds.top - 1e-6 &&
  rect.left + rect.width <= bounds.left + bounds.width + 1e-6 &&
  rect.top + rect.height <= bounds.top + bounds.height + 1e-6;

function overlapArea(a, b) {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function fitsItsBox(result) {
  const inner = result.rect.width - 2 * DEFAULTS.paddingX;
  const widest = Math.max(...result.lines.map((line) => measure(line, result.fontSize)));
  const height = result.lines.length * result.fontSize * DEFAULTS.lineHeight + 2 * DEFAULTS.paddingY;
  return widest <= inner + 1e-6 && height <= result.rect.height + 1e-6;
}

// --- text helpers ------------------------------------------------------------------

test("normalizeText collapses whitespace and rejects non-strings", () => {
  assert.equal(normalizeText("  Hello \n\t  world  "), "Hello world");
  for (const bad of [null, undefined, 5, {}, []]) assert.equal(normalizeText(bad), "");
});

test("wrapText breaks greedily on word boundaries", () => {
  // 10px font, 0.5 em per char => 5px per char; width 60 => 12 chars per line
  assert.deepEqual(wrapText("I just boiled the water", 60, 10, measure), ["I just", "boiled the", "water"]);
  assert.deepEqual(wrapText("Hello", 60, 10, measure), ["Hello"]);
  assert.deepEqual(wrapText("", 60, 10, measure), []);
  assert.deepEqual(wrapText("   ", 60, 10, measure), []);
});

test("wrapText hard-breaks a word wider than the box and never loops forever", () => {
  const lines = wrapText("Supercalifragilistic", 30, 10, measure); // 6 chars per line
  assert.deepEqual(lines, ["Superc", "alifra", "gilist", "ic"]);
  // a box narrower than one character still terminates, one character per line
  const tiny = wrapText("abc", 1, 10, measure);
  assert.deepEqual(tiny, ["a", "b", "c"]);
  assert.equal(wrapText("a b c", 1, 10, measure).join(""), "abc");
});

test("wrapText keeps every character of the text", () => {
  const text = "It's gonna be so big... Really? Yes!";
  assert.equal(wrapText(text, 70, 12, measure).join(" "), text);
});

test("the preferred font follows the smaller side of the source box, within the limits", () => {
  assert.equal(preferredFontSize({ width: 17, height: 90 }, DEFAULTS), 13);
  assert.equal(preferredFontSize({ width: 8, height: 90 }, DEFAULTS), DEFAULTS.minFontPx);
  assert.equal(preferredFontSize({ width: 40, height: 400 }, DEFAULTS), 30 > DEFAULTS.maxFontPx ? DEFAULTS.maxFontPx : 30);
  assert.equal(preferredFontSize({ width: 400, height: 500 }, DEFAULTS), DEFAULTS.maxFontPx);
  assert.equal(preferredFontSize({ width: 24, height: 24 }, DEFAULTS), 18);
});

// --- one region ----------------------------------------------------------------------

test("short text in a roomy box needs no growth", () => {
  const rect = { left: 100, top: 100, width: 200, height: 60 };
  const result = one("Hello", rect);
  assert.deepEqual(result.rect, rect);
  assert.equal(result.grown, false);
  assert.equal(result.truncated, false);
  assert.equal(result.overlaps, false);
  assert.deepEqual(result.lines, ["Hello"]);
  assert.ok(fitsItsBox(result));
});

test("a tall narrow column grows sideways so English fits at a readable size", () => {
  const rect = { left: 300, top: 200, width: 17, height: 90 };
  const result = one("Here's the bowl!", rect);

  assert.ok(result.rect.width > rect.width * 2, "the box must widen");
  assert.ok(contains(result.rect, rect), "and still cover the source text");
  assert.ok(inside(result.rect, BOUNDS));
  assert.ok(result.fontSize >= DEFAULTS.minFontPx);
  assert.ok(result.grown);
  assert.equal(result.truncated, false);
  assert.equal(result.lines.join(" "), "Here's the bowl!");
  assert.ok(fitsItsBox(result));
});

test("a narrow column keeps its words whole instead of splitting them letter by letter", () => {
  const result = one("Here's the bowl!", { left: 300, top: 200, width: 17, height: 90 });
  for (const word of ["Here's", "the", "bowl!"]) {
    assert.ok(result.lines.some((line) => line.split(" ").includes(word)), `"${word}" must stay on one line`);
  }
  assert.ok(result.lines.length <= 3, `${result.lines.length} lines is too ragged`);
});

test("a word is split only when no layout can keep it whole", () => {
  // 30 chars at the 11px floor is 165px wide; the box may grow to at most 8 x 20 = 160px
  const word = "x".repeat(30);
  const result = one(word, { left: 280, top: 400, width: 20, height: 40 }, BOUNDS);
  assert.ok(result.lines.length > 1, "an impossible word is still split rather than spilled");
  assert.ok(fitsItsBox(result) || result.truncated);
});

test("a box never shrinks below the original and always contains it", () => {
  for (const rect of [
    { left: 10, top: 10, width: 400, height: 300 },
    { left: 250, top: 400, width: 40, height: 40 },
    { left: 500, top: 800, width: 80, height: 60 },
    { left: 0, top: 0, width: 17, height: 90 },
    { left: 583, top: 810, width: 17, height: 90 },
  ]) {
    const result = one("The quick brown fox jumps over the lazy dog", rect);
    assert.ok(contains(result.rect, rect), JSON.stringify(rect));
    assert.ok(inside(result.rect, BOUNDS), JSON.stringify(rect));
    assert.ok(fitsItsBox(result) || result.truncated, JSON.stringify(rect));
  }
});

test("a box at the image edge is shifted back inside instead of cut off", () => {
  const rect = { left: 0, top: 0, width: 17, height: 90 };
  const result = one("Good morning, everyone", rect);
  assert.ok(inside(result.rect, BOUNDS));
  assert.ok(contains(result.rect, rect));
  assert.equal(result.rect.left, 0);

  const far = { left: 583, top: 810, width: 17, height: 90 };
  const farResult = one("Good morning, everyone", far);
  assert.ok(inside(farResult.rect, BOUNDS));
  assert.ok(contains(farResult.rect, far));
});

test("a normal sentence stays within the normal growth caps", () => {
  const rect = { left: 280, top: 400, width: 40, height: 40 };
  const result = one("This is a perfectly ordinary sentence for a speech bubble", rect);
  assert.equal(result.relaxed, false);
  assert.ok(result.rect.width <= BOUNDS.width * DEFAULTS.maxWidthFraction + 1e-6);
  assert.ok(result.rect.height <= BOUNDS.height * DEFAULTS.maxHeightFraction + 1e-6);
  assert.ok(result.rect.width <= rect.width * DEFAULTS.maxWidthStretch + 1e-6);
  assert.ok(result.rect.height <= rect.height * DEFAULTS.maxHeightStretch + 1e-6);
});

test("text that does not fit the caps gets relaxed ones before anything is dropped", () => {
  const rect = { left: 280, top: 400, width: 40, height: 40 };
  const text = "word ".repeat(120).trim();
  const result = one(text, rect);
  assert.equal(result.relaxed, true);
  assert.equal(result.truncated, false);
  assert.ok(fitsItsBox(result));
  assert.equal(result.lines.join(" "), text, "no word may be lost");
  assert.ok(result.rect.width * result.rect.height <= BOUNDS.width * BOUNDS.height * DEFAULTS.relaxedAreaFraction + 1e-6);
  assert.ok(inside(result.rect, BOUNDS));
  assert.ok(contains(result.rect, rect));
});

test("even relaxed growth never covers more than its share of the image", () => {
  const rect = { left: 280, top: 400, width: 40, height: 40 };
  for (const repeat of [60, 120, 200, 400]) {
    const result = one("word ".repeat(repeat).trim(), rect);
    const share = (result.rect.width * result.rect.height) / (BOUNDS.width * BOUNDS.height);
    if (result.relaxed) {
      assert.ok(share <= DEFAULTS.relaxedAreaFraction + 1e-6, `${repeat} words covered ${share.toFixed(2)}`);
    }
  }
});

test("text too long even for relaxed growth is truncated with an ellipsis, inside a capped box", () => {
  const rect = { left: 280, top: 400, width: 40, height: 40 };
  const result = one("word ".repeat(3000).trim(), rect);
  assert.equal(result.truncated, true);
  assert.equal(result.relaxed, false);
  assert.equal(result.fontSize, DEFAULTS.minFontPx);
  assert.ok(result.lines.at(-1).endsWith(ELLIPSIS));
  assert.ok(fitsItsBox(result));
  assert.ok(inside(result.rect, BOUNDS));
  assert.ok(contains(result.rect, rect));
  assert.ok(result.rect.width <= BOUNDS.width * DEFAULTS.maxWidthFraction + 1e-6);
});

test("a region shorter than one line still gets a box that holds a line", () => {
  const rect = { left: 100, top: 100, width: 60, height: 6 };
  const result = one("Hi", rect);
  assert.ok(fitsItsBox(result), "the text must fit the box it was given");
  assert.ok(contains(result.rect, rect));
  assert.ok(inside(result.rect, BOUNDS));
});

test("a long single word gets a wider box rather than being broken", () => {
  const rect = { left: 250, top: 300, width: 40, height: 60 };
  const result = one("Supercalifragilisticexpialidocious", rect);
  assert.deepEqual(result.lines, ["Supercalifragilisticexpialidocious"]);
  assert.ok(result.rect.width > rect.width);
  assert.ok(fitsItsBox(result));
  assert.ok(contains(result.rect, rect));
  assert.ok(inside(result.rect, BOUNDS));
});

test("a smaller font is chosen over an enormous box", () => {
  const rect = { left: 250, top: 400, width: 40, height: 60 };
  const text = "This is a fairly long sentence that needs quite a lot of room to read";
  const result = one(text, rect);
  assert.ok(result.fontSize < DEFAULTS.maxFontPx);
  const growth = (result.rect.width * result.rect.height) / (rect.width * rect.height);
  assert.ok(growth < 40, `growth ${growth.toFixed(1)}x is too large`);
});

test("layout is deterministic", () => {
  const regions = [
    { text: "Hello there, friend", rect: { left: 100, top: 100, width: 17, height: 90 } },
    { text: "Goodbye", rect: { left: 300, top: 120, width: 30, height: 70 } },
  ];
  assert.deepEqual(lay(regions), lay(regions));
});

// --- several regions -------------------------------------------------------------------

test("neighbouring columns do not cover each other when there is room", () => {
  const regions = [
    { text: "I never expected this to happen", rect: { left: 300, top: 100, width: 17, height: 100 } },
    { text: "It will become that big", rect: { left: 270, top: 100, width: 17, height: 100 } },
  ];
  const [a, b] = lay(regions);
  assert.equal(a.overlaps, false);
  assert.equal(b.overlaps, false);
  assert.ok(overlapArea(a.rect, b.rect) <= 0.04 * Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height));
  for (const [result, region] of [[a, regions[0]], [b, regions[1]]]) {
    assert.ok(contains(result.rect, region.rect));
    assert.ok(fitsItsBox(result));
  }
});

test("a box grows to the side away from a neighbour instead of covering it", () => {
  const first = { left: 300, top: 100, width: 17, height: 100 };
  const neighbour = { left: 270, top: 100, width: 17, height: 100 }; // later, to the left
  const [a] = lay([
    { text: "I never expected this to happen", rect: first },
    { text: "It", rect: neighbour },
  ]);
  assert.ok(contains(a.rect, first));
  assert.ok(overlapArea(a.rect, neighbour) <= 0.04 * a.rect.width * a.rect.height, "must not cover the neighbour");
  assert.equal(a.overlaps, false);
  assert.ok(a.rect.left >= neighbour.left + neighbour.width - 1e-6, "so it grew rightwards");
});

test("a box centres on its source when nothing is in the way", () => {
  const rect = { left: 300, top: 400, width: 17, height: 90 };
  const result = one("Here's the bowl!", rect);
  const growthLeft = rect.left - result.rect.left;
  const growthRight = result.rect.left + result.rect.width - (rect.left + rect.width);
  assert.ok(Math.abs(growthLeft - growthRight) < 1e-6);
});

test("a region cannot grow over the original box of one that comes later", () => {
  const first = { left: 100, top: 100, width: 17, height: 90 };
  const second = { left: 140, top: 100, width: 60, height: 90 }; // later in reading order
  const [a] = lay([
    { text: "A rather long first sentence here", rect: first },
    { text: "Second", rect: second },
  ]);
  assert.ok(overlapArea(a.rect, second) <= 0.04 * a.rect.width * a.rect.height, "must leave the later source text alone");
});

test("a later region avoids the final box of an earlier one", () => {
  const regions = [
    { text: "A very long sentence that takes a lot of space to say", rect: { left: 250, top: 300, width: 17, height: 100 } },
    { text: "Another quite long sentence which also needs space", rect: { left: 280, top: 300, width: 17, height: 100 } },
  ];
  const [a, b] = lay(regions);
  assert.ok(overlapArea(a.rect, b.rect) <= 0.04 * Math.min(a.rect.width * a.rect.height, b.rect.width * b.rect.height) || b.overlaps);
});

test("overlap is accepted, and flagged, only when nothing else fits", () => {
  const bounds = { left: 0, top: 0, width: 200, height: 120 };
  const regions = [
    { text: "This sentence is long enough that it needs plenty of room to be set", rect: { left: 80, top: 40, width: 20, height: 40 } },
    { text: "Another equally long sentence packed right beside the first one here", rect: { left: 102, top: 40, width: 20, height: 40 } },
  ];
  const results = lay(regions, bounds);
  for (const [result, region] of results.map((r, i) => [r, regions[i]])) {
    assert.ok(contains(result.rect, region.rect));
    assert.ok(inside(result.rect, bounds));
    assert.ok(fitsItsBox(result) || result.truncated);
  }
});

test("original boxes that already overlap are not blamed on the growth", () => {
  const regions = [
    { text: "Hello", rect: { left: 100, top: 100, width: 200, height: 60 } },
    { text: "World", rect: { left: 150, top: 120, width: 200, height: 60 } },
  ];
  const [a, b] = lay(regions);
  assert.equal(a.grown, false);
  assert.equal(b.grown, false);
  assert.equal(a.overlaps, false);
});

test("empty text and unusable rects produce no layout, and the rest are unaffected", () => {
  const results = lay([
    { text: "", rect: { left: 10, top: 10, width: 50, height: 30 } },
    { text: "   ", rect: { left: 10, top: 10, width: 50, height: 30 } },
    { text: "ok", rect: null },
    { text: "ok", rect: { left: 1000, top: 1000, width: 10, height: 10 } },
    { text: "fine", rect: { left: 100, top: 100, width: 120, height: 40 } },
  ]);
  assert.deepEqual(results.slice(0, 4), [null, null, null, null]);
  assert.ok(results[4]);
});

test("a rect partly outside the image is clamped to it", () => {
  const result = one("Hi", { left: 580, top: 880, width: 100, height: 100 });
  assert.ok(inside(result.original, BOUNDS));
  assert.ok(inside(result.rect, BOUNDS));
});

test("bad input never throws", () => {
  assert.deepEqual(layoutRegions({}), []);
  assert.deepEqual(layoutRegions({ regions: [{ text: "a", rect: { left: 0, top: 0, width: 5, height: 5 } }], bounds: null, measure }), [null]);
  assert.deepEqual(layoutRegions({ regions: [{ text: "a", rect: { left: 0, top: 0, width: 5, height: 5 } }], bounds: BOUNDS }), [null]);
  assert.deepEqual(layoutRegions({ regions: "x", bounds: BOUNDS, measure }), []);
  assert.deepEqual(layoutRegions({ regions: [{ text: "a", rect: { left: 0, top: 0, width: 5, height: 5 } }], bounds: { left: 0, top: 0, width: 0, height: 0 }, measure }), [null]);
});

test("options override the defaults", () => {
  const rect = { left: 100, top: 100, width: 200, height: 60 };
  assert.ok(one("Hello", rect, BOUNDS, { minFontPx: 14, maxFontPx: 14 }).fontSize === 14);
});

test("the injected measurer is called with the text and the font size", () => {
  const seen = [];
  layoutRegions({
    regions: [{ text: "Hello world", rect: { left: 10, top: 10, width: 100, height: 40 } }],
    bounds: BOUNDS,
    measure: (text, fontPx) => {
      seen.push([text, fontPx]);
      return measure(text, fontPx);
    },
  });
  assert.ok(seen.length > 0);
  assert.ok(seen.every(([text, fontPx]) => typeof text === "string" && Number.isFinite(fontPx)));
});

// --- invariants over many random layouts ----------------------------------------------------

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

const WORDS = ["I", "the", "bowl", "water", "Hello", "everyone", "tomorrow", "boiled", "Supercalifragilistic", "it's", "gonna", "be", "so", "big...", "really?"];

test("500 random pages keep every invariant", () => {
  const random = mulberry32(20261202);
  for (let page = 0; page < 500; page += 1) {
    const bounds = {
      left: Math.floor(random() * 20),
      top: Math.floor(random() * 20),
      width: 150 + Math.floor(random() * 700),
      height: 200 + Math.floor(random() * 900),
    };
    const count = 1 + Math.floor(random() * 8);
    const regions = [];
    for (let i = 0; i < count; i += 1) {
      const width = 8 + Math.floor(random() * 160);
      const height = 8 + Math.floor(random() * 220);
      const words = Array.from({ length: 1 + Math.floor(random() * 14) }, () => WORDS[Math.floor(random() * WORDS.length)]);
      regions.push({
        text: words.join(" "),
        rect: {
          left: bounds.left + Math.floor(random() * Math.max(1, bounds.width - width)),
          top: bounds.top + Math.floor(random() * Math.max(1, bounds.height - height)),
          width,
          height,
        },
      });
    }

    const results = layoutRegions({ regions, bounds, measure });
    assert.equal(results.length, regions.length);
    results.forEach((result, index) => {
      assert.ok(result, `page ${page} region ${index}`);
      const label = `page ${page} region ${index}`;
      assert.ok(Object.values(result.rect).every(Number.isFinite), `${label}: finite rect`);
      assert.ok(inside(result.rect, bounds), `${label}: inside the image`);
      assert.ok(contains(result.rect, result.original), `${label}: covers the source`);
      assert.ok(result.fontSize >= DEFAULTS.minFontPx && result.fontSize <= DEFAULTS.maxFontPx, `${label}: font`);
      assert.ok(result.lines.length >= 1, `${label}: has lines`);
      assert.ok(fitsItsBox(result), `${label}: text fits the box it was given`);
      const widthCap = result.relaxed
        ? Math.max(result.original.width, bounds.width * DEFAULTS.relaxedWidthFraction)
        : Math.max(result.original.width, Math.min(bounds.width, bounds.width * DEFAULTS.maxWidthFraction, result.original.width * DEFAULTS.maxWidthStretch));
      assert.ok(result.rect.width <= widthCap + 1e-6, `${label}: width cap`);
      if (result.relaxed) {
        assert.ok(result.rect.width * result.rect.height <= bounds.width * bounds.height * DEFAULTS.relaxedAreaFraction + 1e-6, `${label}: relaxed area cap`);
      }
      if (!result.truncated) {
        const original = regions[index].text.replace(/\s+/g, " ").trim();
        assert.equal(result.lines.join(" ").replace(/\s+/g, ""), original.replace(/\s+/g, ""), `${label}: no text lost`);
      }
    });
  }
});

// --- the measurer ------------------------------------------------------------------------------

test("without a canvas the measurer uses an average glyph width", () => {
  const measurer = createMeasurer({ createElement: () => null });
  assert.equal(measurer("abcd", 10), 4 * 10 * 0.56);
  assert.equal(measurer("", 10), 0);
  const noDoc = createMeasurer(undefined);
  assert.equal(noDoc("ab", 10), 2 * 10 * 0.56);
});

test("with a canvas the measurer uses measureText with the overlay's font", () => {
  const fonts = [];
  const context = {
    set font(value) {
      fonts.push(value);
    },
    measureText: (text) => ({ width: text.length * 7 }),
  };
  const measurer = createMeasurer({ createElement: () => ({ getContext: () => context }) });
  assert.equal(measurer("abc", 12), 21);
  assert.equal(fonts[0], "600 12px system-ui, sans-serif");
});

test("the measurer caches results and survives a broken canvas", () => {
  let calls = 0;
  const context = {
    font: "",
    measureText: (text) => {
      calls += 1;
      return { width: text.length };
    },
  };
  const measurer = createMeasurer({ createElement: () => ({ getContext: () => context }) });
  measurer("abc", 10);
  measurer("abc", 10);
  assert.equal(calls, 1);
  measurer("abc", 11);
  assert.equal(calls, 2);

  const broken = createMeasurer({ createElement: () => ({ getContext: () => ({ font: "", measureText: () => ({ width: NaN }) }) }) });
  assert.equal(broken("abcd", 10), 4 * 10 * 0.56);
  const throwing = createMeasurer({ createElement: () => { throw new Error("no canvas"); } });
  assert.equal(throwing("ab", 10), 2 * 10 * 0.56);
});
