"use strict";

/*
 * C.3 — per-site opt-in: the pure rules.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const lib = (name) =>
  import(pathToFileURL(path.join(__dirname, "..", "..", "extension", "lib", name)).href);

const EXTENSION = path.join(__dirname, "..", "..", "extension");
const FIXTURE = "http://127.0.0.1:8080";

// --- originOf ---------------------------------------------------------------------

test("only http and https pages have an origin", async () => {
  const { originOf } = await lib("sites.js");
  assert.equal(originOf("https://comics.example.com/series/1/ch/2?x=1#p"), "https://comics.example.com");
  assert.equal(originOf("http://example.org:8081/a"), "http://example.org:8081");
  assert.equal(originOf("https://EXAMPLE.com/"), "https://example.com");
});

test("browser, file, and extension pages are refused", async () => {
  const { originOf } = await lib("sites.js");
  for (const url of [
    "chrome://extensions",
    "chrome-extension://abc/popup.html",
    "edge://settings",
    "about:blank",
    "file:///C:/comics/a.png",
    "data:text/html,hi",
    "javascript:alert(1)",
    "blob:https://example.com/uuid",
    "ftp://example.com/",
  ]) {
    assert.equal(originOf(url), null, url);
  }
});

test("junk, credentials, and oversized input are refused", async () => {
  const { originOf } = await lib("sites.js");
  for (const url of [
    "", null, undefined, 42, {}, "not a url", "https://", "https://user:pw@example.com/",
    "https://user@example.com/", `https://example.com/${"a".repeat(5000)}`,
  ]) {
    assert.equal(originOf(url), null, String(url).slice(0, 40));
  }
});

// --- site lists ---------------------------------------------------------------------

test("a site is normalized and never lists its own origin or the fixture as an image server", async () => {
  const { normalizeSite } = await lib("sites.js");
  const site = normalizeSite({
    origin: "https://reader.example",
    extraOrigins: [
      "https://cdn.example", "https://reader.example", FIXTURE, "https://cdn.example", "chrome://x", 5,
    ],
  });
  assert.deepEqual(site, { origin: "https://reader.example", extraOrigins: ["https://cdn.example"] });
});

test("invalid sites are rejected", async () => {
  const { normalizeSite } = await lib("sites.js");
  for (const raw of [
    null, {}, { origin: "chrome://extensions" }, { origin: "https://a.example/path" },
    { origin: "https://A.example" }, { origin: FIXTURE }, { origin: 7 }, { origin: "https://u:p@a.example" },
  ]) {
    assert.equal(normalizeSite(raw), null, JSON.stringify(raw));
  }
});

test("the saved list is repaired: junk dropped, duplicates merged, size capped", async () => {
  const { normalizeSites, MAX_SITES } = await lib("sites.js");
  assert.deepEqual(normalizeSites("nope"), []);
  assert.deepEqual(normalizeSites(null), []);
  assert.deepEqual(
    normalizeSites([
      { origin: "https://a.example", extraOrigins: [] },
      { origin: "https://a.example", extraOrigins: ["https://cdn.example"] },
      { origin: "garbage" },
      { origin: "https://b.example", extraOrigins: "not-a-list" },
    ]),
    [
      { origin: "https://a.example", extraOrigins: [] },
      { origin: "https://b.example", extraOrigins: [] },
    ],
  );
  const many = Array.from({ length: MAX_SITES + 20 }, (_, i) => ({ origin: `https://s${i}.example` }));
  assert.equal(normalizeSites(many).length, MAX_SITES);
});

test("image servers are the distinct other origins, capped, in first-seen order", async () => {
  const { imageOriginsFrom, MAX_IMAGE_ORIGINS_PER_SITE } = await lib("sites.js");
  const page = "https://reader.example";
  assert.deepEqual(
    imageOriginsFrom(
      [
        "https://reader.example/a.png", "https://cdn1.example/1.png", "https://cdn2.example/2.png",
        "https://cdn1.example/3.png", "data:image/png;base64,xx", FIXTURE + "/x.png", "junk",
      ],
      page,
    ),
    ["https://cdn1.example", "https://cdn2.example"],
  );
  const flood = Array.from({ length: 30 }, (_, i) => `https://cdn${i}.example/x.png`);
  assert.equal(imageOriginsFrom(flood, page).length, MAX_IMAGE_ORIGINS_PER_SITE);
  assert.deepEqual(imageOriginsFrom("not-a-list", page), []);
});

test("permissions to request cover the site and its image servers, as match patterns", async () => {
  const { permissionOrigins } = await lib("sites.js");
  assert.deepEqual(
    permissionOrigins({ origin: "https://reader.example", extraOrigins: ["https://cdn.example"] }),
    ["https://reader.example/*", "https://cdn.example/*"],
  );
});

test("removing a site releases only the origins no other site still uses", async () => {
  const { releasableOrigins } = await lib("sites.js");
  const removed = { origin: "https://a.example", extraOrigins: ["https://cdn.shared", "https://cdn.only-a"] };
  const remaining = [{ origin: "https://b.example", extraOrigins: ["https://cdn.shared"] }];
  assert.deepEqual(releasableOrigins(removed, remaining), [
    "https://a.example/*",
    "https://cdn.only-a/*",
  ]);
  const stillOpen = [{ origin: "https://a.example", extraOrigins: [] }];
  assert.deepEqual(releasableOrigins(removed, stillOpen), ["https://cdn.shared/*", "https://cdn.only-a/*"]);
});

test("script ids are stable, prefixed, and distinct per origin", async () => {
  const { scriptIdFor, SCRIPT_ID_PREFIX } = await lib("sites.js");
  const a = scriptIdFor("https://a.example");
  assert.equal(a, scriptIdFor("https://a.example"));
  assert.ok(a.startsWith(SCRIPT_ID_PREFIX));
  assert.notEqual(a, scriptIdFor("https://b.example"));
  assert.notEqual(a, scriptIdFor("http://a.example"));
  assert.match(a, /^act-site-[0-9a-f]{8}$/);
});

// --- who may do what -----------------------------------------------------------------

test("the fixture and enabled sites may use the worker; other pages may not", async () => {
  const { isAllowedContentOrigin } = await lib("sites.js");
  const sites = [{ origin: "https://reader.example", extraOrigins: [] }];
  assert.equal(isAllowedContentOrigin(FIXTURE, []), true);
  assert.equal(isAllowedContentOrigin("https://reader.example", sites), true);
  assert.equal(isAllowedContentOrigin("https://evil.example", sites), false);
  assert.equal(isAllowedContentOrigin("https://reader.example.evil.example", sites), false);
  assert.equal(isAllowedContentOrigin(null, sites), false);
});

test("an image is fetchable only from the page's origin or its enabled image servers", async () => {
  const { isPermittedImageUrl } = await lib("sites.js");
  const sites = [
    { origin: "https://reader.example", extraOrigins: ["https://cdn.example"] },
    { origin: "https://other.example", extraOrigins: [] },
  ];
  const page = "https://reader.example";
  assert.equal(isPermittedImageUrl("https://reader.example/a.png", page, sites), true);
  assert.equal(isPermittedImageUrl("https://cdn.example/a.png", page, sites), true);
  assert.equal(isPermittedImageUrl("https://evil.example/a.png", page, sites), false);
  // another enabled site's image server does not leak across sites
  assert.equal(isPermittedImageUrl("https://cdn.example/a.png", "https://other.example", sites), false);
  // a page that is not enabled gets nothing, not even its own origin
  assert.equal(isPermittedImageUrl("https://evil.example/a.png", "https://evil.example", sites), false);
  assert.equal(isPermittedImageUrl("http://192.168.0.1/admin.png", page, sites), false);
  assert.equal(isPermittedImageUrl("file:///etc/passwd", page, sites), false);
  assert.equal(isPermittedImageUrl("data:image/png;base64,AA", page, sites), false);
  assert.equal(isPermittedImageUrl("not a url", page, sites), false);
  // the fixture may read its own origin only
  assert.equal(isPermittedImageUrl(`${FIXTURE}/a.png`, FIXTURE, []), true);
  assert.equal(isPermittedImageUrl("https://cdn.example/a.png", FIXTURE, sites), false);
});

// --- the popup's card --------------------------------------------------------------

test("the popup card describes the active tab", async () => {
  const { siteCardState } = await lib("sites.js");
  const sites = [{ origin: "https://reader.example", extraOrigins: ["https://cdn.example", "https://cdn2.example"] }];

  assert.equal(siteCardState("chrome://extensions", sites).kind, "unavailable");
  assert.equal(siteCardState(undefined, sites).kind, "unavailable");
  assert.equal(siteCardState(`${FIXTURE}/dev/test-site/`, sites).kind, "fixture");

  const enabled = siteCardState("https://reader.example/ch/1", sites);
  assert.equal(enabled.kind, "enabled");
  assert.equal(enabled.origin, "https://reader.example");
  assert.match(enabled.text, /Enabled on reader\.example, plus 2 image servers\./);

  const one = siteCardState("https://reader.example/", [{ origin: "https://reader.example", extraOrigins: ["https://c.example"] }]);
  assert.match(one.text, /plus 1 image server\./);
  assert.match(siteCardState("https://reader.example/", [{ origin: "https://reader.example", extraOrigins: [] }]).text, /^Enabled on reader\.example\.$/);

  const disabled = siteCardState("https://new.example/x", sites);
  assert.equal(disabled.kind, "disabled");
  assert.match(disabled.text, /Nothing runs on this site until you turn it on/);
});

// --- base64 ---------------------------------------------------------------------------

test("bytesToBase64 matches Buffer for small and large inputs", async () => {
  const { bytesToBase64 } = await lib("sites.js");
  for (const size of [0, 1, 2, 3, 100, 0x8000, 0x8001, 200_000]) {
    const bytes = new Uint8Array(size).map((_, i) => (i * 31) % 256);
    assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString("base64"), String(size));
  }
});

// --- manifest consistency and privacy ---------------------------------------------------

const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION, "manifest.json"), "utf8"));

test("the registered script list is exactly the manifest's static content script list", async () => {
  const { CONTENT_SCRIPT_FILES, CONTENT_STYLE_FILES } = await lib("sites.js");
  assert.deepEqual([...CONTENT_SCRIPT_FILES], manifest.content_scripts[0].js);
  assert.deepEqual([...CONTENT_STYLE_FILES], manifest.content_scripts[0].css);
});

test("every file the content script needs exists", async () => {
  const { CONTENT_SCRIPT_FILES, CONTENT_STYLE_FILES } = await lib("sites.js");
  for (const file of [...CONTENT_SCRIPT_FILES, ...CONTENT_STYLE_FILES]) {
    assert.ok(fs.existsSync(path.join(EXTENSION, file)), file);
  }
});

test("nothing runs anywhere by default except the test fixture", () => {
  assert.equal(manifest.content_scripts.length, 1);
  assert.deepEqual(manifest.content_scripts[0].matches, [`${FIXTURE}/*`]);
  assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1:8000/*"]);
});

test("broad host access is optional, requested per site, and never <all_urls>", () => {
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  const everything = JSON.stringify(manifest);
  assert.doesNotMatch(everything, /<all_urls>/);
  assert.doesNotMatch(everything, /"\*:\/\/\*\/\*"/);
});

test("the permissions the site feature needs are declared, and no more", () => {
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "scripting", "storage"]);
  assert.ok(Number(manifest.minimum_chrome_version) >= 96, "persistent registered scripts need Chrome 96");
});
