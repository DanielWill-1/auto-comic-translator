"use strict";

/* Phase 4.4: the chapter record on its own (no content script, no DOM). */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/chapter-store.js");

const store = globalThis.ACTChapterStore;
const { STATUS } = store;
const V = "ja|accurate";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  const calls = { set: 0 };
  let failing = new Set();
  const maybeFail = (name) => {
    if (failing.has(name)) {
      throw new Error(`${name} failed`);
    }
  };
  return {
    data,
    calls,
    fail: (...names) => (failing = new Set(names)),
    async get(query) {
      maybeFail("get");
      if (query === null) return structuredClone(data);
      return Object.hasOwn(data, query) ? { [query]: structuredClone(data[query]) } : {};
    },
    async set(values) {
      maybeFail("set");
      calls.set += 1;
      Object.assign(data, structuredClone(values));
    },
    async remove(keys) {
      maybeFail("remove");
      for (const key of [keys].flat()) delete data[key];
    },
  };
}

function tracker(storage, id = "https://example.com/c/1", extra = {}) {
  return store.createChapterTracker({ storage, id, getTitle: () => "Chapter 1", ...extra });
}

// --- identity ----------------------------------------------------------------------

test("a chapter is the address without its fragment or tracking parameters", () => {
  assert.equal(
    store.chapterIdFor("https://example.com/c/1?utm_source=x&page=2&fbclid=abc#panel-3"),
    "https://example.com/c/1?page=2",
  );
  assert.equal(store.chapterIdFor("https://example.com/c/1?UTM_Medium=x&gclid=1"), "https://example.com/c/1");
});

test("parameter order does not make a different chapter", () => {
  assert.equal(
    store.chapterIdFor("https://example.com/read?b=2&a=1"),
    store.chapterIdFor("https://example.com/read?a=1&b=2"),
  );
});

test("parameters that may select the chapter are kept", () => {
  assert.notEqual(
    store.chapterIdFor("https://example.com/read?chapter=1"),
    store.chapterIdFor("https://example.com/read?chapter=2"),
  );
  assert.equal(store.chapterIdFor("https://example.com/read?ref=7"), "https://example.com/read?ref=7");
});

test("only web pages are chapters, and credentials never become part of one", () => {
  for (const href of ["file:///c/x.html", "chrome://extensions", "about:blank", "", null, "nonsense"]) {
    assert.equal(store.chapterIdFor(href), null, String(href));
  }
  assert.equal(store.chapterIdFor("https://user:pw@example.com/a"), "https://example.com/a");
});

test("images are identified by their absolute web address", () => {
  const base = "https://example.com/c/1/index.html";
  assert.equal(store.imageIdFor("p1.png", base), "https://example.com/c/1/p1.png");
  assert.equal(store.imageIdFor("https://cdn.example.net/p1.png#x", base), "https://cdn.example.net/p1.png");
  assert.equal(store.imageIdFor("data:image/png;base64,AAAA", base), null);
  assert.equal(store.imageIdFor("blob:https://example.com/1234", base), null);
  assert.equal(store.imageIdFor("", base), null);
  assert.equal(store.imageIdFor(`https://example.com/${"a".repeat(3000)}`, base), null);
});

// --- the record --------------------------------------------------------------------

test("images are stored in page order with their outcomes, and no translations", async () => {
  const storage = memoryStorage();
  const chapter = tracker(storage);
  await chapter.load();
  chapter.see("https://e.com/2.png", 1);
  chapter.see("https://e.com/1.png", 0);
  chapter.mark("https://e.com/1.png", STATUS.DONE, V);
  chapter.mark("https://e.com/2.png", STATUS.FAILED, V);
  chapter.reached(1);
  await chapter.idle();

  const record = storage.data[chapter.key];
  assert.equal(record.id, "https://example.com/c/1");
  assert.equal(record.title, "Chapter 1");
  assert.equal(record.furthest, 1);
  assert.deepEqual(
    record.images.map((image) => [image.src, image.status]),
    [["https://e.com/1.png", "done"], ["https://e.com/2.png", "failed"]],
  );
  for (const image of record.images) {
    assert.deepEqual(Object.keys(image).sort(), ["position", "src", "status", "variant"]);
  }
});

