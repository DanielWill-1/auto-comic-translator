"use strict";

/*
 * Phase 3.7 — per-image status badge.
 */

const test = require("node:test");
const assert = require("node:assert/strict");

const { createBadgeEnvironment } = require("./harness.js");

function textOf(element) {
  return element.textContent || element.childNodes.map(textOf).join("");
}

test("a processing badge sits in the top-right of the drawn image", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage({ left: 100, top: 40, renderedWidth: 500, renderedHeight: 900 });

  assert.equal(env.badges.show(image, { kind: "processing", title: "Translating…" }), true);

  const [badge] = env.badgeElements();
  assert.equal(badge.dataset.actBadgeKind, "processing");
  assert.equal(textOf(badge), "Translating…");
  // right edge: 100 + 500 - 8 = 592; top: 40 + 8 = 48 (body origin is 0,0 here)
  assert.equal(badge.style.left, "592px");
  assert.equal(badge.style.top, "48px");
  assert.equal(env.badges.kindOf(image), "processing");
});

test("the badge is an accessible live region", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  const [badge] = env.badgeElements();
  assert.equal(badge.getAttribute("role"), "status");
  assert.equal(badge.getAttribute("aria-live"), "polite");
  assert.notEqual(env.layers()[0].getAttribute("aria-hidden"), "true");
});

test("the layer is inserted right after the image and never touches the image", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  const siblings = image.parentNode.childNodes;
  assert.equal(siblings[siblings.indexOf(image) + 1], env.layers()[0]);
});

test("a failed badge with a retryable error offers a Retry button", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, {
    kind: "failed",
    title: "Backend offline",
    message: "Start the translator.",
    retryable: true,
  });

  const [badge] = env.badgeElements();
  assert.match(textOf(badge), /Backend offline/);
  assert.match(textOf(badge), /Start the translator\./);
  const button = badge.childNodes.find((node) => node.tagName === "BUTTON");
  assert.ok(button, "Retry button present");
  assert.equal(button.type, "button");
  assert.equal(button.getAttribute("aria-label"), "Retry translating this image");
  assert.equal(textOf(button), "Retry");

  let prevented = false;
  let stopped = false;
  button.dispatch("click", {
    preventDefault: () => (prevented = true),
    stopPropagation: () => (stopped = true),
  });
  assert.deepEqual(env.retried, [image]);
  assert.ok(prevented && stopped, "click must not reach the page");
});

test("a failed badge that is not retryable has no Retry button", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "failed", title: "Settings need attention", retryable: false });
  assert.equal(
    env.badgeElements()[0].childNodes.some((node) => node.tagName === "BUTTON"),
    false,
  );
});

test("a paused badge shows its message but no Retry button", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, {
    kind: "paused",
    title: "Waiting for backend",
    message: "Translation resumes by itself.",
    retryable: true,
  });
  const [badge] = env.badgeElements();
  assert.match(textOf(badge), /Waiting for backend/);
  assert.match(textOf(badge), /resumes by itself/);
  assert.equal(badge.childNodes.some((node) => node.tagName === "BUTTON"), false);
});

test("a processing badge never shows a message", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…", message: "ignored" });
  assert.doesNotMatch(textOf(env.badgeElements()[0]), /ignored/);
});

test("the no-text badge clears itself after the transient delay", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "empty", title: "No text found" });
  assert.equal(env.badges.has(image), true);
  assert.equal([...env.timers.values()][0].ms, env.api.TRANSIENT_MS);

  env.runTimers();
  assert.equal(env.badges.has(image), false);
  assert.equal(env.layers().length, 0);
});

test("persistent badges set no timer, and replacing a transient one cancels its timer", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "failed", title: "Failed", retryable: true });
  assert.equal(env.timers.size, 0);

  env.badges.show(image, { kind: "empty", title: "No text found" });
  assert.equal(env.timers.size, 1);
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  assert.equal(env.timers.size, 0, "the stale timer must not hide the new badge");
  env.runTimers();
  assert.equal(env.badges.kindOf(image), "processing");
});

test("showing again replaces the badge instead of stacking layers", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  env.badges.show(image, { kind: "failed", title: "Failed", retryable: true });
  assert.equal(env.layers().length, 1);
  assert.equal(env.badgeElements().length, 1);
  assert.equal(env.badges.kindOf(image), "failed");
});

test("hide removes the layer and is safe to repeat", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  assert.equal(env.badges.hide(image), true);
  assert.equal(env.badges.hide(image), false);
  assert.equal(env.layers().length, 0);
  assert.equal(env.badges.count(), 0);
});

test("removeAll clears every badge", () => {
  const env = createBadgeEnvironment();
  for (let i = 0; i < 3; i += 1) {
    env.badges.show(env.addImage({ top: i * 1000 }), { kind: "processing", title: "Translating…" });
  }
  assert.equal(env.badges.count(), 3);
  env.badges.removeAll();
  assert.equal(env.badges.count(), 0);
  assert.equal(env.layers().length, 0);
});

test("text is inserted as text, never as markup", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, {
    kind: "failed",
    title: "<img src=x onerror=alert(1)>",
    message: "<script>alert(1)</script>",
    retryable: true,
  });
  const badge = env.badgeElements()[0];
  assert.equal(env.document.querySelectorAll("script").length, 0);
  assert.equal(
    env.document.querySelectorAll("img").filter((el) => el !== image).length,
    0,
  );
  assert.match(textOf(badge), /<img src=x onerror=alert\(1\)>/);
});

test("rejects an unknown kind, a missing image, and a detached image", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  assert.equal(env.badges.show(image, { kind: "bogus", title: "x" }), false);
  assert.equal(env.badges.show(null, { kind: "processing", title: "x" }), false);
  image.isConnected = false;
  assert.equal(env.badges.show(image, { kind: "processing", title: "x" }), false);
  assert.equal(env.layers().length, 0);
});

test("resizing the image repositions the badge", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage({ left: 0, top: 0, renderedWidth: 400, renderedHeight: 600 });
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  const [badge] = env.badgeElements();
  assert.equal(badge.style.left, "392px");

  image.rect = { ...image.rect, width: 800, right: 800 };
  image.clientWidth = 800;
  env.resizeObservers()[0].trigger([{ target: image }]);
  assert.equal(badge.style.left, "792px");
});

test("a badge for a re-added image after hide builds a fresh layer", () => {
  const env = createBadgeEnvironment();
  const image = env.addImage();
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  env.badges.hide(image);
  env.badges.show(image, { kind: "processing", title: "Translating…" });
  assert.equal(env.layers().length, 1);
});

test("fails loudly when the overlay geometry module is missing", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const path = require("node:path");
  const context = vm.createContext({ document: {}, console });
  vm.runInContext(
    fs.readFileSync(
      path.join(__dirname, "..", "..", "extension", "lib", "status-badge.js"),
      "utf8",
    ),
    context,
  );
  assert.throws(() => context.ACTStatusBadge.createStatusBadges({}), /ACTOverlayRenderer/);
});
