"use strict";

/*
 * C.3 — enabling, disabling, and repairing sites, and the worker's checks on a
 * content script's image requests. A stub `chrome` stands in for the browser.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const lib = (name) =>
  import(pathToFileURL(path.join(__dirname, "..", "..", "extension", "lib", name)).href);

const FIXTURE = "http://127.0.0.1:8080";
const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";

function createChrome({ granted = [], stored = {}, failInject = false, failRemove = false } = {}) {
  const state = {
    storage: { ...stored },
    granted: new Set(granted),
    scripts: new Map(),
    injected: [],
    removedPermissions: [],
    registerCalls: 0,
  };
  const chrome = {
    runtime: {
      id: EXT_ID,
      getURL: (file) => `chrome-extension://${EXT_ID}/${file}`,
    },
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...state.storage }),
        set: async (values) => Object.assign(state.storage, structuredClone(values)),
      },
    },
    permissions: {
      contains: async ({ origins }) => origins.every((origin) => state.granted.has(origin)),
      remove: async ({ origins }) => {
        if (failRemove) throw new Error("cannot remove");
        for (const origin of origins) state.granted.delete(origin);
        state.removedPermissions.push(...origins);
        return true;
      },
    },
    scripting: {
      getRegisteredContentScripts: async (filter) => {
        const all = [...state.scripts.values()];
        return filter?.ids ? all.filter((script) => filter.ids.includes(script.id)) : all;
      },
      registerContentScripts: async (scripts) => {
        state.registerCalls += 1;
        for (const script of scripts) {
          if (state.scripts.has(script.id)) throw new Error(`Duplicate script ID '${script.id}'`);
          state.scripts.set(script.id, structuredClone(script));
        }
      },
      unregisterContentScripts: async ({ ids }) => {
        for (const id of ids) state.scripts.delete(id);
      },
      insertCSS: async (details) => {
        if (failInject) throw new Error("cannot inject");
        state.injected.push({ css: details });
      },
      executeScript: async (details) => {
        if (failInject) throw new Error("cannot inject");
        state.injected.push({ js: details });
      },
    },
  };
  return { chrome, state };
}

const READER = "https://reader.example";
const CDN = "https://cdn.example";
const savedSites = (state) => state.storage.enabledSites;

// --- enableSite ------------------------------------------------------------------------

test("enabling needs the browser permission first and registers nothing without it", async () => {
  const { enableSite, SiteError } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [] });
  await assert.rejects(
    enableSite(chrome, { origin: READER, extraOrigins: [CDN], tabId: 7 }),
    (error) => error instanceof SiteError && error.code === "permission-missing",
  );
  assert.equal(state.scripts.size, 0);
  assert.equal(state.storage.enabledSites, undefined);
  assert.deepEqual(state.injected, []);
});

test("the permission must cover the image servers too", async () => {
  const { enableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`] });
  await assert.rejects(enableSite(chrome, { origin: READER, extraOrigins: [CDN] }), /permission/);
  assert.equal(state.scripts.size, 0);
});

test("enabling registers the scripts, saves the site, and injects into the open tab", async () => {
  const { enableSite } = await lib("site-registry.js");
  const { CONTENT_SCRIPT_FILES, CONTENT_STYLE_FILES, scriptIdFor } = await lib("sites.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`, `${CDN}/*`] });

  const result = await enableSite(chrome, { origin: READER, extraOrigins: [CDN], tabId: 7 });

  assert.equal(result.injected, true);
  const script = state.scripts.get(scriptIdFor(READER));
  assert.deepEqual(script.matches, [`${READER}/*`]);
  assert.deepEqual(script.js, [...CONTENT_SCRIPT_FILES]);
  assert.deepEqual(script.css, [...CONTENT_STYLE_FILES]);
  assert.equal(script.persistAcrossSessions, true);
  assert.equal(script.allFrames, false);
  assert.equal(script.runAt, "document_idle");
  assert.deepEqual(savedSites(state), [{ origin: READER, extraOrigins: [CDN] }]);
  assert.deepEqual(state.injected[0].css.target, { tabId: 7 });
  assert.deepEqual(state.injected[1].js.files, [...CONTENT_SCRIPT_FILES]);
});

test("without a tab nothing is injected, and a failed injection still enables the site", async () => {
  const { enableSite } = await lib("site-registry.js");
  const a = createChrome({ granted: [`${READER}/*`] });
  assert.equal((await enableSite(a.chrome, { origin: READER })).injected, false);
  assert.deepEqual(a.state.injected, []);

  const b = createChrome({ granted: [`${READER}/*`], failInject: true });
  const result = await enableSite(b.chrome, { origin: READER, tabId: 3 });
  assert.equal(result.injected, false);
  assert.equal(b.state.scripts.size, 1, "the registration still applies from the next load");
  assert.equal(savedSites(b.state).length, 1);
});

test("enabling again replaces the registration and the saved entry instead of duplicating", async () => {
  const { enableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`, `${CDN}/*`, "https://cdn2.example/*"] });
  await enableSite(chrome, { origin: READER, extraOrigins: [CDN] });
  await enableSite(chrome, { origin: READER, extraOrigins: [CDN, "https://cdn2.example"] });

  assert.equal(state.scripts.size, 1);
  assert.deepEqual(savedSites(state), [{ origin: READER, extraOrigins: [CDN, "https://cdn2.example"] }]);
});

test("several sites coexist", async () => {
  const { enableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`, "https://b.example/*"] });
  await enableSite(chrome, { origin: READER });
  await enableSite(chrome, { origin: "https://b.example" });
  assert.equal(state.scripts.size, 2);
  assert.equal(savedSites(state).length, 2);
});

test("invalid sites and the fixture cannot be enabled", async () => {
  const { enableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: ["chrome://extensions/*"] });
  for (const origin of ["chrome://extensions", "file:///x", "https://a.example/path", FIXTURE, "", undefined]) {
    await assert.rejects(enableSite(chrome, { origin }), /can't be enabled/, String(origin));
  }
  assert.equal(state.scripts.size, 0);
});

// --- disableSite -------------------------------------------------------------------------

test("disabling unregisters, forgets, and gives back the permissions", async () => {
  const { enableSite, disableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`, `${CDN}/*`] });
  await enableSite(chrome, { origin: READER, extraOrigins: [CDN] });

  assert.deepEqual(await disableSite(chrome, READER), { removed: true });

  assert.equal(state.scripts.size, 0);
  assert.deepEqual(savedSites(state), []);
  assert.deepEqual(state.removedPermissions.sort(), [`${CDN}/*`, `${READER}/*`]);
  assert.equal(state.granted.size, 0);
});

test("disabling keeps a permission another site still needs", async () => {
  const { enableSite, disableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({
    granted: [`${READER}/*`, "https://b.example/*", `${CDN}/*`],
  });
  await enableSite(chrome, { origin: READER, extraOrigins: [CDN] });
  await enableSite(chrome, { origin: "https://b.example", extraOrigins: [CDN] });

  await disableSite(chrome, READER);

  assert.deepEqual(state.removedPermissions, [`${READER}/*`]);
  assert.ok(state.granted.has(`${CDN}/*`), "b.example still needs its image server");
  assert.deepEqual(savedSites(state).map((site) => site.origin), ["https://b.example"]);
});

test("disabling an unknown site changes nothing", async () => {
  const { disableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`] });
  assert.deepEqual(await disableSite(chrome, "https://nope.example"), { removed: false });
  assert.deepEqual(state.removedPermissions, []);
  assert.ok(state.granted.has(`${READER}/*`));
});

test("a permission that cannot be removed does not stop the site being turned off", async () => {
  const { enableSite, disableSite } = await lib("site-registry.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`], failRemove: true });
  await enableSite(chrome, { origin: READER });
  assert.deepEqual(await disableSite(chrome, READER), { removed: true });
  assert.equal(state.scripts.size, 0);
  assert.deepEqual(savedSites(state), []);
});

// --- syncRegistrations ----------------------------------------------------------------------

test("sync re-registers sites whose registration was lost", async () => {
  const { syncRegistrations } = await lib("site-registry.js");
  const { scriptIdFor } = await lib("sites.js");
  const { chrome, state } = createChrome({
    granted: [`${READER}/*`],
    stored: { enabledSites: [{ origin: READER, extraOrigins: [] }] },
  });
  assert.deepEqual(await syncRegistrations(chrome), { registered: 1, unregistered: 0 });
  assert.ok(state.scripts.has(scriptIdFor(READER)));
  // idempotent
  assert.deepEqual(await syncRegistrations(chrome), { registered: 0, unregistered: 0 });
});

test("sync removes registrations for sites that are no longer saved, and only ours", async () => {
  const { syncRegistrations } = await lib("site-registry.js");
  const { scriptIdFor } = await lib("sites.js");
  const { chrome, state } = createChrome({ granted: [] });
  state.scripts.set(scriptIdFor("https://gone.example"), { id: scriptIdFor("https://gone.example") });
  state.scripts.set("someone-elses-script", { id: "someone-elses-script" });

  assert.deepEqual(await syncRegistrations(chrome), { registered: 0, unregistered: 1 });
  assert.deepEqual([...state.scripts.keys()], ["someone-elses-script"]);
});

test("sync does not register a site whose browser permission was revoked", async () => {
  const { syncRegistrations } = await lib("site-registry.js");
  const { chrome, state } = createChrome({
    granted: [],
    stored: { enabledSites: [{ origin: READER, extraOrigins: [] }] },
  });
  assert.deepEqual(await syncRegistrations(chrome), { registered: 0, unregistered: 0 });
  assert.equal(state.scripts.size, 0);
});

test("sync repairs a corrupted saved list instead of throwing", async () => {
  const { syncRegistrations } = await lib("site-registry.js");
  const { chrome } = createChrome({
    granted: [],
    stored: { enabledSites: [{ origin: "chrome://x" }, null, 5, { origin: FIXTURE }] },
  });
  assert.deepEqual(await syncRegistrations(chrome), { registered: 0, unregistered: 0 });
});

// --- senders ----------------------------------------------------------------------------------

test("only the fixture and enabled sites may use the worker", async () => {
  const { isSenderAllowed } = await lib("site-registry.js");
  const { chrome } = createChrome({ stored: { enabledSites: [{ origin: READER, extraOrigins: [] }] } });
  const from = (url, extra = {}) => ({ id: EXT_ID, url, ...extra });

  assert.equal(await isSenderAllowed(chrome, from(`${FIXTURE}/dev/test-site/`)), true);
  assert.equal(await isSenderAllowed(chrome, from(`${READER}/ch/1`)), true);
  assert.equal(await isSenderAllowed(chrome, from("https://evil.example/")), false);
  assert.equal(await isSenderAllowed(chrome, from("https://reader.example.evil.example/")), false);
  assert.equal(await isSenderAllowed(chrome, { id: "other-extension", url: `${READER}/` }), false);
  assert.equal(await isSenderAllowed(chrome, { url: `${READER}/` }), false);
  assert.equal(await isSenderAllowed(chrome, { id: EXT_ID }), false);
  assert.equal(await isSenderAllowed(chrome, null), false);
});

test("sender.origin is preferred over a spoofable-looking url", async () => {
  const { isSenderAllowed } = await lib("site-registry.js");
  const { chrome } = createChrome({ stored: { enabledSites: [{ origin: READER, extraOrigins: [] }] } });
  assert.equal(
    await isSenderAllowed(chrome, { id: EXT_ID, origin: "https://evil.example", url: `${READER}/` }),
    false,
  );
  assert.equal(
    await isSenderAllowed(chrome, { id: EXT_ID, origin: READER, url: "https://evil.example/" }),
    true,
  );
  assert.equal(await isSenderAllowed(chrome, { id: EXT_ID, origin: "null", url: `${READER}/` }), true);
});

test("only the extension's own popup may change the site list", async () => {
  const { isPopupSender } = await lib("site-registry.js");
  const { chrome } = createChrome();
  const popup = `chrome-extension://${EXT_ID}/popup/popup.html`;
  assert.equal(isPopupSender(chrome, { id: EXT_ID, url: popup }), true);
  assert.equal(isPopupSender(chrome, { id: EXT_ID, url: `${popup}?x=1#y` }), true);
  assert.equal(isPopupSender(chrome, { id: EXT_ID, url: `${READER}/` }), false, "a content script is not the popup");
  assert.equal(isPopupSender(chrome, { id: EXT_ID, url: `chrome-extension://${EXT_ID}/other.html` }), false);
  assert.equal(isPopupSender(chrome, { id: "x", url: popup }), false);
  assert.equal(isPopupSender(chrome, { id: EXT_ID }), false);
});

// --- fetchImageForSite ------------------------------------------------------------------------

function response({ status = 200, type = "image/png", length, body = new Uint8Array([137, 80, 78, 71]) } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) =>
        ({ "content-type": type, "content-length": length === undefined ? null : String(length) })[name.toLowerCase()] ?? null,
    },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
  };
}

async function fetchImage({ url = `${CDN}/p1.png`, sender, granted = [`${READER}/*`, `${CDN}/*`], fetchImpl, sites } = {}) {
  const { fetchImageForSite } = await lib("site-registry.js");
  const { chrome } = createChrome({
    granted,
    stored: { enabledSites: sites ?? [{ origin: READER, extraOrigins: [CDN] }] },
  });
  const calls = [];
  const impl = async (target, init) => {
    calls.push({ target, init });
    return (fetchImpl ?? (async () => response()))(target, init);
  };
  const result = await fetchImageForSite(chrome, impl, { url }, sender ?? { id: EXT_ID, url: `${READER}/ch/1` });
  return { result, calls };
}

test("an enabled site's image server is fetched without cookies and returned as base64", async () => {
  const { result, calls } = await fetchImage();
  assert.deepEqual(result, { ok: true, imageType: "image/png", imageBase64: "iVBORw==" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, `${CDN}/p1.png`);
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.method, "GET");
});

test("the page's own origin is fetchable too", async () => {
  const { result } = await fetchImage({ url: `${READER}/img/1.png` });
  assert.equal(result.ok, true);
});

test("a sender that is not allowed gets nothing and no request is made", async () => {
  const { result, calls } = await fetchImage({ sender: { id: EXT_ID, url: "https://evil.example/" } });
  assert.deepEqual(result, { ok: false, reason: "forbidden" });
  assert.equal(calls.length, 0);
});

test("an origin the site was not enabled with is refused before any request", async () => {
  for (const url of [
    "https://evil.example/a.png",
    "http://192.168.0.1/router.png",
    "http://localhost:8000/health",
    "file:///C:/secret.png",
    "data:image/png;base64,AA",
    "junk",
  ]) {
    const { result, calls } = await fetchImage({ url, granted: ["https://evil.example/*", "http://192.168.0.1/*"] });
    assert.deepEqual(result, { ok: false, reason: "permission" }, url);
    assert.equal(calls.length, 0, url);
  }
});

test("a revoked browser permission is refused too", async () => {
  const { result, calls } = await fetchImage({ granted: [`${READER}/*`] });
  assert.deepEqual(result, { ok: false, reason: "permission" });
  assert.equal(calls.length, 0);
});

test("HTTP errors, network errors, and non-images are all a plain fetch failure", async () => {
  for (const fetchImpl of [
    async () => response({ status: 403 }),
    async () => response({ status: 404 }),
    async () => response({ type: "text/html" }),
    async () => response({ type: "" }),
    async () => response({ body: new Uint8Array(0) }),
    async () => {
      throw new TypeError("Failed to fetch");
    },
  ]) {
    const { result } = await fetchImage({ fetchImpl });
    assert.deepEqual(result, { ok: false, reason: "fetch" });
  }
});

test("an image over the size limit is refused by header or by actual size", async () => {
  const { MAX_IMAGE_BYTES } = await lib("sites.js");
  const byHeader = await fetchImage({ fetchImpl: async () => response({ length: MAX_IMAGE_BYTES + 1 }) });
  assert.deepEqual(byHeader.result, { ok: false, reason: "size" });
  const byBody = await fetchImage({
    fetchImpl: async () => response({ body: new Uint8Array(MAX_IMAGE_BYTES + 1) }),
  });
  assert.deepEqual(byBody.result, { ok: false, reason: "size" });
});

test("a content type with parameters is accepted", async () => {
  const { result } = await fetchImage({ fetchImpl: async () => response({ type: "Image/JPEG; charset=binary" }) });
  assert.equal(result.ok, true);
  assert.equal(result.imageType, "image/jpeg");
});

test("failure replies never contain a URL, header, or error text", async () => {
  const { result } = await fetchImage({
    fetchImpl: async () => {
      throw new Error(`secret ${CDN}/p1.png token=abc`);
    },
  });
  assert.doesNotMatch(JSON.stringify(result), /secret|cdn\.example|token/);
});

test("another site's image server does not leak across enabled sites", async () => {
  const { result, calls } = await fetchImage({
    sites: [
      { origin: READER, extraOrigins: [] },
      { origin: "https://other.example", extraOrigins: [CDN] },
    ],
  });
  assert.deepEqual(result, { ok: false, reason: "permission" });
  assert.equal(calls.length, 0);
});

test("a registration made with an older script list is replaced on repair", async () => {
  const { enableSite, syncRegistrations } = await lib("site-registry.js");
  const { CONTENT_SCRIPT_FILES, scriptIdFor } = await lib("sites.js");
  const { chrome, state } = createChrome({ granted: [`${READER}/*`] });
  await enableSite(chrome, { origin: READER });
  const id = scriptIdFor(READER);
  state.scripts.get(id).js = ["lib/image-detector.js", "content.js"];

  const result = await syncRegistrations(chrome);
  assert.equal(result.registered, 1);
  assert.deepEqual(state.scripts.get(id).js, [...CONTENT_SCRIPT_FILES]);

  const again = await syncRegistrations(chrome);
  assert.equal(again.registered, 0, "an up-to-date registration is left alone");
});