test("a reload sees what the earlier visit left", async () => {
  const storage = memoryStorage();
  const first = tracker(storage);
  await first.load();
  first.see("https://e.com/1.png", 0);
  first.see("https://e.com/2.png", 1);
  first.mark("https://e.com/1.png", STATUS.DONE, V);
  first.reached(1);
  await first.idle();

  const second = tracker(storage);
  second.see("https://e.com/1.png", 0); // discovered before storage answered
  await second.load();
  assert.equal(second.statusOf("https://e.com/1.png", V), "done", "seeing it again does not reset it");
  assert.equal(second.doneEarlier("https://e.com/1.png", V), true);
  assert.equal(second.doneEarlier("https://e.com/2.png", V), false);
  assert.equal(second.summary(V).furthest, 1);
  await second.idle();
  assert.equal(storage.data[second.key].images.length, 2, "images not seen yet are not lost");
});

test("only what an earlier visit finished counts as done earlier", async () => {
  const storage = memoryStorage();
  const chapter = tracker(storage);
  await chapter.load();
  chapter.see("https://e.com/1.png", 0);
  chapter.mark("https://e.com/1.png", STATUS.DONE, V);
  assert.equal(chapter.doneEarlier("https://e.com/1.png", V), false);
});

test("another language or model set does not count as done", async () => {
  const storage = memoryStorage();
  const first = tracker(storage);
  await first.load();
  first.see("https://e.com/1.png", 0);
  first.mark("https://e.com/1.png", STATUS.DONE, V);
  await first.idle();

  const second = tracker(storage);
  await second.load();
  for (const other of ["ko|accurate", "ja|fast"]) {
    assert.equal(second.doneEarlier("https://e.com/1.png", other), false);
    assert.equal(second.statusOf("https://e.com/1.png", other), "pending");
    assert.equal(second.summary(other).translated, 0);
  }
  assert.equal(second.summary(V).translated, 1);
});

test("progress counts each outcome once", async () => {
  const chapter = tracker(memoryStorage());
  await chapter.load();
  ["a", "b", "c", "d"].forEach((name, index) => chapter.see(`https://e.com/${name}`, index));
  chapter.mark("https://e.com/a", STATUS.DONE, V);
  chapter.mark("https://e.com/b", STATUS.EMPTY, V);
  chapter.mark("https://e.com/c", STATUS.FAILED, V);
  chapter.see("https://e.com/a", 0);
  const summary = chapter.summary(V);
  assert.deepEqual(
    [summary.total, summary.translated, summary.noText, summary.failed],
    [4, 1, 1, 1],
  );
});

test("an outcome for an image never seen is ignored, as is an unknown status", async () => {
  const chapter = tracker(memoryStorage());
  await chapter.load();
  assert.equal(chapter.mark("https://e.com/x", STATUS.DONE, V), false);
  chapter.see("https://e.com/a", 0);
  assert.equal(chapter.mark("https://e.com/a", "brilliant", V), false);
});

test("changes made while a write is in flight are coalesced, and the last state is stored", async () => {
  const storage = memoryStorage();
  const chapter = tracker(storage);
  await chapter.load();
  for (let i = 0; i < 40; i += 1) chapter.see(`https://e.com/${i}`, i);
  chapter.mark("https://e.com/39", STATUS.DONE, V);
  await chapter.idle();
  assert.ok(storage.calls.set <= 3, `${storage.calls.set} writes`);
  assert.equal(storage.data[chapter.key].images.at(-1).status, "done");
});

test("a very long page is capped", async () => {
  const chapter = tracker(memoryStorage());
  await chapter.load();
  for (let i = 0; i < store.MAX_IMAGES + 20; i += 1) chapter.see(`https://e.com/${i}`, i);
  assert.equal(chapter.summary(V).total, store.MAX_IMAGES);
});

