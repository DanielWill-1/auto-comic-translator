"use strict";

/*
 * The real popup.js, run against a small fake DOM and stubbed chrome.* APIs: the
 * "This site" card (C.3) and the Fast mode switch. Nothing here needs a browser or
 * a backend.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const POPUP = pathToFileURL(
  path.join(__dirname, "..", "..", "extension", "popup", "popup.js"),
).href;

const FIXTURE = "http://127.0.0.1:8080";
const READER = "https://reader.example";
const CDN = "https://cdn.example";

class El {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.attrs = {};
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.className = "";
    this.type = "";
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }

  setAttribute(name, value) {
    this.attrs[name] = value;
  }

  getAttribute(name) {
    return this.attrs[name] ?? null;
  }

  focus() {}

  get options() {
    return this.children;
  }

  fire(type) {
    for (const handler of this.listeners[type] || []) {
      handler({ preventDefault() {} });
    }
  }
}

const settle = async () => {
  for (let i = 0; i < 12; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

let importCounter = 0;

async function openPopup({
  tabUrl = `${READER}/series/1/chapter/2`,
  sites = [],
  settings = {},
  scanResult = [`${READER}/a.png`, `${CDN}/p1.png`, `${CDN}/p2.png`],
  scanFails = false,
  grant = true,
  sendMessage,
  tabMessage,
  ready = { api_version: "1", ocr_languages: ["ko", "ja", "zh", "zh-Hant"],
    ocr_profiles: { accurate: ["ko", "ja", "zh", "zh-Hant"], fast: ["ko", "ja", "zh", "zh-Hant"] },
    ocr_profile: "accurate" },
} = {}) {
  const elements = new Map();
  const created = [];
  const doc = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, new El());
      return elements.get(selector);
    },
    createElement() {
      const element = new El();
      created.push(element);
      return element;
    },
  };

  const store = { enabledSites: sites, ...settings };
  const calls = { permission: [], messages: [], scripts: [], stored: [], tab: [] };
  const chrome = {
    runtime: {
      id: "ext",
      sendMessage: async (message) => {
        calls.messages.push(message);
        return sendMessage ? sendMessage(message, store) : { ok: true };
      },
    },
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...store }),
        set: async (values) => {
          calls.stored.push(values);
          Object.assign(store, values);
        },
        remove: async (keys) => {
          for (const key of [keys].flat()) delete store[key];
        },
      },
    },
    tabs: {
      query: async () => [{ id: 11, url: tabUrl }],
      sendMessage: async (tabId, message) => {
        calls.tab.push(message);
        if (!tabMessage) throw new Error("Receiving end does not exist");
        return tabMessage(message);
      },
    },
    scripting: {
      executeScript: async (details) => {
        calls.scripts.push(details);
        if (scanFails) throw new Error("Cannot access contents of the page");
        return [{ result: scanResult }];
      },
    },
    permissions: {
      request: async (details) => {
        calls.permission.push(details);
        return grant;
      },
    },
  };

  const saved = {
    document: globalThis.document,
    chrome: globalThis.chrome,
    fetch: globalThis.fetch,
    setInterval: globalThis.setInterval,
  };
  globalThis.document = doc;
  globalThis.chrome = chrome;
  globalThis.setInterval = () => 0;
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    json: async () => (String(url).endsWith("/ready") ? ready : { api_version: "1", status: "ok" }),
  });

  await import(`${POPUP}?run=${(importCounter += 1)}`);
  await settle();

  return {
    el: (selector) => doc.querySelector(selector),
    calls,
    store,
    created,
    async click(selector) {
      doc.querySelector(selector).fire("click");
      await settle();
    },
    async change(selector, checked) {
      const element = doc.querySelector(selector);
      element.checked = checked;
      element.fire("change");
      await settle();
    },
    restore() {
      Object.assign(globalThis, saved);
    },
  };
}

async function withPopup(options, body) {
  const popup = await openPopup(options);
  try {
    await body(popup);
  } finally {
    popup.restore();
  }
}

// --- This site: states ------------------------------------------------------------------

test("a site that is not enabled offers to enable it and explains the prompt", async () => {
  await withPopup({}, (popup) => {
    assert.match(popup.el("#site-text").textContent, /Not enabled on reader\.example/);
    assert.equal(popup.el("#site-toggle").hidden, false);
    assert.equal(popup.el("#site-toggle").textContent, "Enable on this site");
    assert.equal(popup.el("#site-update").hidden, true);
    assert.equal(popup.el("#site-hint").hidden, false);
  });
});

test("an enabled site offers to disable it and to update its image servers", async () => {
  await withPopup(
    { sites: [{ origin: READER, extraOrigins: [CDN] }] },
    (popup) => {
      assert.match(popup.el("#site-text").textContent, /Enabled on reader\.example, plus 1 image server\./);
      assert.equal(popup.el("#site-toggle").textContent, "Disable on this site");
      assert.equal(popup.el("#site-update").hidden, false);
      assert.equal(popup.el("#site-hint").hidden, true);
    },
  );
});

test("browser pages offer nothing", async () => {
  for (const tabUrl of ["chrome://extensions", "about:blank", "file:///a.png", null]) {
    await withPopup({ tabUrl }, (popup) => {
      assert.match(popup.el("#site-text").textContent, /can't run on this kind of page/, String(tabUrl));
      assert.equal(popup.el("#site-toggle").hidden, true);
      assert.equal(popup.el("#site-update").hidden, true);
    });
  }
});

test("the test page is built in and has no toggle", async () => {
  await withPopup({ tabUrl: `${FIXTURE}/dev/test-site/` }, (popup) => {
    assert.match(popup.el("#site-text").textContent, /always on/);
    assert.equal(popup.el("#site-toggle").hidden, true);
  });
});

// --- enabling ----------------------------------------------------------------------------------

test("enabling asks the browser once for the site and its image servers, then registers it", async () => {
  await withPopup(
    {
      sendMessage: (message, store) => {
        if (message.type === "ACT_ENABLE_SITE") {
          store.enabledSites = [{ origin: message.origin, extraOrigins: message.extraOrigins }];
        }
        return { ok: true, injected: true };
      },
    },
    async (popup) => {
      await popup.click("#site-toggle");

      assert.equal(popup.calls.permission.length, 1, "one prompt, not one per origin");
      assert.deepEqual(popup.calls.permission[0], {
        origins: [`${READER}/*`, `${CDN}/*`],
      });
      const message = popup.calls.messages.find((m) => m.type === "ACT_ENABLE_SITE");
      assert.deepEqual(message, {
        type: "ACT_ENABLE_SITE",
        origin: READER,
        extraOrigins: [CDN],
        tabId: 11,
      });
      assert.equal(popup.el("#site-toggle").textContent, "Disable on this site");
      assert.equal(popup.el("#site-error").textContent, "");
      assert.equal(popup.el("#site-toggle").disabled, false);
      assert.equal(popup.el("#site-count").textContent, "2");
    },
  );
});

test("the page scan only looks at the open tab and returns image URLs", async () => {
  await withPopup({}, async (popup) => {
    await popup.click("#site-toggle");
    assert.equal(popup.calls.scripts.length, 1);
    assert.deepEqual(popup.calls.scripts[0].target, { tabId: 11 });
    assert.equal(typeof popup.calls.scripts[0].func, "function");
  });
});

test("declining the browser prompt changes nothing and says so", async () => {
  await withPopup({ grant: false }, async (popup) => {
    await popup.click("#site-toggle");

    assert.equal(popup.calls.permission.length, 1);
    assert.equal(popup.calls.messages.some((m) => m.type === "ACT_ENABLE_SITE"), false);
    assert.match(popup.el("#site-error").textContent, /Permission was not granted/);
    assert.equal(popup.el("#site-toggle").textContent, "Enable on this site");
    assert.equal(popup.el("#site-toggle").disabled, false, "the button must be usable again");
  });
});

test("if the page cannot be scanned only the site itself is requested", async () => {
  await withPopup({ scanFails: true }, async (popup) => {
    await popup.click("#site-toggle");
    assert.deepEqual(popup.calls.permission[0], { origins: [`${READER}/*`] });
  });
});

test("the page's own images do not add an image server", async () => {
  await withPopup({ scanResult: [`${READER}/a.png`, `${READER}/b.png`] }, async (popup) => {
    await popup.click("#site-toggle");
    assert.deepEqual(popup.calls.permission[0], { origins: [`${READER}/*`] });
  });
});

test("a failed registration is reported and the card stays usable", async () => {
  await withPopup({ sendMessage: () => ({ ok: false, code: "permission-missing" }) }, async (popup) => {
    await popup.click("#site-toggle");
    assert.match(popup.el("#site-error").textContent, /Could not enable this site/);
    assert.equal(popup.el("#site-toggle").disabled, false);
  });
});

test("a worker that cannot be reached is reported, not thrown", async () => {
  await withPopup(
    {
      sendMessage: () => {
        throw new Error("Could not establish connection");
      },
    },
    async (popup) => {
      await popup.click("#site-toggle");
      assert.match(popup.el("#site-error").textContent, /Could not enable this site/);
      assert.equal(popup.el("#site-toggle").disabled, false);
    },
  );
});

test("the buttons are disabled while the request is in flight", async () => {
  let release;
  await withPopup(
    {
      sendMessage: () => new Promise((resolve) => (release = () => resolve({ ok: true }))),
    },
    async (popup) => {
      popup.el("#site-toggle").fire("click");
      await settle();
      assert.equal(popup.el("#site-toggle").disabled, true);
      assert.equal(popup.el("#site-update").disabled, true);
      release();
      await settle();
      assert.equal(popup.el("#site-toggle").disabled, false);
    },
  );
});

// --- updating image servers -----------------------------------------------------------------

test("updating keeps the servers allowed before and adds the new ones", async () => {
  await withPopup(
    {
      sites: [{ origin: READER, extraOrigins: ["https://old-cdn.example"] }],
      scanResult: [`${CDN}/p1.png`],
    },
    async (popup) => {
      await popup.click("#site-update");
      assert.deepEqual(popup.calls.permission[0], {
        origins: [`${READER}/*`, "https://old-cdn.example/*", `${CDN}/*`],
      });
      const message = popup.calls.messages.find((m) => m.type === "ACT_ENABLE_SITE");
      assert.deepEqual(message.extraOrigins, ["https://old-cdn.example", CDN]);
    },
  );
});

test("many image servers are capped, with the old ones kept first", async () => {
  const old = Array.from({ length: 6 }, (_, i) => `https://old${i}.example`);
  await withPopup(
    {
      sites: [{ origin: READER, extraOrigins: old }],
      scanResult: ["https://brand-new.example/x.png"],
    },
    async (popup) => {
      await popup.click("#site-update");
      const message = popup.calls.messages.find((m) => m.type === "ACT_ENABLE_SITE");
      assert.deepEqual(message.extraOrigins, old);
    },
  );
});

// --- disabling and the list --------------------------------------------------------------------

test("disabling asks the worker to remove the site", async () => {
  await withPopup(
    {
      sites: [{ origin: READER, extraOrigins: [] }],
      sendMessage: (message, store) => {
        if (message.type === "ACT_DISABLE_SITE") store.enabledSites = [];
        return { ok: true };
      },
    },
    async (popup) => {
      await popup.click("#site-toggle");
      assert.deepEqual(popup.calls.messages.find((m) => m.type === "ACT_DISABLE_SITE"), {
        type: "ACT_DISABLE_SITE",
        origin: READER,
      });
      assert.equal(popup.calls.permission.length, 0, "turning off never prompts");
      assert.equal(popup.el("#site-toggle").textContent, "Enable on this site");
    },
  );
});

test("every enabled site is listed with an accessibly named Remove button", async () => {
  await withPopup(
    {
      sites: [
        { origin: READER, extraOrigins: [] },
        { origin: "https://b.example", extraOrigins: [CDN] },
      ],
      sendMessage: (message, store) => {
        if (message.type === "ACT_DISABLE_SITE") {
          store.enabledSites = store.enabledSites.filter((s) => s.origin !== message.origin);
        }
        return { ok: true };
      },
    },
    async (popup) => {
      const items = popup.el("#site-list").children;
      assert.equal(items.length, 3);
      assert.equal(popup.el("#site-count").textContent, "3");
      const [name, button] = items[2].children;
      assert.equal(name.textContent, "b.example");
      assert.equal(button.textContent, "Remove");
      assert.equal(button.getAttribute("aria-label"), "Remove b.example");
      assert.equal(button.type, "button");

      button.fire("click");
      await settle();
      assert.deepEqual(popup.calls.messages.find((m) => m.type === "ACT_DISABLE_SITE").origin, "https://b.example");
      assert.equal(popup.el("#site-list").children.length, 2);
      assert.equal(popup.el("#site-count").textContent, "2");
    },
  );
});

test("a corrupted saved list is repaired instead of breaking the card", async () => {
  await withPopup({ sites: "garbage" }, (popup) => {
    assert.equal(popup.el("#site-count").textContent, "1");
    assert.equal(popup.el("#site-toggle").textContent, "Enable on this site");
  });
  await withPopup({ sites: [null, 5, { origin: "chrome://x" }, { origin: READER }] }, (popup) => {
    assert.equal(popup.el("#site-count").textContent, "2");
  });
});

// --- Fast mode -----------------------------------------------------------------------------------

test("the Fast mode switch shows the saved choice", async () => {
  await withPopup({ settings: { fastMode: true } }, (popup) => {
    assert.equal(popup.el("#fast-mode").checked, true);
  });
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#fast-mode").checked, false);
  });
});

test("flipping Fast mode saves it", async () => {
  await withPopup({}, async (popup) => {
    await popup.change("#fast-mode", true);
    assert.deepEqual(popup.calls.stored.at(-1), { fastMode: true });
    await popup.change("#fast-mode", false);
    assert.deepEqual(popup.calls.stored.at(-1), { fastMode: false });
    assert.equal(popup.el("#save-feedback").textContent, "Saved");
  });
});

test("Fast mode can be switched on when the fast models are installed", async () => {
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#fast-mode").disabled, false);
    assert.equal(popup.el("#fast-mode-note").textContent, "");
  });
});

test("Fast mode cannot be switched on when the backend lacks the fast models", async () => {
  await withPopup(
    {
      ready: {
        api_version: "1",
        ocr_languages: ["ja"],
        ocr_profiles: { accurate: ["ja"], fast: [] },
      },
    },
    (popup) => {
      assert.equal(popup.el("#fast-mode").disabled, true);
      assert.match(popup.el("#fast-mode-note").textContent, /not installed/);
    },
  );
});

test("a saved 'on' stays switchable off even when the fast models are missing", async () => {
  await withPopup(
    {
      settings: { fastMode: true },
      ready: { api_version: "1", ocr_languages: ["ja"], ocr_profiles: { accurate: ["ja"], fast: [] } },
    },
    (popup) => {
      assert.equal(popup.el("#fast-mode").checked, true);
      assert.equal(popup.el("#fast-mode").disabled, false, "the user must be able to turn it off");
      assert.match(popup.el("#fast-mode-note").textContent, /not installed/);
    },
  );
});

test("the language list follows the chosen speed", async () => {
  const ready = {
    api_version: "1",
    ocr_languages: ["ko", "ja"],
    ocr_profiles: { accurate: ["ko", "ja"], fast: ["ja"] },
  };
  await withPopup({ ready }, (popup) => {
    const korean = popup.el("#source-language").children.find((o) => o.value === "ko");
    assert.equal(korean.disabled, false);
  });
  await withPopup({ ready, settings: { fastMode: true } }, (popup) => {
    const korean = popup.el("#source-language").children.find((o) => o.value === "ko");
    assert.equal(korean.disabled, true);
    assert.match(korean.textContent, /\(not installed\)/);
  });
});

test("an older backend that reports no profiles disables nothing", async () => {
  await withPopup(
    { ready: { api_version: "1", ocr_languages: ["ja"] }, settings: { fastMode: true } },
    (popup) => {
      assert.equal(popup.el("#fast-mode").disabled, false);
      assert.equal(popup.el("#fast-mode-note").textContent, "");
    },
  );
});

// --- Fit text to the page (Phase 4.1) ---------------------------------------------------

test("the text-fitting switch is on by default and shows a saved 'off'", async () => {
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#smart-typesetting").checked, true);
  });
  await withPopup({ settings: { smartTypesetting: false } }, (popup) => {
    assert.equal(popup.el("#smart-typesetting").checked, false);
  });
});

test("a corrupted saved text-fitting value shows as on", async () => {
  await withPopup({ settings: { smartTypesetting: "no" } }, (popup) => {
    assert.equal(popup.el("#smart-typesetting").checked, true);
  });
});

test("flipping the text-fitting switch saves it", async () => {
  await withPopup({}, async (popup) => {
    await popup.change("#smart-typesetting", false);
    assert.deepEqual(popup.calls.stored.at(-1), { smartTypesetting: false });
    await popup.change("#smart-typesetting", true);
    assert.deepEqual(popup.calls.stored.at(-1), { smartTypesetting: true });
  });
});

// --- chapter progress and settings (Phase 4.4) -------------------------------------------

const pageWith = (chapter) => (message) =>
  message.type === "ACT_GET_PAGE_STATUS"
    ? { ok: true, enabled: true, paused: false, counts: {}, chapter }
    : { ok: true };

const SUMMARY = { total: 12, translated: 7, noText: 1, failed: 2, furthest: 8, forgotten: false };

test("the chapter's progress is shown with retry and forget", async () => {
  await withPopup({ tabMessage: pageWith(SUMMARY) }, (popup) => {
    assert.equal(popup.el("#chapter-block").hidden, false);
    assert.equal(
      popup.el("#chapter-text").textContent,
      "Chapter: 7 of 12 images translated · 1 without text · 2 failed",
    );
    assert.equal(popup.el("#chapter-retry").hidden, false);
    assert.equal(popup.el("#chapter-forget").hidden, false);
  });
});

test("a page without a chapter shows nothing about one", async () => {
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#chapter-block").hidden, true);
  });
  await withPopup({ tabMessage: pageWith(undefined) }, (popup) => {
    assert.equal(popup.el("#chapter-block").hidden, true);
  });
});

test("retry and forget are sent to the page", async () => {
  await withPopup({ tabMessage: pageWith(SUMMARY) }, async (popup) => {
    await popup.click("#chapter-retry");
    await popup.click("#chapter-forget");
    const types = popup.calls.tab.map((message) => message.type);
    assert.ok(types.includes("ACT_RETRY_FAILED"));
    assert.ok(types.includes("ACT_FORGET_CHAPTER"));
  });
});

test("clearing all chapter data removes chapter records and nothing else", async () => {
  const settings = { "actChapter:a": {}, "actChapter:b": {}, fastMode: true };
  await withPopup({ settings }, async (popup) => {
    popup.store.get = undefined;
    const area = globalThis.chrome.storage.local;
    area.get = async (query) => (query === null ? { ...popup.store } : { ...query, ...popup.store });
    await popup.click("#clear-chapters");
    assert.equal(popup.store["actChapter:a"], undefined);
    assert.equal(popup.store["actChapter:b"], undefined);
    assert.equal(popup.store.fastMode, true);
    assert.equal(popup.el("#save-feedback").textContent, "Chapter data cleared");
  });
});

test("the chapter settings load and save", async () => {
  await withPopup({ settings: { translateAhead: 4, rememberChapters: false } }, async (popup) => {
    assert.equal(popup.el("#translate-ahead").value, "4");
    assert.equal(popup.el("#remember-chapters").checked, false);
    popup.el("#translate-ahead").value = "0";
    popup.el("#translate-ahead").fire("change");
    await popup.change("#remember-chapters", true);
    assert.deepEqual(popup.calls.stored, [{ translateAhead: 0 }, { rememberChapters: true }]);
  });
});

// --- Names and terms (Phase 4.6) -------------------------------------------------------

test("the name list is shown, saved when usable, and a bad line is pointed at", async () => {
  const glossary = [{ source: "\u7A7A\u5B50", target: "Sorako" }];
  await withPopup({ settings: { glossary } }, async (popup) => {
    const box = popup.el("#glossary");
    assert.equal(box.value, "\u7A7A\u5B50 = Sorako");
    box.value = "broken line";
    await popup.click("#glossary-save");
    assert.match(popup.el("#glossary-error").textContent, /^Line 1:/);
    assert.deepEqual(popup.store.glossary, glossary);
    box.value = "A = Anna";
    await popup.click("#glossary-save");
    assert.equal(popup.el("#glossary-error").textContent, "");
    assert.deepEqual(popup.store.glossary, [{ source: "A", target: "Anna" }]);
  });
});

// --- redesigned popup ------------------------------------------------------------------

test("the built-in test page leads the site list and cannot be removed", async () => {
  await withPopup({}, async (popup) => {
    const [builtIn] = popup.el("#site-list").children;
    assert.deepEqual(
      builtIn.children.map((child) => child.textContent),
      ["127.0.0.1:8080", "Built-in test page"],
    );
    assert.equal(popup.el("#site-count").textContent, "1");
  });
});

test("the Enabled sites button opens and closes the list", async () => {
  await withPopup({}, async (popup) => {
    const list = popup.el("#site-list");
    const button = popup.el("#sites-button");
    assert.equal(list.hidden, true);
    await popup.click("#sites-button");
    assert.equal(list.hidden, false);
    assert.equal(button.getAttribute("aria-expanded"), "true");
    await popup.click("#sites-button");
    assert.equal(list.hidden, true);
    assert.equal(button.getAttribute("aria-expanded"), "false");
  });
});

test("the site row names the host and says whether the extension is on there", async () => {
  const head = (popup) => [popup.el("#site-host").textContent, popup.el("#site-badge").textContent];
  await withPopup({ tabUrl: `${FIXTURE}/dev/test-site/` }, (popup) => {
    assert.deepEqual(head(popup), ["127.0.0.1:8080", "Always on"]);
  });
  await withPopup({}, (popup) => {
    assert.deepEqual(head(popup), ["reader.example", "Off"]);
  });
  await withPopup({ sites: [{ origin: READER, extraOrigins: [] }] }, (popup) => {
    assert.deepEqual(head(popup), ["reader.example", "On"]);
  });
  await withPopup({ tabUrl: "about:blank" }, (popup) => {
    assert.equal(popup.el("#site-host").textContent, "This page");
    assert.equal(popup.el("#site-badge").hidden, true);
  });
});

test("the status pill says Connected and is named for screen readers", async () => {
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#connection-label").textContent, "Connected");
    assert.equal(popup.el("#check-connection").dataset.state, "connected");
    assert.equal(
      popup.el("#check-connection").getAttribute("aria-label"),
      "Backend: Connected. Check again",
    );
    assert.equal(popup.el("#connection-message").textContent, "Backend connected.");
  });
});

test("a saved backend URL that cannot be used opens the developer options", async () => {
  await withPopup({ settings: { backendUrl: "not a url" } }, (popup) => {
    assert.equal(popup.el(".developer").open, true);
    assert.equal(popup.el("#connection-label").textContent, "Offline");
  });
});

const busyPage = (message) =>
  message.type === "ACT_GET_PAGE_STATUS"
    ? {
        ok: true,
        enabled: true,
        paused: false,
        counts: { success: 1, processing: 1, queued: 4, error: 0 },
        chapter: { total: 10, translated: 1, noText: 0, failed: 0, forgotten: false },
      }
    : { ok: true };

test("chapter progress draws the translated and translating share", async () => {
  await withPopup({ tabMessage: busyPage }, (popup) => {
    assert.equal(popup.el("#chapter-count").textContent, "1 of 10 · 10%");
    assert.equal(popup.el("#progress-done").style.width, "10%");
    assert.equal(popup.el("#progress-busy").style.left, "10%");
    assert.equal(popup.el("#progress-busy").style.width, "10%");
    assert.equal(popup.el("#chapter-progress").getAttribute("aria-valuenow"), "1");
    assert.equal(popup.el("#chapter-progress").getAttribute("aria-valuemax"), "10");
  });
});

test("the page counts are drawn as a legend and still read as a sentence", async () => {
  await withPopup({ tabMessage: busyPage }, (popup) => {
    const legend = popup.el("#page-legend");
    assert.equal(legend.hidden, false);
    const items = legend.children.filter((child) => child.className === "legend-item");
    assert.deepEqual(items.map((item) => item.dataset.key), ["translated", "translating", "queued"]);
    assert.equal(popup.el("#page-status-text").textContent, "1 translated · 1 translating · 4 queued");
    assert.equal(popup.el("#page-status-text").dataset.legend, "true");
  });
});

test("a page that cannot be counted shows its sentence instead of a legend", async () => {
  await withPopup({}, (popup) => {
    assert.equal(popup.el("#page-legend").hidden, true);
    assert.equal(popup.el("#page-status-text").dataset.legend, "false");
  });
});

test("a forgotten chapter has no progress bar", async () => {
  await withPopup({ tabMessage: pageWith({ total: 0, forgotten: true }) }, (popup) => {
    assert.equal(popup.el("#chapter-progress").hidden, true);
    assert.equal(popup.el("#chapter-block").dataset.progress, "false");
    assert.match(popup.el("#chapter-text").textContent, /Chapter forgotten/);
  });
});
