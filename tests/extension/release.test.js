"use strict";
/* Release 1.0.0 (Phase 5): what the shipped extension must and must not contain. */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.resolve(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const lib = (name) => import(pathToFileURL(path.join(root, "extension", "lib", name)).href);

test("the extension and the server report the same release version", () => {
  const manifest = JSON.parse(read("extension/manifest.json"));
  const server = /^APP_VERSION: str = "([^"]+)"$/m.exec(read("backend/config.py"));
  assert.equal(manifest.version, "1.0.0");
  assert.equal(server?.[1], manifest.version);
});

test("the unused Preferred display setting is gone", async () => {
  const html = read("extension/popup/popup.html");
  assert.doesNotMatch(html, /display-mode|Preferred display|later release/i);
  assert.equal(Object.hasOwn(await lib("constants.js"), "DISPLAY_MODES"), false);
  const { DEFAULT_SETTINGS } = await lib("settings.js");
  assert.equal(Object.hasOwn(DEFAULT_SETTINGS, "displayMode"), false);
});

test("a display setting stored by an earlier version is ignored", async () => {
  globalThis.chrome = {
    storage: { local: { get: async () => ({ displayMode: "feed", fastMode: true }), set: async () => {} } },
  };
  try {
    const { loadSettings, saveSetting } = await lib("settings.js");
    const settings = await loadSettings();
    assert.equal(settings.fastMode, true);
    assert.equal(Object.hasOwn(settings, "displayMode"), false);
    await assert.rejects(saveSetting("displayMode", "feed"), /setting/i);
  } finally {
    delete globalThis.chrome;
  }
});

test("both offline messages tell the user how to start the server", async () => {
  const { checkHealth } = await lib("api.js");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  try {
    const result = await checkHealth("http://127.0.0.1:8000");
    assert.equal(result.state, "disconnected");
    assert.match(result.message, /start-backend\.bat/);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.match(read("extension/lib/error-info.js"), /start-backend\.bat/);
  assert.ok(fs.existsSync(path.join(root, "start-backend.bat")));
});
