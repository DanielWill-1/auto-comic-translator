"use strict";

/*
 * Phase 3.7 — accessibility: keyboard use of the feed panel, reduced motion, and
 * WCAG contrast of the text the extension draws, computed from content.css itself.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createFeedEnvironment } = require("./harness.js");

function region() {
  return {
    original_text: "こんにちは",
    translated_text: "Hello",
    translation_status: "ok",
    source_language: "ja",
    bbox: { x1: 1, y1: 1, x2: 20, y2: 20 },
  };
}

function payload() {
  return {
    api_version: "1",
    source_language: "ja",
    target_language: "en",
    image: { width: 436, height: 654 },
    regions: [region()],
  };
}

const click = { preventDefault() {}, stopPropagation() {} };

function feedWithOneEntry() {
  const env = createFeedEnvironment();
  const image = env.addImage();
  env.feed.update(image, payload());
  return { env, image };
}

// --- keyboard: feed panel ---------------------------------------------------------

test("opening the feed with its toggle moves focus into the panel", () => {
  const { env } = feedWithOneEntry();
  assert.equal(env.document.activeElement, null);

  env.toggleButton().dispatch("click", click);

  assert.equal(env.feed.isOpen(), true);
  assert.equal(env.document.activeElement, env.closeButton());
});

test("Escape closes the feed and returns focus to the toggle", () => {
  const { env } = feedWithOneEntry();
  env.toggleButton().dispatch("click", click);

  let prevented = false;
  env.shell().dispatch("keydown", {
    key: "Escape",
    preventDefault: () => (prevented = true),
    stopPropagation() {},
  });

  assert.equal(env.feed.isOpen(), false);
  assert.equal(env.document.activeElement, env.toggleButton());
  assert.equal(prevented, true);
});

test("other keys do not close the feed", () => {
  const { env } = feedWithOneEntry();
  env.toggleButton().dispatch("click", click);
  for (const key of ["Enter", "Tab", "a", " ", "ArrowDown"]) {
    env.shell().dispatch("keydown", { key, preventDefault() {}, stopPropagation() {} });
  }
  assert.equal(env.feed.isOpen(), true);
});

test("Escape on a closed feed does nothing", () => {
  const { env } = feedWithOneEntry();
  let prevented = false;
  env.shell().dispatch("keydown", {
    key: "Escape",
    preventDefault: () => (prevented = true),
    stopPropagation() {},
  });
  assert.equal(env.feed.isOpen(), false);
  assert.equal(prevented, false, "must not swallow Escape when the panel is closed");
  assert.equal(env.document.activeElement, null);
});

test("the close button returns focus to the toggle", () => {
  const { env } = feedWithOneEntry();
  env.toggleButton().dispatch("click", click);
  env.closeButton().dispatch("click", click);
  assert.equal(env.feed.isOpen(), false);
  assert.equal(env.document.activeElement, env.toggleButton());
});

test("toggling an open feed closes it and keeps focus on the toggle", () => {
  const { env } = feedWithOneEntry();
  env.toggleButton().dispatch("click", click);
  env.toggleButton().dispatch("click", click);
  assert.equal(env.feed.isOpen(), false);
  assert.equal(env.document.activeElement, env.toggleButton());
});

test("opening the feed from code does not steal focus", () => {
  const { env } = feedWithOneEntry();
  env.feed.setOpen(true);
  assert.equal(env.document.activeElement, null);
});

test("entries and controls are real buttons, reachable by keyboard", () => {
  const { env } = feedWithOneEntry();
  assert.equal(env.toggleButton().tagName, "BUTTON");
  assert.equal(env.closeButton().tagName, "BUTTON");
  for (const header of env.document.querySelectorAll(".act-feed-entry-header")) {
    assert.equal(header.tagName, "BUTTON");
  }
  assert.equal(env.toggleButton().getAttribute("aria-expanded"), "false");
  env.toggleButton().dispatch("click", click);
  assert.equal(env.toggleButton().getAttribute("aria-expanded"), "true");
});

// --- reduced motion ------------------------------------------------------------------

test("clicking an entry scrolls smoothly by default", () => {
  const { env } = feedWithOneEntry();
  env.document.querySelectorAll(".act-feed-entry-header")[0].dispatch("click", click);
  assert.equal(env.scrollCalls.at(-1).options.behavior, "smooth");
});

test("clicking an entry jumps instantly when the reader prefers reduced motion", () => {
  const { env } = feedWithOneEntry();
  env.document.defaultView = {
    matchMedia: (query) => ({ matches: /prefers-reduced-motion: reduce/.test(query) }),
  };
  env.document.querySelectorAll(".act-feed-entry-header")[0].dispatch("click", click);
  assert.equal(env.scrollCalls.at(-1).options.behavior, "auto");
});

test("a failing matchMedia falls back to smooth scrolling instead of throwing", () => {
  const { env } = feedWithOneEntry();
  env.document.defaultView = {
    matchMedia: () => {
      throw new Error("unsupported");
    },
  };
  env.document.querySelectorAll(".act-feed-entry-header")[0].dispatch("click", click);
  assert.equal(env.scrollCalls.at(-1).options.behavior, "smooth");
});

test("the content stylesheet has no animation or transition to suppress", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "..", "extension", "content.css"),
    "utf8",
  );
  assert.doesNotMatch(css, /\banimation\s*:/);
  assert.doesNotMatch(css, /\btransition\s*:/);
});

// --- contrast, computed from content.css ----------------------------------------------

const CSS = fs.readFileSync(
  path.join(__dirname, "..", "..", "extension", "content.css"),
  "utf8",
);

// The stylesheet is dark by default; the feed and its button override some rules when
// they carry data-act-theme="light".
const LIGHT_SCOPE = /\.(act-feed|act-feed-toggle)\[data-act-theme="light"\]/;

function rules(theme) {
  const map = new Map();
  const withoutComments = CSS.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selectors, body] of withoutComments.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const props = {};
    for (const [, name, value] of body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) {
      props[name] = value.replace(/!important/g, "").trim();
    }
    for (let selector of selectors.split(",").map((part) => part.trim())) {
      if (LIGHT_SCOPE.test(selector)) {
        if (theme !== "light") continue;
        // "light feed .x" overrides ".x"; the light feed itself overrides ".act-feed".
        // These rules come after the base ones in the file, so they win here too.
        selector = selector
          .replace(new RegExp(`^${LIGHT_SCOPE.source} `), "")
          .replace(LIGHT_SCOPE, ".$1");
      }
      map.set(selector, { ...(map.get(selector) || {}), ...props });
    }
  }
  return map;
}

const RULES = rules("dark");
const LIGHT_RULES = rules("light");

function parseColor(value) {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (rgba) {
    return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
  }
  throw new Error(`unsupported colour: ${value}`);
}

function blend(top, under) {
  const a = top.a;
  return {
    r: top.r * a + under.r * (1 - a),
    g: top.g * a + under.g * (1 - a),
    b: top.b * a + under.b * (1 - a),
    a: 1,
  };
}

function luminance({ r, g, b }) {
  const channel = (value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground, background) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const BLACK = { r: 0, g: 0, b: 0, a: 1 };

function colorOf(selector, theme = RULES) {
  const rule = theme.get(selector);
  assert.ok(rule?.color, `${selector} must declare a colour`);
  return parseColor(rule.color);
}

function backgroundOf(selector, theme = RULES) {
  const rule = theme.get(selector);
  const value = rule?.background ?? rule?.["background-color"];
  assert.ok(value, `${selector} must declare a background`);
  return parseColor(value);
}

// Text drawn on a translucent background is checked against the worst page
// behind it, white and black, because the page is not ours.
function assertReadable(textSelector, backgroundSelector = textSelector, minimum = 4.5) {
  const foreground = colorOf(textSelector);
  const background = backgroundOf(backgroundSelector);
  for (const page of [WHITE, BLACK]) {
    const ratio = contrast(foreground, blend(background, page));
    assert.ok(
      ratio >= minimum,
      `${textSelector} on ${backgroundSelector} over ${page === WHITE ? "white" : "black"}: ${ratio.toFixed(2)}:1 < ${minimum}:1`,
    );
  }
}

test("translated text on the image is readable on any page (4.5:1)", () => {
  assertReadable(".act-translation-region");
});

test("status badge text, message, and Retry are readable on any page", () => {
  assertReadable(".act-status-badge");
  assertReadable(".act-badge-retry", ".act-status-badge");
});

for (const [theme, ruleSet] of [["dark", RULES], ["light", LIGHT_RULES]]) {
  test(`every piece of ${theme} feed text is readable on the feed's backgrounds`, () => {
    const feedBackground = backgroundOf(".act-feed", ruleSet);
    const entryBackground = backgroundOf(".act-feed-entry", ruleSet);
    for (const selector of [
      ".act-feed",
      ".act-feed-empty",
      ".act-feed-entry-langs",
      ".act-feed-entry-status",
      ".act-feed-summary",
      ".act-feed-footer-text",
      ".act-feed-label",
      ".act-feed-original",
      ".act-feed-translated",
      ".act-feed-region[data-act-feed-region=\"fallback\"] .act-feed-translated",
    ]) {
      const foreground = colorOf(selector, ruleSet);
      for (const [name, background] of [["feed", feedBackground], ["entry", entryBackground]]) {
        const ratio = contrast(foreground, blend(background, WHITE));
        assert.ok(ratio >= 4.5, `${selector} on the ${name} background: ${ratio.toFixed(2)}:1`);
      }
    }
  });

  test(`the failed-entry status colour is readable in the ${theme} feed too`, () => {
    const selector = '.act-feed-entry[data-act-feed-state="error"] .act-feed-entry-status';
    const foreground = colorOf(selector, ruleSet);
    const ratio = contrast(foreground, blend(backgroundOf(".act-feed", ruleSet), WHITE));
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });

  test(`the ${theme} feed button is readable on any page`, () => {
    const ratio = contrast(
      colorOf(".act-feed-toggle", ruleSet),
      backgroundOf(".act-feed-toggle", ruleSet),
    );
    assert.ok(ratio >= 4.5, `${ratio.toFixed(2)}:1`);
  });
}

test("the contrast helper itself matches known WCAG values", () => {
  assert.ok(Math.abs(contrast(BLACK, WHITE) - 21) < 0.01);
  assert.ok(Math.abs(contrast(WHITE, WHITE) - 1) < 0.01);
  // #767676 on white is the textbook 4.54:1 boundary case.
  assert.ok(Math.abs(contrast(parseColor("#767676"), WHITE) - 4.54) < 0.02);
});
