"use strict";

/*
 * Phase 3.7 — content-script reliability: backend offline pause/resume, error
 * badges with Retry, the no-text badge, the feed placeholder for failed images,
 * the Developer-mode gate, and the page status the popup reads.
 *
 * Runs the real extension/content.js with the real queue, badge, and error
 * modules in the DOM harness. The translation client is stubbed.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const { createEnvironment, successResult } = require("./harness.js");

function textOf(element) {
  return element.textContent || element.childNodes.map(textOf).join("");
}

function emptyResult() {
  const result = successResult();
  result.payload.regions = [];
  return result;
}

async function nearViewport(env, image) {
  await env.ready();
  env.lastIntersectionObserver().enter(image);
  await env.flush();
}

// --- backend offline --------------------------------------------------------

test("an offline backend pauses the queue instead of failing the image", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "offline");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);

  assert.equal(env.pageStatus().paused, true);
  assert.deepEqual(env.pageStatus().counts, { queued: 1, processing: 0, success: 0, error: 0 });
  assert.equal(image.getAttribute("data-act-state"), "queued", "not shown as failed");
  assert.deepEqual(env.badgeKinds(), ["paused"]);
  assert.match(textOf(env.badges()[0]), /Waiting for backend/);
  assert.equal(env.translateCalls.length, 1);
  assert.equal(env.pendingTimers().length, 1, "a recovery poll is scheduled");
  assert.equal(env.pendingTimers()[0], 2000);
});

test("when the backend answers, the queue resumes and the image translates", async () => {
  let online = false;
  const env = createEnvironment({
    translate: (call, makeError) => {
      if (!online) throw makeError("backend-network", "offline");
      return successResult();
    },
    health: () => online,
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.pageStatus().paused, true);

  // Still offline: the poll fails, backs off, and nothing is retried.
  await env.runTimer(2000);
  assert.equal(env.healthCalls.length, 1);
  assert.equal(env.translateCalls.length, 1);
  assert.deepEqual(env.pendingTimers(), [4000]);

  // The backend comes back.
  online = true;
  await env.runTimer(4000);
  await env.flush();

  assert.equal(env.healthCalls.length, 2);
  assert.equal(env.translateCalls.length, 2);
  assert.equal(env.pageStatus().paused, false);
  assert.deepEqual(env.pageStatus().counts, { queued: 0, processing: 0, success: 1, error: 0 });
  assert.equal(image.getAttribute("data-act-state"), "translated");
  assert.equal(env.badges().length, 0, "no badge once it has translated");
  assert.equal(env.overlayRegions().length, 1);
});

test("the poll delay doubles up to a cap", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "offline");
    },
    health: () => false,
  });
  const image = env.addImage();
  await nearViewport(env, image);

  const delays = [];
  for (let i = 0; i < 7; i += 1) {
    delays.push(env.pendingTimers()[0]);
    await env.runTimer();
  }
  assert.deepEqual(delays, [2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test("a backend that answers /health but cannot translate does not cause a tight loop", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "blocked");
    },
    health: () => true,
  });
  const image = env.addImage();
  await nearViewport(env, image);

  const delays = [];
  for (let i = 0; i < 4; i += 1) {
    delays.push(env.pendingTimers()[0]);
    await env.runTimer();
  }
  // Each resume that fails again waits longer; the delay only resets after a
  // translation actually completes.
  assert.deepEqual(delays, [2000, 4000, 8000, 16000]);
});

test("a completed translation resets the poll delay", async () => {
  let online = false;
  let failuresLeft = 2;
  const env = createEnvironment({
    translate: (call, makeError) => {
      if (!online && failuresLeft > 0) {
        failuresLeft -= 1;
        throw makeError("backend-network", "offline");
      }
      return successResult();
    },
    health: () => online,
  });
  const first = env.addImage();
  const second = env.addImage({ src: "http://127.0.0.1:8080/second.png" });
  await env.ready();
  env.lastIntersectionObserver().enter(first);
  await env.flush();
  await env.runTimer(2000); // still offline -> 4000
  assert.deepEqual(env.pendingTimers(), [4000]);

  online = true;
  await env.runTimer(4000);
  await env.flush();
  assert.equal(env.pageStatus().counts.success, 1);

  // A later outage starts again from the minimum delay.
  online = false;
  failuresLeft = 1;
  env.lastIntersectionObserver().enter(second);
  await env.flush();
  assert.deepEqual(env.pendingTimers(), [2000]);
});

test("images queued while paused show the waiting badge and wait their turn", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "offline");
    },
  });
  const first = env.addImage();
  const second = env.addImage({ src: "http://127.0.0.1:8080/second.png" });
  await env.ready();
  const observer = env.lastIntersectionObserver();
  observer.enter(first);
  await env.flush();
  observer.enter(second);
  await env.flush();

  assert.equal(env.translateCalls.length, 1, "the second image must not start while paused");
  assert.deepEqual(env.badgeKinds(), ["paused", "paused"]);
  assert.equal(env.pageStatus().counts.queued, 2);
  assert.equal(env.pendingTimers().length, 1, "still one recovery poll, not one per image");
});

test("a timeout fails the image and does not pause the queue", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("timeout", "slow");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);

  assert.equal(env.pageStatus().paused, false);
  assert.equal(env.pageStatus().counts.error, 1);
  assert.deepEqual(env.badgeKinds(), ["failed"]);
  assert.match(textOf(env.badges()[0]), /Timed out/);
  assert.equal(env.pendingTimers().length, 0);
});

test("disabling the translator clears the pause, the poll, and every badge", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "offline");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.pendingTimers().length, 1);

  env.changeSetting("enabled", false);
  await env.flush();

  assert.equal(env.pendingTimers().length, 0);
  assert.equal(env.badges().length, 0);
  assert.equal(env.pageStatus().paused, false);
  assert.equal(env.pageStatus().enabled, false);
});

test("a poll that fires after the translator was disabled does nothing", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-network", "offline");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  env.changeSetting("enabled", false);
  await env.flush();
  assert.equal(env.healthCalls.length, 0);
});

// --- failure badges and Retry -------------------------------------------------

test("a failed image shows a category badge with a working Retry button", async () => {
  let fail = true;
  const env = createEnvironment({
    translate: (call, makeError) => {
      if (fail) throw makeError("backend-api", "raw backend text", null, { status: 500, code: "INTERNAL" });
      return successResult();
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);

  assert.equal(image.getAttribute("data-act-state"), "error");
  const [badge] = env.badges();
  assert.equal(badge.dataset.actBadgeKind, "failed");
  assert.match(textOf(badge), /Backend error/);
  assert.doesNotMatch(textOf(badge), /raw backend text|500|INTERNAL/);

  fail = false;
  const retry = badge.childNodes.find((node) => node.tagName === "BUTTON");
  assert.ok(retry);
  retry.dispatch("click", { preventDefault() {}, stopPropagation() {} });
  await env.flush();

  assert.equal(env.translateCalls.length, 2);
  assert.equal(image.getAttribute("data-act-state"), "translated");
  assert.equal(env.badges().length, 0);
});

test("OCR-not-installed errors name the language and never show backend text", async () => {
  const env = createEnvironment({
    storage: { sourceLanguage: "ko" },
    translate: (call, makeError) => {
      throw makeError("backend-api", "Backend returned HTTP 503 (OCR_READERS_UNAVAILABLE): C:\\models", null, {
        status: 503,
        code: "OCR_READERS_UNAVAILABLE",
      });
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);

  const text = textOf(env.badges()[0]);
  assert.match(text, /OCR language not installed/);
  assert.match(text, /Korean/);
  assert.doesNotMatch(text, /C:\\|503|OCR_READERS_UNAVAILABLE/);
});

test("a configuration error offers no Retry button", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("configuration", "bad settings");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(
    env.badges()[0].childNodes.some((node) => node.tagName === "BUTTON"),
    false,
  );
});

test("Alt+Click on a failed image retries it and lifts a pause", async () => {
  let online = false;
  const env = createEnvironment({
    translate: (call, makeError) => {
      if (!online) throw makeError("backend-network", "offline");
      return successResult();
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.pageStatus().paused, true);

  online = true;
  env.altClick(image);
  await env.flush();
  assert.equal(env.pageStatus().paused, false);
  assert.equal(image.getAttribute("data-act-state"), "translated");
});

test("the Retry button is removed with the image", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("timeout", "slow");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.badges().length, 1);

  image.remove();
  env.lastMutationObserver().trigger([
    { type: "childList", addedNodes: [], removedNodes: [image], target: env.document.body },
  ]);
  await env.flush();
  assert.equal(env.badges().length, 0);
});

// --- feed placeholder (pre-existing bug) ---------------------------------------

test("a failed image leaves a compact placeholder in the feed", async () => {
  const env = createEnvironment({
    translate: (call, makeError) => {
      throw makeError("backend-api", "boom", null, { status: 500, code: "X" });
    },
  });
  const image = env.addImage();
  await env.ready();
  env.clickFeedToggle();
  env.lastIntersectionObserver().enter(image);
  await env.flush();

  const entries = env.feedEntries();
  assert.equal(entries.length, 1, "the failed image must still occupy its place in reading order");
  assert.match(textOf(entries[0]), /Translation unavailable/);
  assert.doesNotMatch(textOf(entries[0]), /boom|500/);
});

// --- no text found -------------------------------------------------------------

test("an image with no text shows a badge that clears itself", async () => {
  const env = createEnvironment({ translate: () => emptyResult() });
  const image = env.addImage();
  await nearViewport(env, image);

  assert.deepEqual(env.badgeKinds(), ["empty"]);
  assert.match(textOf(env.badges()[0]), /No text found/);
  assert.equal(image.getAttribute("data-act-state"), "translated");

  await env.runTimer(4000);
  assert.equal(env.badges().length, 0);
});

test("an image with text shows no completion badge", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.badges().length, 0);
});

test("a processing badge appears while the request is in flight", async () => {
  let release;
  const env = createEnvironment({
    translate: () =>
      new Promise((resolve) => {
        release = () => resolve(successResult());
      }),
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.deepEqual(env.badgeKinds(), ["processing"]);
  assert.match(textOf(env.badges()[0]), /Translating/);

  release();
  await env.flush();
  assert.equal(env.badges().length, 0);
});

// --- Developer mode -------------------------------------------------------------

test("with Developer mode off there is no debug card and no page marker", async () => {
  const env = createEnvironment({ storage: { debugMode: false } });
  const image = env.addImage();
  await nearViewport(env, image);

  assert.equal(env.cards().length, 0);
  assert.equal(env.document.documentElement.getAttribute("data-act-debug"), null);
  assert.equal(image.getAttribute("data-act-state"), "translated", "translation itself is unaffected");
  assert.equal(env.overlayRegions().length, 1);
});

test("with Developer mode off failures still reach the badge, not a card", async () => {
  const env = createEnvironment({
    storage: { debugMode: false },
    translate: (call, makeError) => {
      throw makeError("timeout", "slow");
    },
  });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.cards().length, 0);
  assert.deepEqual(env.badgeKinds(), ["failed"]);
});

test("turning Developer mode on marks the page and shows the card", async () => {
  const env = createEnvironment({ storage: { debugMode: false } });
  await env.ready();
  env.changeSetting("debugMode", true);
  assert.equal(env.document.documentElement.getAttribute("data-act-debug"), "true");

  const image = env.addImage();
  env.lastMutationObserver().trigger([{ type: "childList", addedNodes: [image], removedNodes: [] }]);
  await env.flush();
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  assert.equal(env.cards().length, 1);
});

test("turning Developer mode off removes existing cards and the marker", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.cards().length, 1);

  env.changeSetting("debugMode", false);
  assert.equal(env.cards().length, 0);
  assert.equal(env.document.documentElement.getAttribute("data-act-debug"), null);
});

// --- page status for the popup ---------------------------------------------------

test("the popup can read this page's queue counts", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await nearViewport(env, image);

  assert.deepEqual(env.pageStatus(), {
    ok: true,
    enabled: true,
    paused: false,
    counts: { queued: 0, processing: 0, success: 1, error: 0 },
    chapter: { total: 1, translated: 1, failed: 0, noText: 0, furthest: 0, forgotten: false },
  });
});

test("only this extension may ask for the page status", async () => {
  const env = createEnvironment();
  await env.ready();
  assert.equal(env.pageStatus({ id: "some-other-extension" }), undefined);
  assert.equal(env.pageStatus({}), undefined);
});

test("status before any image is queued is all zeros", async () => {
  const env = createEnvironment();
  await env.ready();
  assert.deepEqual(env.pageStatus().counts, { queued: 0, processing: 0, success: 0, error: 0 });
});

// --- hidden images (C.6) --------------------------------------------------------

test("an image hidden before its turn is skipped without a backend request", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await env.ready();

  image.style.display = "none";
  env.lastIntersectionObserver().enter(image);
  await env.flush();

  assert.equal(env.translateCalls.length, 0);
  assert.equal(env.fetchCalls.length, 0);
  assert.equal(env.pageStatus().counts.queued, 0);
  assert.equal(env.badges().length, 0);
});

test("a hidden image is translated once it is visible and near the viewport again", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await env.ready();

  image.style.display = "none";
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  assert.equal(env.translateCalls.length, 0);

  image.style.display = "block";
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  assert.equal(env.translateCalls.length, 1);
  assert.equal(image.getAttribute("data-act-state"), "translated");
});

test("an image that goes invisible while waiting in the queue is skipped, not failed", async () => {
  let release;
  const env = createEnvironment({
    translate: () => new Promise((resolve) => { release = () => resolve(successResult()); }),
  });
  const first = env.addImage();
  const second = env.addImage({ src: "http://127.0.0.1:8080/second.png" });
  await env.ready();
  const observer = env.lastIntersectionObserver();
  observer.enter(first);
  observer.enter(second);
  await env.flush();
  assert.equal(env.translateCalls.length, 1);

  second.style.visibility = "hidden";
  release();
  await env.flush();
  await env.flush();

  assert.equal(env.translateCalls.length, 1, "the hidden second image never reached the backend");
  assert.deepEqual(env.pageStatus().counts, { queued: 0, processing: 0, success: 1, error: 0 });
});

// --- Fast mode ---------------------------------------------------------------------------

test("translations ask for the accurate OCR profile unless Fast mode is on", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.translateCalls[0].ocrProfile, "accurate");
});

test("with Fast mode saved on, translations ask for the fast profile", async () => {
  const env = createEnvironment({ storage: { fastMode: true } });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.translateCalls[0].ocrProfile, "fast");
});

test("switching Fast mode applies from the next image without discarding results", async () => {
  const env = createEnvironment();
  const first = env.addImage();
  const second = env.addImage({ src: "http://127.0.0.1:8080/second.png" });
  await env.ready();
  const observer = env.lastIntersectionObserver();
  observer.enter(first);
  await env.flush();
  assert.equal(env.translateCalls[0].ocrProfile, "accurate");

  env.changeSetting("fastMode", true);
  observer.enter(second);
  await env.flush();
  assert.equal(env.translateCalls[1].ocrProfile, "fast");
  assert.equal(env.translateCalls.length, 2, "the first image is not retranslated");
  assert.equal(env.pageStatus().counts.success, 2);

  env.changeSetting("fastMode", false);
  assert.equal(env.translateCalls.length, 2);
});

test("a corrupted Fast mode value in storage means accurate", async () => {
  const env = createEnvironment({ storage: { fastMode: "yes" } });
  const image = env.addImage();
  await nearViewport(env, image);
  assert.equal(env.translateCalls[0].ocrProfile, "accurate");
});

// --- injected twice (enabling or updating a site on an open tab) -----------------------

test("injecting the content script again into the same page changes nothing", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const env = createEnvironment();
  const image = env.addImage();
  await env.ready();
  const observersBefore = env.sandbox.MutationObserver.instances.length;

  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "extension", "content.js"),
    "utf8",
  );
  vm.runInContext(source, env.sandbox, { filename: "content.js (second injection)" });
  vm.runInContext(source, env.sandbox, { filename: "content.js (third injection)" });
  await env.flush();

  assert.equal(
    env.sandbox.MutationObserver.instances.length,
    observersBefore,
    "a second copy must not start a second observer",
  );
  env.lastIntersectionObserver().enter(image);
  await env.flush();
  assert.equal(env.translateCalls.length, 1, "the image must be sent once, not once per copy");
  assert.equal(env.pageStatus().counts.success, 1);
});
