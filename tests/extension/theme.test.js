"use strict";

/*
 * Light and dark: the shared rule, the popup's button, the feed's button, and the
 * redesigned feed's counts.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

require("../../extension/lib/theme.js");
const { createEnvironment, createFeedEnvironment, successResult } = require("./harness.js");

const theme = globalThis.ACTTheme;
const click = { preventDefault() {}, stopPropagation() {} };

function view(dark) {
  const listeners = [];
  const media = {
    matches: dark,
    addEventListener: (_type, handler) => listeners.push(handler),
    removeEventListener: (_type, handler) => listeners.splice(listeners.indexOf(handler), 1),
  };
  return {
    listeners,
    media,
    matchMedia: () => media,
  };
}

// --- the shared rule ------------------------------------------------------------

test("following the system draws the system's theme", () => {
  assert.equal(theme.resolve("system", view(true)), "dark");
  assert.equal(theme.resolve("system", view(false)), "light");
  assert.equal(theme.resolve("light", view(true)), "light");
  assert.equal(theme.resolve("dark", view(false)), "dark");
});

test("junk preferences and missing media queries are harmless", () => {
  assert.equal(theme.resolve("purple", view(true)), "dark");
  assert.equal(theme.resolve(undefined, {}), "light");
  assert.equal(theme.resolve("system", { matchMedia: () => { throw new Error("no"); } }), "light");
});

test("the button flips what is shown, and flipping back follows the system again", () => {
  for (const dark of [true, false]) {
    const screen = view(dark);
    const first = theme.next("system", screen);
    assert.equal(first, dark ? "light" : "dark");
    assert.equal(theme.next(first, screen), "system");
  }
});

// --- the feed ---------------------------------------------------------------------

function feedPayload(count) {
  return {
    api_version: "1",
    source_language: "ja",
    target_language: "en",
    image: { width: 436, height: 654 },
    regions: Array.from({ length: count }, () => ({
      original_text: "あ",
      translated_text: "Ah",
      translation_status: "ok",
      source_language: "ja",
      bbox: { x1: 1, y1: 1, x2: 20, y2: 20 },
    })),
  };
}

const find = (env, selector) => env.document.querySelectorAll(selector)[0];

test("the feed's button changes its theme and reports the choice", () => {
  const env = createFeedEnvironment();
  env.document.defaultView = view(true);
  env.feed.update(env.addImage(), feedPayload(1));
  assert.equal(env.shell().dataset.actTheme, "dark");
  assert.equal(env.toggleButton().dataset.actTheme, "dark");
  const button = find(env, ".act-feed-theme");
  assert.equal(button.getAttribute("aria-label"), "Switch to light mode");

  button.dispatch("click", click);

  assert.equal(env.shell().dataset.actTheme, "light");
  assert.equal(env.toggleButton().dataset.actTheme, "light");
  assert.equal(button.getAttribute("aria-label"), "Switch to dark mode");
  button.dispatch("click", click);
  assert.deepEqual(env.themeChanges, ["light", "system"]);
});

test("a feed following the system follows it live, and stops when destroyed", () => {
  const env = createFeedEnvironment();
  const screen = view(false);
  env.document.defaultView = screen;
  env.feed.update(env.addImage(), feedPayload(1));
  assert.equal(env.shell().dataset.actTheme, "light");

  screen.media.matches = true;
  screen.listeners.forEach((handler) => handler());
  assert.equal(env.shell().dataset.actTheme, "dark");

  env.feed.destroy();
  assert.equal(screen.listeners.length, 0);
});

test("the feed counts its images and regions", () => {
  const env = createFeedEnvironment();
  const first = env.addImage();
  const second = env.addImage();
  env.feed.update(first, feedPayload(3));
  assert.equal(find(env, ".act-feed-summary").textContent, "1 image · 3 regions");
  env.feed.update(second, feedPayload(1));
  assert.equal(find(env, ".act-feed-summary").textContent, "2 images · 4 regions");
  assert.equal(find(env, ".act-feed-toggle-count").textContent, "2");
  env.feed.clear();
  assert.equal(find(env, ".act-feed-summary").textContent, "No pages yet");
  assert.equal(find(env, ".act-feed-toggle-count").textContent, "");
});

// --- the page ---------------------------------------------------------------------

async function translatedPage(storage) {
  const env = createEnvironment({ storage, translate: async () => successResult() });
  const image = env.addImage();
  await env.ready();
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  return env;
}

test("the page's feed starts in the saved theme and follows the popup", async () => {
  const env = await translatedPage({ theme: "dark" });
  assert.equal(env.feedShell().dataset.actTheme, "dark");
  env.changeSetting("theme", "light");
  assert.equal(env.feedShell().dataset.actTheme, "light");
  assert.equal(env.translateCalls.length, 1, "appearance must never retranslate");
});

test("the feed's button saves the theme for the popup", async () => {
  const env = await translatedPage({});
  env.document.querySelectorAll(".act-feed-theme")[0].dispatch("click", click);
  await env.flush();
  assert.deepEqual(env.storageWrites.filter((write) => "theme" in write), [{ theme: "dark" }]);
});

// --- the popup --------------------------------------------------------------------

const POPUP = pathToFileURL(path.join(__dirname, "..", "..", "extension", "popup", "popup.js")).href;

class El {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this.textContent = "";
    this.value = "";
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  setAttribute(name, value) { this.attrs[name] = value; }
  focus() {}
  get options() { return this.children; }
}

const settle = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

let run = 0;

async function openPopup(stored, systemDark) {
  const elements = new Map();
  const store = { ...stored };
  const saved = {};
  for (const name of ["document", "chrome", "fetch", "setInterval", "matchMedia"]) {
    saved[name] = globalThis[name];
  }
  globalThis.document = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new El());
      return elements.get(selector);
    },
    createElement: () => new El(),
  };
  globalThis.chrome = {
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...store }),
        set: async (values) => Object.assign(store, values),
      },
    },
    tabs: { query: async () => [], sendMessage: async () => null },
  };
  globalThis.fetch = async () => {
    throw new Error("offline");
  };
  globalThis.setInterval = () => 0;
  globalThis.matchMedia = () => ({ matches: systemDark, addEventListener() {} });
  await import(`${POPUP}?theme=${(run += 1)}`);
  await settle();
  return {
    store,
    el: (selector) => globalThis.document.querySelector(selector),
    async press() {
      globalThis.document.querySelector("#theme-toggle").listeners.click[0]();
      await settle();
    },
    restore: () => Object.assign(globalThis, saved),
  };
}

test("the popup's button forces the other theme, then returns to the system", async () => {
  const popup = await openPopup({}, true);
  try {
    assert.equal(popup.el("#theme-toggle").dataset.theme, "dark");
    assert.equal(popup.el("#dark-theme").media, "(prefers-color-scheme: dark)");
    await popup.press();
    assert.equal(popup.store.theme, "light");
    assert.equal(popup.el("#dark-theme").media, "not all");
    assert.equal(popup.el("#theme-toggle").attrs["aria-label"], "Switch to dark mode");
    await popup.press();
    assert.equal(popup.store.theme, "system");
    assert.equal(popup.el("#dark-theme").media, "(prefers-color-scheme: dark)");
  } finally {
    popup.restore();
  }
});

test("a saved dark choice is applied on a light computer", async () => {
  const popup = await openPopup({ theme: "dark" }, false);
  try {
    assert.equal(popup.el("#dark-theme").media, "all");
    assert.equal(popup.el("#theme-toggle").dataset.theme, "dark");
  } finally {
    popup.restore();
  }
});
