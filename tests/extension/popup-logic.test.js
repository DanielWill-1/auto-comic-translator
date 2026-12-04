"use strict";

/*
 * Phase 3.7 — popup logic that needs no browser: language availability, the page
 * status sentence, the Developer-mode setting, and the /ready fetch.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const lib = (name) =>
  import(pathToFileURL(path.join(__dirname, "..", "..", "extension", "lib", name)).href);

const BACKEND = "http://127.0.0.1:8000";

// --- language availability -----------------------------------------------------

test("every installed language is available; the rest are not", async () => {
  const { languageAvailability } = await lib("popup-status.js");
  const result = languageAvailability(["ja", "zh"]);
  assert.deepEqual(result.ja, { available: true, known: true });
  assert.deepEqual(result["zh-Hans"], { available: true, known: true });
  assert.deepEqual(result.ko, { available: false, known: true });
  assert.deepEqual(result["zh-Hant"], { available: false, known: true });
  assert.deepEqual(result.auto, { available: true, known: true });
});

test("auto needs at least one installed reader", async () => {
  const { languageAvailability } = await lib("popup-status.js");
  assert.equal(languageAvailability([]).auto.available, false);
  assert.equal(languageAvailability(["ko"]).auto.available, true);
});

test("Traditional Chinese is its own backend language, Simplified maps to zh", async () => {
  const { languageAvailability } = await lib("popup-status.js");
  const onlyHant = languageAvailability(["zh-Hant"]);
  assert.equal(onlyHant["zh-Hant"].available, true);
  assert.equal(onlyHant["zh-Hans"].available, false);
});

test("unknown availability disables nothing", async () => {
  const { languageAvailability } = await lib("popup-status.js");
  for (const unknown of [null, undefined, "ja", 3, {}]) {
    const result = languageAvailability(unknown);
    for (const value of ["auto", "ja", "ko", "zh-Hans", "zh-Hant"]) {
      assert.deepEqual(result[value], { available: true, known: false }, String(unknown));
    }
  }
});

test("the language note appears only for a known-unavailable saved choice", async () => {
  const { languageAvailability, languageNote } = await lib("popup-status.js");
  const availability = languageAvailability(["ja"]);
  assert.equal(languageNote("ja", availability), "");
  assert.match(languageNote("ko", availability), /not installed/);
  assert.match(languageNote("auto", languageAvailability([])), /No OCR models/);
  assert.equal(languageNote("ko", languageAvailability(null)), "");
  assert.equal(languageNote("bogus", availability), "");
});

// --- page status ------------------------------------------------------------------

test("no content script means the translator is not active on this page", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  for (const status of [null, undefined, {}, { ok: false }]) {
    const { text, tone } = formatPageStatus(status);
    assert.match(text, /not active on this page/);
    assert.equal(tone, "idle");
  }
});

test("a disabled translator is reported as off", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  assert.match(formatPageStatus({ ok: true, enabled: false }).text, /turned off/);
});

test("the sentence lists only non-zero counts", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  const status = (counts, extra = {}) => ({ ok: true, enabled: true, paused: false, counts, ...extra });

  assert.equal(formatPageStatus(status({ queued: 0, processing: 0, success: 0, error: 0 })).text,
    "No comic images translated yet.");
  assert.equal(formatPageStatus(status({ queued: 0, processing: 0, success: 3, error: 0 })).text,
    "3 translated");
  assert.equal(
    formatPageStatus(status({ queued: 2, processing: 1, success: 3, error: 1 })).text,
    "3 translated · 1 translating · 2 queued · 1 failed",
  );
});

test("tone reflects the situation", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  const base = { ok: true, enabled: true, paused: false };
  assert.equal(formatPageStatus({ ...base, counts: { success: 2 } }).tone, "idle");
  assert.equal(formatPageStatus({ ...base, counts: { processing: 1 } }).tone, "busy");
  assert.equal(formatPageStatus({ ...base, counts: { queued: 1 } }).tone, "busy");
  assert.equal(formatPageStatus({ ...base, counts: { success: 2, error: 1 } }).tone, "warn");
  assert.equal(formatPageStatus({ ...base, paused: true, counts: { queued: 2 } }).tone, "warn");
});

test("a paused queue says it is waiting for the backend, with correct plurals", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  const paused = (counts) => formatPageStatus({ ok: true, enabled: true, paused: true, counts }).text;
  assert.match(paused({ queued: 1 }), /Waiting for the backend\. 1 image will translate/);
  assert.match(paused({ queued: 2, processing: 1 }), /3 images will translate/);
  assert.equal(paused({}), "Waiting for the backend.");
});

test("malformed counts are treated as zero, never NaN", async () => {
  const { formatPageStatus } = await lib("popup-status.js");
  const { text } = formatPageStatus({
    ok: true,
    enabled: true,
    counts: { queued: "x", processing: null, success: undefined, error: {} },
  });
  assert.equal(text, "No comic images translated yet.");
  assert.doesNotMatch(text, /NaN/);
});

// --- Developer-mode setting ---------------------------------------------------------

function installChrome(stored = {}) {
  const writes = [];
  globalThis.chrome = {
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...stored }),
        set: async (values) => {
          writes.push(values);
        },
      },
    },
  };
  return writes;
}

test("Developer mode defaults to off", async () => {
  installChrome();
  const { DEFAULT_SETTINGS, loadSettings } = await lib("settings.js");
  assert.equal(DEFAULT_SETTINGS.debugMode, false);
  assert.equal((await loadSettings()).debugMode, false);
});

test("a saved boolean Developer mode round-trips", async () => {
  installChrome({ debugMode: true });
  const { loadSettings } = await lib("settings.js");
  assert.equal((await loadSettings()).debugMode, true);
});

test("a corrupted Developer mode value falls back to off", async () => {
  const { loadSettings } = await lib("settings.js");
  for (const bad of ["true", 1, null, {}, []]) {
    installChrome({ debugMode: bad });
    assert.equal((await loadSettings()).debugMode, false, JSON.stringify(bad));
  }
});

test("saving Developer mode accepts only booleans", async () => {
  const writes = installChrome();
  const { saveSetting } = await lib("settings.js");
  assert.equal(await saveSetting("debugMode", true), true);
  assert.deepEqual(writes, [{ debugMode: true }]);
  for (const bad of ["true", 1, null, undefined]) {
    await assert.rejects(saveSetting("debugMode", bad), /developer option/i);
  }
  assert.equal(writes.length, 1);
});

test("corrupted stored settings fall back to safe defaults", async () => {
  installChrome({
    enabled: "yes",
    showOverlays: 0,
    sourceLanguage: "klingon",
    displayMode: 5,
    backendUrl: 12,
    debugMode: "on",
  });
  const { loadSettings, DEFAULT_SETTINGS } = await lib("settings.js");
  assert.deepEqual(await loadSettings(), {
    enabled: DEFAULT_SETTINGS.enabled,
    showOverlays: DEFAULT_SETTINGS.showOverlays,
    backendUrl: DEFAULT_SETTINGS.backendUrl,
    sourceLanguage: "auto",
    targetLanguage: "en",
    displayMode: "overlay",
    debugMode: false,
    fastMode: false,
    smartTypesetting: true,
    cleanBubbles: true,
    rememberChapters: true,
    translateAhead: 2,
    glossary: [],
    theme: "system",
  });
});

test("unknown setting keys are rejected", async () => {
  installChrome();
  const { saveSetting } = await lib("settings.js");
  await assert.rejects(saveSetting("surprise", true), /Unknown setting/);
});

// --- /ready fetch -------------------------------------------------------------------

async function readiness(response, url = BACKEND) {
  const { fetchReadiness } = await lib("api.js");
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (target, init) => {
    calls.push({ target, init });
    if (response instanceof Error) throw response;
    return response;
  };
  try {
    return { result: await fetchReadiness(url), calls };
  } finally {
    globalThis.fetch = original;
  }
}

const jsonResponse = (status, body) => ({ status, ok: status < 400, json: async () => body });

test("the languages are read even when /ready answers 503", async () => {
  const { result, calls } = await readiness(
    jsonResponse(503, {
      status: "not_ready",
      api_version: "1",
      ocr_languages: ["ko", "ja", "zh", "zh-Hant"],
      ocr_profile: "fast",
    }),
  );
  assert.deepEqual(result, {
    ocrLanguages: ["ko", "ja", "zh", "zh-Hant"],
    ocrProfile: "fast",
    ocrProfiles: null,
  });
  assert.equal(calls[0].target, `${BACKEND}/ready`);
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.redirect, "error");
});

test("unknown language names from the backend are dropped", async () => {
  const { result } = await readiness(
    jsonResponse(200, { api_version: "1", ocr_languages: ["ja", "<script>", 7, null, "xx"] }),
  );
  assert.deepEqual(result.ocrLanguages, ["ja"]);
});

test("an older backend without ocr_languages means unknown, not empty", async () => {
  const { result } = await readiness(jsonResponse(200, { api_version: "1", status: "ready" }));
  assert.deepEqual(result, { ocrLanguages: null, ocrProfile: null, ocrProfiles: null });
});

test("a wrong API version, bad JSON, or a network failure all mean unknown", async () => {
  const unknown = { ocrLanguages: null, ocrProfile: null, ocrProfiles: null };
  assert.deepEqual((await readiness(jsonResponse(200, { api_version: "9", ocr_languages: ["ja"] }))).result, unknown);
  assert.deepEqual((await readiness(jsonResponse(200, [1, 2]))).result, unknown);
  assert.deepEqual((await readiness({ status: 200, json: async () => { throw new Error("x"); } })).result, unknown);
  assert.deepEqual((await readiness(new TypeError("Failed to fetch"))).result, unknown);
});

test("only the default local backend is queried", async () => {
  const { result, calls } = await readiness(jsonResponse(200, { api_version: "1", ocr_languages: ["ja"] }), "http://example.com");
  assert.deepEqual(result, { ocrLanguages: null, ocrProfile: null, ocrProfiles: null });
  assert.equal(calls.length, 0, "no request may leave for another host");
  const invalid = await readiness(jsonResponse(200, {}), "not a url");
  assert.equal(invalid.calls.length, 0);
});

// --- Fast mode ------------------------------------------------------------------------

test("Fast mode defaults to off and round-trips", async () => {
  installChrome();
  const { DEFAULT_SETTINGS, loadSettings } = await lib("settings.js");
  assert.equal(DEFAULT_SETTINGS.fastMode, false);
  assert.equal((await loadSettings()).fastMode, false);
  installChrome({ fastMode: true });
  assert.equal((await loadSettings()).fastMode, true);
});

test("a corrupted Fast mode value falls back to off, and only booleans are saved", async () => {
  const { loadSettings, saveSetting } = await lib("settings.js");
  for (const bad of ["true", 1, null, {}]) {
    installChrome({ fastMode: bad });
    assert.equal((await loadSettings()).fastMode, false, JSON.stringify(bad));
  }
  const writes = installChrome();
  assert.equal(await saveSetting("fastMode", true), true);
  assert.deepEqual(writes, [{ fastMode: true }]);
  for (const bad of ["true", 1, null, undefined]) {
    await assert.rejects(saveSetting("fastMode", bad), /fast mode/i);
  }
});

test("per-profile languages are read, filtered, and nullable", async () => {
  const { result } = await readiness(
    jsonResponse(200, {
      api_version: "1",
      ocr_languages: ["ja"],
      ocr_profiles: { accurate: ["ja", "ko", "<x>"], fast: [] },
    }),
  );
  assert.deepEqual(result.ocrProfiles, { accurate: ["ja", "ko"], fast: [] });

  const partial = await readiness(
    jsonResponse(200, { api_version: "1", ocr_languages: ["ja"], ocr_profiles: { accurate: ["ja"] } }),
  );
  assert.deepEqual(partial.result.ocrProfiles, { accurate: ["ja"], fast: null });

  for (const bad of [null, "x", [1], 7]) {
    const { result: r } = await readiness(
      jsonResponse(200, { api_version: "1", ocr_languages: ["ja"], ocr_profiles: bad }),
    );
    assert.equal(r.ocrProfiles, null, JSON.stringify(bad));
  }
});

test("the language list follows the chosen speed, falling back to the default list", async () => {
  const { languagesForMode } = await lib("popup-status.js");
  const profiles = { accurate: ["ko", "ja"], fast: ["ja"] };
  assert.deepEqual(languagesForMode(profiles, false, ["zh"]), ["ko", "ja"]);
  assert.deepEqual(languagesForMode(profiles, true, ["zh"]), ["ja"]);
  assert.deepEqual(languagesForMode(null, true, ["zh"]), ["zh"]);
  assert.deepEqual(languagesForMode({ accurate: ["ja"], fast: null }, true, ["zh"]), ["zh"]);
  assert.equal(languagesForMode(null, false, null), null);
});

test("Fast mode is unavailable only when the backend says its models are missing", async () => {
  const { fastModeAvailability } = await lib("popup-status.js");
  assert.deepEqual(fastModeAvailability({ accurate: ["ja"], fast: ["ja"] }), { available: true, note: "" });
  const missing = fastModeAvailability({ accurate: ["ja"], fast: [] });
  assert.equal(missing.available, false);
  assert.match(missing.note, /not installed/);
  for (const unknown of [null, undefined, { fast: null }, {}]) {
    assert.deepEqual(fastModeAvailability(unknown), { available: true, note: "" });
  }
});

test("greyed-out languages follow Fast mode", async () => {
  const { languageAvailability, languagesForMode } = await lib("popup-status.js");
  const profiles = { accurate: ["ko", "ja", "zh"], fast: ["ja"] };
  const fast = languageAvailability(languagesForMode(profiles, true, null));
  assert.equal(fast.ja.available, true);
  assert.equal(fast.ko.available, false);
  const accurate = languageAvailability(languagesForMode(profiles, false, null));
  assert.equal(accurate.ko.available, true);
});

// --- chapter settings and status (Phase 4.4) -----------------------------------------------

test("translate ahead accepts only the offered choices", async () => {
  const writes = installChrome();
  const { saveSetting } = await lib("settings.js");
  for (const good of [0, 1, 2, 4]) await saveSetting("translateAhead", good);
  for (const bad of [3, -1, "2", null, 100]) {
    await assert.rejects(saveSetting("translateAhead", bad), /pages to translate ahead/);
  }
  await assert.rejects(saveSetting("rememberChapters", "yes"), /chapter setting/);
  assert.ok(writes);
});

test("a corrupted translate-ahead value falls back to the default", async () => {
  installChrome({ translateAhead: 99, rememberChapters: "no" });
  const { loadSettings } = await lib("settings.js");
  const settings = await loadSettings();
  assert.equal(settings.translateAhead, 2);
  assert.equal(settings.rememberChapters, true);
});

test("the chapter line reads naturally and offers only what applies", async () => {
  const { formatChapterStatus } = await lib("popup-status.js");
  assert.equal(formatChapterStatus(null), null);
  assert.equal(formatChapterStatus({ total: 0 }), null);
  assert.deepEqual(formatChapterStatus({ total: 1, translated: 1 }), {
    text: "Chapter: 1 of 1 image translated",
    canRetry: false,
    canForget: true,
  });
  const forgotten = formatChapterStatus({ total: 0, forgotten: true });
  assert.match(forgotten.text, /Chapter forgotten/);
  assert.equal(forgotten.canForget, false);
});

test("the legend counts only what there is, and gives way to a sentence", async () => {
  const { pageCounts } = await lib("popup-status.js");
  assert.deepEqual(
    pageCounts({ ok: true, enabled: true, counts: { success: 2, queued: 0, error: 1 } }),
    [{ key: "translated", count: 2 }, { key: "failed", count: 1 }],
  );
  for (const status of [
    null,
    { ok: true, enabled: false, counts: { success: 2 } },
    { ok: true, enabled: true, paused: true, counts: { queued: 2 } },
    { ok: true, enabled: true, counts: {} },
  ]) {
    assert.equal(pageCounts(status), null);
  }
});

test("chapter progress never overfills and never rounds up to 100%", async () => {
  const { chapterProgress } = await lib("popup-status.js");
  assert.equal(chapterProgress(null, null), null);
  assert.equal(chapterProgress({ total: 0 }, null), null);
  assert.equal(chapterProgress({ total: 5, forgotten: true }, null), null);

  const almost = chapterProgress({ total: 200, translated: 199, noText: 1 }, { counts: { processing: 9 } });
  assert.equal(almost.label, "199 of 200 · 99% · 1 without text");
  assert.equal(almost.translatedPercent + almost.translatingPercent, 100);

  const over = chapterProgress({ total: 3, translated: 8 }, { counts: { processing: 2 } });
  assert.equal(over.translated, 3);
  assert.equal(over.translatedPercent, 100);
  assert.equal(over.translatingPercent, 0);
});