test("corrupt stored data is ignored", async () => {
  const id = "https://example.com/c/1";
  for (const junk of [
    "text",
    42,
    { id: "https://other/", images: [] },
    { id, images: "no" },
    { id, images: [null, { src: 5 }, { src: "https://e.com/a", status: "??" }], furthest: "x" },
  ]) {
    const chapter = tracker(memoryStorage({ [`${store.KEY_PREFIX}${id}`]: junk }), id);
    await chapter.load();
    assert.equal(chapter.summary(V).total, 0);
    assert.equal(chapter.summary(V).furthest, -1);
  }
});

// --- failure, forgetting, eviction --------------------------------------------------

test("storage that cannot be written costs progress and nothing else", async () => {
  const storage = memoryStorage();
  storage.fail("set");
  const chapter = tracker(storage);
  await chapter.load();
  chapter.see("https://e.com/a", 0);
  chapter.mark("https://e.com/a", STATUS.DONE, V);
  await chapter.idle();
  assert.equal(chapter.summary(V).translated, 1);
});

test("storage that cannot be read is never overwritten", async () => {
  const id = "https://example.com/c/1";
  const storage = memoryStorage({ [`${store.KEY_PREFIX}${id}`]: { id, images: [], keep: true } });
  storage.fail("get");
  const chapter = tracker(storage, id);
  await chapter.load();
  chapter.see("https://e.com/a", 0);
  await chapter.idle();
  assert.equal(storage.data[chapter.key].keep, true);
});

test("forgetting a chapter removes it and it is not written back", async () => {
  const storage = memoryStorage();
  const chapter = tracker(storage);
  await chapter.load();
  chapter.see("https://e.com/a", 0);
  await chapter.forget();
  chapter.see("https://e.com/b", 1);
  chapter.mark("https://e.com/a", STATUS.DONE, V);
  await chapter.idle();
  assert.equal(storage.data[chapter.key], undefined);
  assert.equal(chapter.summary(V).forgotten, true);
});

test("only the fifty most recently visited chapters are kept", async () => {
  const initial = { enabled: true, enabledSites: [] };
  for (let i = 0; i < store.MAX_CHAPTERS; i += 1) {
    initial[`${store.KEY_PREFIX}https://e.com/${i}`] = { lastVisited: 100 + i };
  }
  const storage = memoryStorage(initial);
  const chapter = tracker(storage, "https://e.com/new", { now: () => 10_000 });
  await chapter.load();
  chapter.see("https://e.com/a", 0);
  await chapter.idle();

  assert.equal(await store.countChapters(storage), store.MAX_CHAPTERS);
  assert.equal(storage.data[`${store.KEY_PREFIX}https://e.com/0`], undefined, "the oldest went");
  assert.ok(storage.data[chapter.key]);
  assert.equal(storage.data.enabled, true, "settings are untouched");
});

test("clearing all chapter data leaves settings alone", async () => {
  const storage = memoryStorage({
    enabled: false,
    [`${store.KEY_PREFIX}a`]: {},
    [`${store.KEY_PREFIX}b`]: {},
  });
  assert.equal(await store.clearAllChapters(storage), 2);
  assert.deepEqual(storage.data, { enabled: false });
  assert.equal(await store.clearAllChapters(storage), 0);
});

test("a re-signed link is still the same image, but other parameters distinguish images", () => {
  const first = store.imageIdFor("https://cdn.e.com/p.png?page=1&token=aaa&X-Amz-Date=1&Expires=5");
  const second = store.imageIdFor("https://cdn.e.com/p.png?page=1&token=bbb&X-Amz-Date=2&Expires=9");
  assert.equal(first, second);
  assert.equal(first, "https://cdn.e.com/p.png?page=1");
  assert.notEqual(first, store.imageIdFor("https://cdn.e.com/p.png?page=2&token=aaa"));
});

test("a full store drops old chapters so that settings keep saving", async () => {
  const initial = {};
  for (let i = 0; i < 30; i += 1) initial[`${store.KEY_PREFIX}https://e.com/${i}`] = { lastVisited: i };
  const storage = memoryStorage(initial);
  storage.fail("set");
  const chapter = tracker(storage, "https://e.com/new");
  await chapter.load();
  chapter.see("https://e.com/a", 0);
  await chapter.idle();
  assert.equal(await store.countChapters(storage), 10);
  assert.ok(storage.data[`${store.KEY_PREFIX}https://e.com/29`], "the newest are kept");
});
