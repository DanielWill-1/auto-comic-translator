"use strict";

/*
 * C.3 — reading images on real sites from the content script: same-origin images
 * are read by the page, other origins go through the worker, and the failure modes
 * are told apart.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const { createEnvironment } = require("./harness.js");

require("../../extension/lib/error-info.js");
const { describeError, CATEGORY } = globalThis.ACTErrorInfo;

const READER = "https://reader.example";

function textOf(element) {
  return element.textContent || element.childNodes.map(textOf).join("");
}

function pngBase64() {
  return Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
}

async function run(env, image) {
  await env.ready();
  env.lastIntersectionObserver().enter(image);
  await env.flush();
}

test("a same-origin image is read by the page and never asks the worker", async () => {
  const env = createEnvironment({ pageOrigin: READER });
  const image = env.addImage({ src: `${READER}/pages/1.png` });
  await run(env, image);

  assert.equal(env.fetchCalls.length, 1);
  assert.equal(env.fetchCalls[0].url, `${READER}/pages/1.png`);
  assert.equal(env.fetchCalls[0].init.credentials, "same-origin");
  assert.equal(env.workerFetchCalls.length, 0);
  assert.equal(env.translateCalls.length, 1);
});

test("a relative image URL counts as same-origin", async () => {
  const env = createEnvironment({ pageOrigin: READER });
  const image = env.addImage({ src: "/pages/1.png" });
  await run(env, image);
  assert.equal(env.workerFetchCalls.length, 0);
  assert.equal(env.fetchCalls.length, 1);
});

test("data: and blob: images are read by the page, not the worker", async () => {
  for (const src of ["data:image/png;base64,AAAA", "blob:https://reader.example/1234"]) {
    const env = createEnvironment({ pageOrigin: READER });
    const image = env.addImage({ src });
    await run(env, image);
    assert.equal(env.workerFetchCalls.length, 0, src);
    assert.equal(env.fetchCalls.length, 1, src);
  }
});

test("a CDN image is fetched by the worker, not by the page", async () => {
  const env = createEnvironment({
    pageOrigin: READER,
    workerFetch: () => ({ ok: true, imageType: "image/png", imageBase64: pngBase64() }),
  });
  const image = env.addImage({ src: "https://cdn.example/pages/1.png" });
  await run(env, image);

  assert.equal(env.workerFetchCalls.length, 1);
  assert.equal(env.workerFetchCalls[0].type, "ACT_FETCH_IMAGE");
  assert.equal(env.workerFetchCalls[0].url, "https://cdn.example/pages/1.png");
  assert.equal(env.fetchCalls.length, 0, "the page must not try a request that CORS would block");
  assert.equal(env.translateCalls.length, 1);
  const sent = env.translateCalls[0].imageBlob;
  assert.equal(sent.type, "image/png");
  assert.equal(sent.size, 8);
  assert.equal(image.getAttribute("data-act-state"), "translated");
});

test("the worker's bytes are what get translated", async () => {
  const env = createEnvironment({
    pageOrigin: READER,
    workerFetch: () => ({ ok: true, imageType: "image/webp", imageBase64: pngBase64() }),
  });
  const image = env.addImage({ src: "https://cdn.example/a.webp" });
  await run(env, image);
  const buffer = Buffer.from(await env.translateCalls[0].imageBlob.arrayBuffer());
  assert.deepEqual([...buffer], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(env.translateCalls[0].imageBlob.type, "image/webp");
});

test("a CDN the user has not allowed shows the image-server message with a Retry button", async () => {
  const env = createEnvironment({ pageOrigin: READER, workerFetch: () => ({ ok: false, reason: "permission" }) });
  const image = env.addImage({ src: "https://cdn.example/pages/1.png" });
  await run(env, image);

  assert.equal(env.translateCalls.length, 0);
  assert.equal(image.getAttribute("data-act-state"), "error");
  const text = textOf(env.badges()[0]);
  assert.match(text, /Image server not allowed/);
  assert.match(text, /Update image servers/);
  assert.doesNotMatch(text, /cdn\.example/);
  assert.ok(env.badges()[0].childNodes.some((node) => node.tagName === "BUTTON"));
});

test("a forbidden sender is reported the same way as a missing permission", async () => {
  const env = createEnvironment({ pageOrigin: READER, workerFetch: () => ({ ok: false, reason: "forbidden" }) });
  const image = env.addImage({ src: "https://cdn.example/1.png" });
  await run(env, image);
  assert.match(textOf(env.badges()[0]), /Image server not allowed/);
});

test("other worker failures are a plain unreadable-image error", async () => {
  for (const reply of [{ ok: false, reason: "fetch" }, { ok: false, reason: "size" }, null, undefined, {}]) {
    const env = createEnvironment({ pageOrigin: READER, workerFetch: () => reply });
    const image = env.addImage({ src: "https://cdn.example/1.png" });
    await run(env, image);
    assert.match(textOf(env.badges()[0]), /Image can't be read/, JSON.stringify(reply));
  }
});

test("a corrupt worker reply is an unreadable image, not a crash", async () => {
  for (const reply of [
    { ok: true, imageBase64: "%%%not base64%%%" },
    { ok: true, imageBase64: "" },
    { ok: true, imageBase64: 5 },
    { ok: true },
  ]) {
    const env = createEnvironment({ pageOrigin: READER, workerFetch: () => reply });
    const image = env.addImage({ src: "https://cdn.example/1.png" });
    await run(env, image);
    assert.equal(env.translateCalls.length, 0, JSON.stringify(reply));
    assert.equal(image.getAttribute("data-act-state"), "error", JSON.stringify(reply));
  }
});

test("the worker route is also what Alt+Click uses", async () => {
  const env = createEnvironment({
    pageOrigin: READER,
    workerFetch: () => ({ ok: true, imageType: "image/png", imageBase64: pngBase64() }),
  });
  const image = env.addImage({ src: "https://cdn.example/1.png" });
  await env.ready();
  env.altClick(image);
  await env.flush();
  assert.equal(env.workerFetchCalls.length, 1);
  assert.equal(env.translateCalls.length, 1);
});

test("a failed CDN image can be retried after the user allows the server", async () => {
  let allowed = false;
  const env = createEnvironment({
    pageOrigin: READER,
    workerFetch: () =>
      allowed
        ? { ok: true, imageType: "image/png", imageBase64: pngBase64() }
        : { ok: false, reason: "permission" },
  });
  const image = env.addImage({ src: "https://cdn.example/1.png" });
  await run(env, image);
  assert.equal(image.getAttribute("data-act-state"), "error");

  allowed = true;
  const retry = env.badges()[0].childNodes.find((node) => node.tagName === "BUTTON");
  retry.dispatch("click", { preventDefault() {}, stopPropagation() {} });
  await env.flush();
  assert.equal(image.getAttribute("data-act-state"), "translated");
});

test("the fixture keeps working exactly as before", async () => {
  const env = createEnvironment();
  const image = env.addImage();
  await run(env, image);
  assert.equal(env.fetchCalls[0].url, "http://127.0.0.1:8080/comic-page.png");
  assert.equal(env.workerFetchCalls.length, 0);
  assert.equal(env.translateCalls.length, 1);
});

// --- error category ----------------------------------------------------------------

test("image-origin is its own category and never leaks text", () => {
  const info = describeError({ kind: "image-origin", message: "https://cdn.example/secret.png" });
  assert.equal(info.category, CATEGORY.IMAGE_SERVER);
  assert.equal(info.retryable, true);
  assert.equal(info.offline, false);
  assert.doesNotMatch(`${info.title} ${info.message}`, /cdn\.example|secret/);
});
