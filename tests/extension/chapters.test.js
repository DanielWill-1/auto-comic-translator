"use strict";

/*
 * Phase 4.4 in the content script: priorities, reading ahead, resuming a chapter, and
 * the popup's chapter messages.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

require("../../extension/lib/translation-queue.js");
require("../../extension/lib/chapter-store.js");

const { createEnvironment } = require("./harness.js");

const { createTranslationQueue } = globalThis.ACTTranslationQueue;
const KEY = "actChapter:http://127.0.0.1:8080/reader.html";
const VARIANT = "ja|accurate";
const page = (n) => `http://127.0.0.1:8080/p${n}.png`;

const settle = async (env, times = 4) => {
  for (let i = 0; i < times; i += 1) await env.flush();
};

// Translations that finish only when the test says so, so the order of starts is visible.
function manual() {
  const waiting = [];
  const started = [];
  return {
    started,
    translate: (call) =>
      new Promise((resolve, reject) => {
        waiting.push({ resolve, reject, call });
        started.push(call);
      }),
    finish(payloadExtra = {}) {
      const next = waiting.shift();
      next.resolve({
        payload: {
          api_version: "1",
          source_language: "ja",
          target_language: "en",
          image: { width: 436, height: 654 },
          regions: [
            {
              original_text: "a",
              translated_text: "b",
              translation_status: "ok",
              bbox: { x1: 1, y1: 1, x2: 50, y2: 50 },
            },
          ],
          ...payloadExtra,
        },
        requestId: "r",
      });
    },
    count: () => waiting.length,
  };
}

// Fetched URLs, in order: which image each request was for.
const fetched = (env) => env.fetchCalls.map((call) => String(call.url).split("/").pop());

function record(images, extra = {}) {
  return {
    v: 1,
    id: "http://127.0.0.1:8080/reader.html",
    title: "",
    lastVisited: 1,
    furthest: 0,
    images: images.map(([n, status, variant = VARIANT], position) => ({
      src: page(n),
      status,
      variant,
      position,
    })),
    ...extra,
  };
}

async function openPages(env, count) {
  const images = [];
  for (let n = 1; n <= count; n += 1) images.push(env.addImage({ src: page(n) }));
  await settle(env);
  return images;
}

// --- queue priorities ----------------------------------------------------------------

function queueWithLog() {
  const order = [];
  const gates = [];
  const queue = createTranslationQueue({
    runTask: (item) =>
      new Promise((resolve) => {
        order.push(item.name);
        gates.push(resolve);
      }),
  });
  const next = async () => {
    gates.shift()?.("ok");
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { queue, order, next };
}

const items = (...names) => names.map((name) => ({ name }));

test("visible work runs before resumed work, which runs before reading ahead", async () => {
  const { queue, order, next } = queueWithLog();
  const [busy, ahead, resume, visible, visible2] = items("busy", "ahead", "resume", "visible", "visible2");
  queue.enqueue(busy);
  queue.enqueue(ahead, { priority: "ahead" });
  queue.enqueue(resume, { priority: "resume" });
  queue.enqueue(visible);
  queue.enqueue(visible2);
  for (let i = 0; i < 5; i += 1) await next();
  assert.deepEqual(order, ["busy", "visible", "visible2", "resume", "ahead"]);
});

test("an image the reader reaches moves ahead of other waiting work", async () => {
  const { queue, order, next } = queueWithLog();
  const [busy, a, b] = items("busy", "a", "b");
  queue.enqueue(busy);
  queue.enqueue(a, { priority: "ahead" });
  queue.enqueue(b, { priority: "ahead" });
  queue.enqueue(b); // now visible
  queue.enqueue(a, { priority: "ahead" }); // asking again changes nothing
  for (let i = 0; i < 3; i += 1) await next();
  assert.deepEqual(order, ["busy", "b", "a"]);
});

test("asking at a lower priority never demotes", async () => {
  const { queue, order, next } = queueWithLog();
  const [busy, a, b] = items("busy", "a", "b");
  queue.enqueue(busy);
  queue.enqueue(a);
  queue.enqueue(b);
  queue.enqueue(a, { priority: "ahead" });
  for (let i = 0; i < 3; i += 1) await next();
  assert.deepEqual(order, ["busy", "a", "b"]);
});

test("waiting work of one priority can be dropped, sparing running and kept images", async () => {
  const { queue } = queueWithLog();
  const [busy, a, b, c] = items("busy", "a", "b", "c");
  queue.enqueue(busy, { priority: "ahead" });
  queue.enqueue(a, { priority: "ahead" });
  queue.enqueue(b, { priority: "ahead" });
  queue.enqueue(c);
  assert.equal(queue.cancelPriority("ahead", [b]), 1);
  assert.equal(queue.stateOf(busy), "processing");
  assert.deepEqual(queue.pendingImages().map((i) => i.name), ["c", "b"]);
});

// --- reading ahead ---------------------------------------------------------------------

test("the pages after the one being read are translated in advance, in order", async () => {
  const gate = manual();
  const env = createEnvironment({ storage: { translateAhead: 2 }, translate: gate.translate });
  const images = await openPages(env, 5);
  env.lastIntersectionObserver().enter(images[0]);
  await settle(env);
  while (gate.count()) {
    gate.finish();
    await settle(env);
  }
  assert.deepEqual(fetched(env), ["p1.png", "p2.png", "p3.png"]);
});

test("a page the reader can see is never kept waiting behind pages read ahead", async () => {
  const gate = manual();
  const env = createEnvironment({ storage: { translateAhead: 2 }, translate: gate.translate });
  const images = await openPages(env, 8);
  const observer = env.lastIntersectionObserver();
  observer.enter(images[0]); // p1 starts, p2 and p3 wait
  await settle(env);
  observer.enter(images[5]); // the reader jumps to p6
  await settle(env);
  while (gate.count()) {
    gate.finish();
    await settle(env);
  }
  // p6 goes next, p2 and p3 are no longer wanted, then p7 and p8.
  assert.deepEqual(fetched(env), ["p1.png", "p6.png", "p7.png", "p8.png"]);
});

test("with reading ahead off only the images near the viewport are translated", async () => {
  const env = createEnvironment({ storage: { translateAhead: 0 } });
  const images = await openPages(env, 4);
  env.lastIntersectionObserver().enter(images[0]);
  await settle(env);
  assert.deepEqual(fetched(env), ["p1.png"]);
});

test("reading ahead can be switched off and on while reading", async () => {
  const gate = manual();
  const env = createEnvironment({ storage: { translateAhead: 2 }, translate: gate.translate });
  const images = await openPages(env, 4);
  env.lastIntersectionObserver().enter(images[0]);
  await settle(env);
  env.changeSetting("translateAhead", 0);
  gate.finish();
  await settle(env);
  assert.deepEqual(fetched(env), ["p1.png"]);
  env.changeSetting("translateAhead", 1);
  await settle(env);
  assert.deepEqual(fetched(env), ["p1.png", "p2.png"]);
});

test("an image that loads just after the reader's page is read ahead too", async () => {
  const env = createEnvironment({ storage: { translateAhead: 2 } });
  const [first] = await openPages(env, 1);
  env.lastIntersectionObserver().enter(first);
  await settle(env);
  const later = env.addImage({ src: page(2) });
  env.lastMutationObserver().trigger([{ type: "childList", addedNodes: [later] }]);
  await settle(env);
  assert.deepEqual(fetched(env), ["p1.png", "p2.png"]);
});

// --- the record ---------------------------------------------------------------------------

test("what was translated, found empty and failed is recorded for the chapter", async () => {
  const env = createEnvironment({
    translate: async (call, makeError) => {
      const name = env.fetchCalls.at(-1).url.split("/").pop();
      if (name === "p3.png") throw makeError("backend-api", "boom");
      const regions =
        name === "p2.png"
          ? []
          : [{ original_text: "a", translated_text: "b", translation_status: "ok", bbox: { x1: 1, y1: 1, x2: 9, y2: 9 } }];
      return { payload: { api_version: "1", image: { width: 436, height: 654 }, regions }, requestId: "r" };
    },
  });
  const images = await openPages(env, 3);
  for (const image of images) {
    env.lastIntersectionObserver().enter(image);
    await settle(env);
  }
  const [saved] = env.chapterRecords();
  assert.deepEqual(saved.images.map((i) => i.status), ["done", "no-text", "failed"]);
  assert.equal(saved.furthest, 2);
  assert.ok(!JSON.stringify(saved).includes("original_text"), "no translations are stored");
  assert.deepEqual(env.pageStatus().chapter, {
    total: 3, translated: 1, noText: 1, failed: 1, furthest: 2, forgotten: false,
  });
});

test("with Remember chapters off nothing is stored and the status has no chapter", async () => {
  const env = createEnvironment({ storage: { rememberChapters: false } });
  const [image] = await openPages(env, 1);
  env.lastIntersectionObserver().enter(image);
  await settle(env);
  assert.deepEqual(env.chapterRecords(), []);
  assert.equal(env.pageStatus().chapter, undefined);
});

test("broken storage does not stop translation", async () => {
  const env = createEnvironment({ brokenStorage: true });
  const [image] = await openPages(env, 1);
  env.lastIntersectionObserver().enter(image);
  await settle(env);
  assert.equal(env.overlays().length, 1);
  assert.equal(env.pageStatus().counts.success, 1);
});

// --- resuming --------------------------------------------------------------------------------

test("a reload brings back finished pages without waiting for a scroll", async () => {
  const env = createEnvironment({
    storage: { [KEY]: record([[1, "done"], [2, "failed"], [3, "done"], [4, "pending"]]) },
  });
  await openPages(env, 4);
  await settle(env, 8);
  assert.deepEqual(fetched(env), ["p1.png", "p3.png"]);
  assert.equal(env.overlays().length, 2);
});

test("pages finished with another language are not resumed", async () => {
  const env = createEnvironment({ storage: { [KEY]: record([[1, "done", "ko|accurate"]]) } });
  await openPages(env, 1);
  await settle(env);
  assert.deepEqual(fetched(env), []);
});

test("a visible page is translated before the remaining resumed pages", async () => {
  const gate = manual();
  const env = createEnvironment({
    storage: { [KEY]: record([[1, "done"], [2, "done"], [3, "pending"]]) },
    translate: gate.translate,
  });
  const images = await openPages(env, 3);
  env.lastIntersectionObserver().enter(images[2]);
  await settle(env);
  while (gate.count()) {
    gate.finish({ cache: { hit: true } });
    await settle(env);
  }
  assert.deepEqual(fetched(env), ["p1.png", "p3.png", "p2.png"]);
});

test("resuming stops as soon as the backend no longer has a page cached", async () => {
  const gate = manual();
  const env = createEnvironment({
    storage: { [KEY]: record([[1, "done"], [2, "done"], [3, "done"], [4, "done"]]) },
    translate: gate.translate,
  });
  await openPages(env, 4);
  gate.finish({ cache: { hit: false } });
  await settle(env);
  while (gate.count()) {
    gate.finish({ cache: { hit: false } });
    await settle(env);
  }
  // p2 may already have started when p1's answer arrived; nothing after it does.
  assert.ok(fetched(env).length <= 2, fetched(env).join(","));
  assert.equal(env.pageStatus().counts.queued, 0);
});

test("resumed pages are not requested while Remember chapters is off", async () => {
  const env = createEnvironment({
    storage: { rememberChapters: false, [KEY]: record([[1, "done"]]) },
  });
  await openPages(env, 1);
  await settle(env);
  assert.deepEqual(fetched(env), []);
});

// --- popup messages -----------------------------------------------------------------------------

test("retry failed asks again for failed pages only, from this visit or an earlier one", async () => {
  let broken = true;
  const env = createEnvironment({
    storage: { [KEY]: record([[1, "failed"], [2, "pending"], [3, "pending"]]) },
    translate: async (call, makeError) => {
      if (broken) throw makeError("backend-api", "boom");
      return { payload: { api_version: "1", image: { width: 436, height: 654 }, regions: [] }, requestId: "r" };
    },
  });
  const images = await openPages(env, 3);
  env.lastIntersectionObserver().enter(images[1]);
  await settle(env);
  broken = false;
  env.fetchCalls.length = 0;
  const reply = await env.message({ type: "ACT_RETRY_FAILED" });
  await settle(env, 8);
  assert.deepEqual(reply, { ok: true, retried: 2 });
  assert.deepEqual(fetched(env).sort(), ["p1.png", "p2.png"]);
  assert.equal(env.pageStatus().chapter.failed, 0);
});

test("forget this chapter removes the record and it stays gone for this page view", async () => {
  const env = createEnvironment();
  const images = await openPages(env, 2);
  env.lastIntersectionObserver().enter(images[0]);
  await settle(env);
  assert.equal(env.chapterRecords().length, 1);
  assert.deepEqual(await env.message({ type: "ACT_FORGET_CHAPTER" }), { ok: true });
  env.lastIntersectionObserver().enter(images[1]);
  await settle(env);
  assert.deepEqual(env.chapterRecords(), []);
  assert.equal(env.pageStatus().chapter.forgotten, true);
  assert.equal(env.pageStatus().counts.success, 2, "translation goes on");
});

test("clearing all chapter data elsewhere is not undone by this page", async () => {
  const env = createEnvironment();
  const images = await openPages(env, 2);
  env.lastIntersectionObserver().enter(images[0]);
  await settle(env);
  await env.storageArea.remove([KEY]);
  env.lastIntersectionObserver().enter(images[1]);
  await settle(env);
  assert.deepEqual(env.chapterRecords(), []);
});

test("messages from anything but this extension are ignored", async () => {
  const env = createEnvironment();
  await openPages(env, 1);
  for (const type of ["ACT_RETRY_FAILED", "ACT_FORGET_CHAPTER", "ACT_GET_PAGE_STATUS"]) {
    assert.equal(await env.message({ type }, { id: "someone-else" }), undefined);
  }
});

test("a reader that changes address without reloading starts a new chapter", async () => {
  const env = createEnvironment();
  const [first] = await openPages(env, 1);
  env.lastIntersectionObserver().enter(first);
  await settle(env);
  env.sandbox.location.href = "http://127.0.0.1:8080/chapter-2.html";
  const next = env.addImage({ src: page(9) });
  env.lastMutationObserver().trigger([{ type: "childList", addedNodes: [next], removedNodes: [first] }]);
  first.remove();
  await settle(env);
  env.lastIntersectionObserver().enter(next);
  await settle(env);
  const ids = env.chapterRecords().map((r) => r.id).sort();
  assert.deepEqual(ids, ["http://127.0.0.1:8080/chapter-2.html", "http://127.0.0.1:8080/reader.html"]);
});
