"use strict";

/* Phase 4.6: the reader's list of names, from the popup box to the request. */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

require("../../extension/lib/translation-api.js");

const { createEnvironment } = require("./harness.js");

const { submitImageFromWorker } = globalThis.ACTTranslationApi;
const lib = (name) =>
  import(pathToFileURL(path.join(__dirname, "..", "..", "extension", "lib", name)).href);

// Two Hangul syllables and a Japanese name, written as escapes.
const SEOYEON = "서연";
const SORAKO = "空子";
const LIST = [{ source: SEOYEON, target: "Seoyeon" }];

test("one name per line, either equals sign, blank lines ignored, last duplicate wins", async () => {
  const { parseGlossaryText, formatGlossary } = await lib("glossary-text.js");
  const text = `${SEOYEON} = Seo  yeon\n\n${SORAKO}＝Sorako\n${SEOYEON}=Seoyeon`;
  const { entries } = parseGlossaryText(text);
  assert.deepEqual(entries, [
    { source: SEOYEON, target: "Seoyeon" },
    { source: SORAKO, target: "Sorako" },
  ]);
  assert.deepEqual(parseGlossaryText(formatGlossary(entries)).entries, entries);
  assert.deepEqual(parseGlossaryText("  \n ").entries, []);
});

test("a line that cannot be used is named and nothing is returned", async () => {
  const { parseGlossaryText } = await lib("glossary-text.js");
  for (const bad of ["no equals", "= English", "name =", `${"a".repeat(41)} = b`, `a = ${"b".repeat(61)}`]) {
    const result = parseGlossaryText(`ok = fine\n${bad}`);
    assert.match(result.error, /^Line 2:/);
    assert.equal(result.entries, undefined);
  }
  const many = Array.from({ length: 101 }, (_, i) => `n${i} = e`).join("\n");
  assert.match(parseGlossaryText(many).error, /At most 100/);
});

test("stored lists are checked, and a damaged one is ignored", async () => {
  const stored = { glossary: [{ source: "a" }] };
  globalThis.chrome = {
    storage: { local: { get: async (d) => ({ ...d, ...stored }), set: async (v) => Object.assign(stored, v) } },
  };
  const { loadSettings, saveSetting } = await lib("settings.js");
  assert.deepEqual((await loadSettings()).glossary, []);
  await saveSetting("glossary", LIST);
  assert.deepEqual((await loadSettings()).glossary, LIST);
  await assert.rejects(saveSetting("glossary", "a = b"), /name list/i);
  delete globalThis.chrome;
});

async function sentForm(extra) {
  const original = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, init) => {
    sent = init.body;
    throw new Error("stop here");
  };
  let error = null;
  try {
    await submitImageFromWorker({
      imageBlob: new Blob(["x"], { type: "image/png" }),
      sourceLanguage: "ko",
      backendUrl: "http://127.0.0.1:8000",
      ...extra,
    });
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.fetch = original;
  }
  return { sent, error };
}

test("a list is sent as the glossary field; none or an empty one is not sent", async () => {
  assert.deepEqual(JSON.parse((await sentForm({ glossary: LIST })).sent.get("glossary")), LIST);
  for (const glossary of [undefined, []]) {
    assert.equal((await sentForm({ glossary })).sent.has("glossary"), false);
  }
});

test("a malformed list is refused before anything is sent", async () => {
  const { sent, error } = await sentForm({ glossary: [{ source: "a" }] });
  assert.equal(sent, null);
  assert.equal(error.kind, "configuration");
});

test("the page sends the saved list with its requests", async () => {
  const env = createEnvironment({ storage: { glossary: LIST } });
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) await env.flush();
  };
  const first = env.addImage({ src: "http://127.0.0.1:8080/p1.png" });
  await settle();
  env.lastIntersectionObserver().enter(first);
  await settle();
  assert.equal(JSON.stringify(env.translateCalls.at(-1).glossary), JSON.stringify(LIST));
});
