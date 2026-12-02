"use strict";

/*
 * Phase 3.7 — error categories and the HTTP status/code carried on errors.
 * No browser and no backend: fetch is faked.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/error-info.js");
require("../../extension/lib/translation-api.js");

const { CATEGORY, describeError } = globalThis.ACTErrorInfo;
const { TranslationError, submitImageFromWorker } = globalThis.ACTTranslationApi;

const BACKEND = "http://127.0.0.1:8000";

function err(kind, details = {}) {
  return new TranslationError(kind, "raw backend text 127.0.0.1 C:\\secret", "req-1", details);
}

test("backend-network is the only offline category", () => {
  const info = describeError(err("backend-network"));
  assert.equal(info.category, CATEGORY.OFFLINE);
  assert.equal(info.offline, true);
  for (const kind of ["timeout", "image-fetch", "malformed", "configuration", "backend-api"]) {
    assert.equal(describeError(err(kind)).offline, false, kind);
  }
});

test("a timeout is not offline", () => {
  const info = describeError(err("timeout"));
  assert.equal(info.category, CATEGORY.TIMEOUT);
  assert.equal(info.retryable, true);
});

test("503 OCR_READERS_UNAVAILABLE names the language", () => {
  const error = err("backend-api", { status: 503, code: "OCR_READERS_UNAVAILABLE" });
  assert.equal(describeError(error, { sourceLanguage: "ko" }).category, CATEGORY.OCR_UNAVAILABLE);
  assert.match(describeError(error, { sourceLanguage: "ko" }).message, /Korean/);
  assert.match(describeError(error, { sourceLanguage: "zh-Hant" }).message, /Chinese/);
  assert.match(describeError(error, { sourceLanguage: "auto" }).message, /No local OCR models/);
});

test("other 503s are a backend error, not an OCR language problem", () => {
  const info = describeError(err("backend-api", { status: 503, code: "NOT_READY" }));
  assert.equal(info.category, CATEGORY.BACKEND);
});

test("5xx responses are a backend error", () => {
  assert.equal(describeError(err("backend-api", { status: 500, code: "INTERNAL" })).category, CATEGORY.BACKEND);
  assert.equal(describeError(err("backend-api")).category, CATEGORY.BACKEND);
});

test("image problems are categorized from the kind and from rejecting statuses", () => {
  assert.equal(describeError(err("image-fetch")).category, CATEGORY.IMAGE);
  assert.equal(describeError(err("image")).category, CATEGORY.IMAGE);
  for (const status of [400, 413, 415, 422]) {
    assert.equal(
      describeError(err("backend-api", { status, code: "INVALID_IMAGE" })).category,
      CATEGORY.IMAGE,
      String(status),
    );
  }
});

test("malformed and incompatible responses are invalid-response", () => {
  assert.equal(describeError(err("malformed")).category, CATEGORY.RESPONSE);
  const incompatible = describeError(err("incompatible-api"));
  assert.equal(incompatible.category, CATEGORY.RESPONSE);
  assert.equal(incompatible.retryable, false);
});

test("configuration errors are not retryable", () => {
  const info = describeError(err("configuration"));
  assert.equal(info.category, CATEGORY.CONFIGURATION);
  assert.equal(info.retryable, false);
});

test("unknown input falls back safely", () => {
  assert.equal(describeError(null).category, CATEGORY.UNKNOWN);
  assert.equal(describeError({}).category, CATEGORY.UNKNOWN);
  assert.equal(describeError({ kind: 42 }).category, CATEGORY.UNKNOWN);
  assert.equal(describeError(err("something-new")).category, CATEGORY.UNKNOWN);
});

test("descriptions never contain raw backend text, ids, URLs, or paths", () => {
  const kinds = [
    ["backend-network", {}],
    ["timeout", {}],
    ["image-fetch", {}],
    ["malformed", {}],
    ["incompatible-api", {}],
    ["configuration", {}],
    ["backend-api", { status: 503, code: "OCR_READERS_UNAVAILABLE" }],
    ["backend-api", { status: 500, code: "INTERNAL" }],
    ["backend-api", { status: 400, code: "INVALID_IMAGE" }],
  ];
  for (const [kind, details] of kinds) {
    const info = describeError(err(kind, details), { sourceLanguage: "ja" });
    const text = `${info.title} ${info.message}`;
    assert.doesNotMatch(text, /raw backend text|req-1|127\.0\.0\.1|C:\\|secret|HTTP \d{3}/i, kind);
    assert.ok(info.title.length > 0 && info.message.length > 0, kind);
  }
});

test("descriptions are frozen", () => {
  assert.ok(Object.isFrozen(describeError(err("timeout"))));
});

// --- status and code travel on TranslationError --------------------------------

test("TranslationError keeps status and code, and defaults them to null", () => {
  const plain = new TranslationError("timeout", "slow");
  assert.equal(plain.status, null);
  assert.equal(plain.code, null);
  const detailed = new TranslationError("backend-api", "x", null, { status: 503, code: "A" });
  assert.equal(detailed.status, 503);
  assert.equal(detailed.code, "A");
  const bad = new TranslationError("backend-api", "x", null, { status: "503", code: 5 });
  assert.equal(bad.status, null);
  assert.equal(bad.code, null);
});

function fakeResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name] ?? null },
    json: async () => {
      if (body === undefined) throw new Error("not json");
      return body;
    },
  };
}

async function submit(response) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => response;
  try {
    await submitImageFromWorker({
      imageBlob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      sourceLanguage: "ko",
      backendUrl: BACKEND,
    });
    assert.fail("expected the request to be rejected");
  } catch (error) {
    return error;
  } finally {
    globalThis.fetch = original;
  }
}

test("a backend API error carries its HTTP status and API code", async () => {
  const error = await submit(
    fakeResponse(503, {
      api_version: "1",
      error: { code: "OCR_READERS_UNAVAILABLE", message: "no models" },
    }),
  );
  assert.equal(error.kind, "backend-api");
  assert.equal(error.status, 503);
  assert.equal(error.code, "OCR_READERS_UNAVAILABLE");
  assert.equal(describeError(error, { sourceLanguage: "ko" }).category, CATEGORY.OCR_UNAVAILABLE);
});

test("an error response that is not JSON still carries its status", async () => {
  const error = await submit(fakeResponse(502, undefined));
  assert.equal(error.kind, "backend-api");
  assert.equal(error.status, 502);
  assert.equal(describeError(error).category, CATEGORY.BACKEND);
});

test("a network failure is categorized as offline", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  try {
    await assert.rejects(
      submitImageFromWorker({
        imageBlob: new Blob([new Uint8Array([1])], { type: "image/png" }),
        backendUrl: BACKEND,
      }),
      (error) => describeError(error).offline === true,
    );
  } finally {
    globalThis.fetch = original;
  }
});

// --- the OCR profile travels to the backend ------------------------------------------------

async function submitWith(extra) {
  const original = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = init.body;
    return fakeResponse(500, { api_version: "1", error: { code: "X", message: "m" } });
  };
  try {
    await submitImageFromWorker({
      imageBlob: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
      sourceLanguage: "ja",
      backendUrl: BACKEND,
      ...extra,
    });
  } catch (error) {
    return { error, sent };
  } finally {
    globalThis.fetch = original;
  }
  return { error: null, sent };
}

test("a chosen OCR profile is sent as the ocr_profile form field", async () => {
  for (const profile of ["fast", "accurate"]) {
    const { sent } = await submitWith({ ocrProfile: profile });
    assert.equal(sent.get("ocr_profile"), profile);
  }
});

test("no profile means no field, so the backend default applies", async () => {
  const { sent } = await submitWith({});
  assert.equal(sent.has("ocr_profile"), false);
});

test("an unknown profile is a configuration error and nothing is sent", async () => {
  for (const bad of ["turbo", "", null, 5]) {
    const { error, sent } = await submitWith({ ocrProfile: bad });
    assert.equal(error.kind, "configuration", String(bad));
    assert.equal(sent, undefined);
  }
});
