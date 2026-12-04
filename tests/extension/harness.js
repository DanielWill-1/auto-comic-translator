"use strict";

/*
 * Minimal, dependency-free browser harness for the Phase 3.4 content script.
 *
 * It provides just enough DOM, MutationObserver, IntersectionObserver, and
 * `chrome` surface for `extension/content.js`, and loads the real extension
 * modules (`image-detector`, `translation-queue`, `lazy-observer`) inside a
 * `vm` context. The translation client is a stub so tests never touch the
 * backend or load OCR/MT models.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const EXTENSION_DIR = path.join(__dirname, "..", "..", "extension");

function attributeNameFor(datasetKey) {
  return `data-${String(datasetKey).replace(
    /[A-Z]/g,
    (letter) => `-${letter.toLowerCase()}`,
  )}`;
}

function matchesSelector(element, selector) {
  if (!element || element.nodeType !== 1) {
    return false;
  }
  let rest = String(selector).trim();

  const attributeMatch = rest.match(/\[([a-zA-Z0-9-]+)(?:="([^"]*)")?\]/);
  if (attributeMatch) {
    rest = rest.replace(attributeMatch[0], "");
    if (!element.hasAttribute(attributeMatch[1])) {
      return false;
    }
    if (
      attributeMatch[2] !== undefined &&
      element.getAttribute(attributeMatch[1]) !== attributeMatch[2]
    ) {
      return false;
    }
  }

  const classMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
  for (const token of classMatches) {
    if (!String(element.className).split(/\s+/).includes(token.slice(1))) {
      return false;
    }
  }
  rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, "").trim();

  return !rest || element.tagName === rest.toUpperCase();
}

function descendants(root) {
  const found = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        found.push(child);
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeType = 1;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.className = "";
    this.textContent = "";
    this.style = {};
    this.isConnected = true;
    this.rect = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
    this.clientWidth = 0;
    this.clientHeight = 0;
    this.clientLeft = 0;
    this.clientTop = 0;
    this.listeners = new Map();

    const attributes = this.attributes;
    this.dataset = new Proxy(
      {},
      {
        get: (_target, key) => attributes.get(attributeNameFor(key)),
        set: (_target, key, value) => {
          attributes.set(attributeNameFor(key), String(value));
          return true;
        },
        has: (_target, key) => attributes.has(attributeNameFor(key)),
        deleteProperty: (_target, key) => {
          attributes.delete(attributeNameFor(key));
          return true;
        },
      },
    );
  }

  get firstElementChild() {
    return this.childNodes[0] || null;
  }

  get nextSibling() {
    if (!this.parentNode) {
      return null;
    }
    const index = this.parentNode.childNodes.indexOf(this);
    return index >= 0 ? this.parentNode.childNodes[index + 1] || null : null;
  }

  get classList() {
    const element = this;
    const names = () => String(element.className).split(/\s+/).filter(Boolean);
    const write = (list) => {
      element.className = list.join(" ");
    };
    return {
      add: (...tokens) => {
        const list = names();
        for (const token of tokens) {
          if (!list.includes(token)) {
            list.push(token);
          }
        }
        write(list);
      },
      remove: (...tokens) => {
        write(names().filter((name) => !tokens.includes(name)));
      },
      contains: (token) => names().includes(token),
      toggle: (token, force) => {
        const has = names().includes(token);
        const shouldAdd = force === undefined ? !has : Boolean(force);
        if (shouldAdd && !has) {
          element.classList.add(token);
        } else if (!shouldAdd && has) {
          element.classList.remove(token);
        }
        return shouldAdd;
      },
      toString: () => names().join(" "),
    };
  }

  get offsetParent() {
    let node = this.parentNode;
    while (node) {
      const position = node.style?.position;
      if (
        position === "relative" ||
        position === "absolute" ||
        position === "fixed"
      ) {
        return node;
      }
      node = node.parentNode;
    }
    return this === this.ownerDocument.body ? null : this.ownerDocument.body;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  detach() {
    if (this.parentNode) {
      const index = this.parentNode.childNodes.indexOf(this);
      if (index >= 0) {
        this.parentNode.childNodes.splice(index, 1);
      }
      this.parentNode = null;
    }
  }

  adopt(node) {
    // Real DOM insertion moves an already-attached node instead of duplicating
    // it, so a node can never appear twice in childNodes.
    node.detach();
    node.parentNode = this;
    node.isConnected = true;
    this.childNodes.push(node);
  }

  append(...nodes) {
    for (const node of nodes) {
      this.adopt(node);
    }
  }

  insertBefore(node, reference) {
    node.detach();
    let index = -1;
    if (reference !== null && reference !== undefined) {
      index = this.childNodes.indexOf(reference);
    }
    if (index < 0) {
      this.childNodes.push(node);
    } else {
      this.childNodes.splice(index, 0, node);
    }
    node.parentNode = this;
    node.isConnected = true;
    return node;
  }

  replaceChildren(...nodes) {
    this.childNodes = [];
    for (const node of nodes) {
      this.adopt(node);
    }
  }

  insertAdjacentElement(position, element) {
    const parent = this.parentNode;
    if (!parent || position !== "afterend") {
      return null;
    }
    const index = parent.childNodes.indexOf(this);
    parent.childNodes.splice(index + 1, 0, element);
    element.parentNode = parent;
    element.isConnected = true;
    return element;
  }

  remove() {
    if (this.parentNode) {
      const index = this.parentNode.childNodes.indexOf(this);
      if (index >= 0) {
        this.parentNode.childNodes.splice(index, 1);
      }
    }
    this.parentNode = null;
    this.isConnected = false;
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  removeEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    this.listeners.set(
      type,
      handlers.filter((entry) => entry !== handler),
    );
  }

  dispatch(type, event) {
    for (const handler of this.listeners.get(type) || []) {
      handler(event);
    }
    return event;
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  querySelectorAll(selector) {
    return descendants(this).filter((element) =>
      matchesSelector(element, selector),
    );
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (matchesSelector(node, selector)) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  getClientRects() {
    return this.rect.width > 0 ? [this.rect] : [];
  }

  getComputedStyle() {
    return {
      display: this.style?.display || "block",
      visibility: this.style?.visibility || "visible",
      opacity: this.style?.opacity ?? "1",
      contentVisibility: "visible",
      objectFit: this.style?.objectFit || "fill",
    };
  }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.documentElement.append(this.body);
    this.listeners = new Map();
    this.activeElement = null;
  }

  get images() {
    return this.querySelectorAll("img");
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  createElementNS(_namespace, tagName) {
    return new FakeElement(tagName, this);
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) || [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  dispatch(type, event) {
    for (const handler of this.listeners.get(type) || []) {
      handler(event);
    }
    return event;
  }

  querySelectorAll(selector) {
    return descendants(this.documentElement).filter((element) =>
      matchesSelector(element, selector),
    );
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class FakeIntersectionObserver {
  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.targets = [];
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target) {
    if (!this.targets.includes(target)) {
      this.targets.push(target);
    }
  }

  unobserve(target) {
    this.targets = this.targets.filter((entry) => entry !== target);
  }

  disconnect() {
    this.targets = [];
  }

  enter(target) {
    this.callback([{ target, isIntersecting: true }], this);
  }

  leave(target) {
    this.callback([{ target, isIntersecting: false }], this);
  }
}
FakeIntersectionObserver.instances = [];

class FakeMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.observing = false;
    FakeMutationObserver.instances.push(this);
  }

  observe(target, options) {
    this.target = target;
    this.options = options;
    this.observing = true;
  }

  disconnect() {
    this.observing = false;
  }

  trigger(records) {
    if (!this.observing) {
      return;
    }
    // Real MutationRecords always expose both node lists.
    const normalized = records.map((record) => ({
      addedNodes: [],
      removedNodes: [],
      ...record,
    }));
    this.callback(normalized, this);
  }
}
FakeMutationObserver.instances = [];

class FakeResizeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
    this.disconnected = false;
    FakeResizeObserver.instances.push(this);
  }

  observe(target) {
    if (!this.targets.includes(target)) {
      this.targets.push(target);
    }
  }

  unobserve(target) {
    this.targets = this.targets.filter((entry) => entry !== target);
  }

  disconnect() {
    this.disconnected = true;
    this.targets = [];
  }

  trigger() {
    this.callback(
      this.targets.map((target) => ({ target, contentRect: target.rect })),
      this,
    );
  }
}
FakeResizeObserver.instances = [];

function successResult() {
  return {
    payload: {
      api_version: "1",
      source_language: "ja",
      target_language: "en",
      image: { width: 436, height: 654 },
      regions: [
        {
          original_text: "こんにちは",
          translated_text: "Hello",
          translation_status: "ok",
          source_language: "ja",
          bbox: { x1: 4, y1: 8, x2: 40, y2: 60 },
        },
      ],
    },
    requestId: "11111111-1111-1111-1111-111111111111",
  };
}

function createEnvironment(options = {}) {
  FakeIntersectionObserver.instances = [];
  FakeMutationObserver.instances = [];
  FakeResizeObserver.instances = [];

  const document = new FakeDocument();
  const logs = [];
  const translateCalls = [];
  const fetchCalls = [];
  const scrollCalls = [];

  class TranslationError extends Error {
    constructor(kind, message, requestId = null, details = {}) {
      super(message);
      this.name = "TranslationError";
      this.kind = kind;
      this.requestId = requestId;
      this.status = Number.isInteger(details?.status) ? details.status : null;
      this.code = typeof details?.code === "string" ? details.code : null;
    }
  }

  const makeError = (kind, message, requestId = null, details = {}) =>
    new TranslationError(kind, message, requestId, details);

  // Timers of one second or more (queue recovery polling, the self-clearing
  // badge) are captured so tests can run them on demand; short timers stay real.
  const timers = new Map();
  let nextTimerId = 1_000_000;
  const sandboxSetTimeout = (callback, ms, ...args) => {
    if (ms >= 1000) {
      const id = nextTimerId++;
      timers.set(id, { callback, ms });
      return id;
    }
    return setTimeout(callback, ms, ...args);
  };
  const sandboxClearTimeout = (id) => {
    if (timers.has(id)) {
      timers.delete(id);
    } else {
      clearTimeout(id);
    }
  };

  const healthCalls = [];
  const workerFetchCalls = [];
  const runtimeListeners = [];

  const translationApi = {
    TRANSLATION_TIMEOUT_MS: 60_000,
    TranslationError,
    async translateImage(call) {
      translateCalls.push(call);
      if (typeof options.translate === "function") {
        return options.translate(call, makeError);
      }
      return successResult();
    },
  };

  const fetchImpl =
    options.fetch ||
    (async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }),
    }));

  const storage = {
    enabled: true,
    sourceLanguage: "ja",
    backendUrl: "http://127.0.0.1:8000",
    // Most tests describe the development card, so Developer mode is on unless a
    // test turns it off.
    debugMode: true,
    // Reading ahead is off so that tests about lazy translation see only the images
    // they bring near the viewport; the chapter tests turn it on.
    translateAhead: 0,
    ...(options.storage || {}),
  };
  const changeListeners = [];
  const storageWrites = [];
  const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  const failStorage = () => {
    if (options.brokenStorage) {
      throw new Error("storage unavailable");
    }
  };
  const emitChanges = (changes) => {
    for (const listener of changeListeners) {
      listener(changes, "local");
    }
  };
  // Enough of chrome.storage.local: get(defaults | key | null), set, remove.
  const storageArea = {
    get: async (query) => {
      if (query === null || typeof query === "string") {
        failStorage();
        if (query === null) {
          return copy(storage);
        }
        return Object.hasOwn(storage, query) ? { [query]: copy(storage[query]) } : {};
      }
      return { ...query, ...copy(storage) };
    },
    set: async (values) => {
      failStorage();
      storageWrites.push(copy(values));
      Object.assign(storage, copy(values));
    },
    remove: async (keys) => {
      failStorage();
      const changes = {};
      for (const key of [keys].flat()) {
        if (Object.hasOwn(storage, key)) {
          changes[key] = { oldValue: storage[key] };
          delete storage[key];
        }
      }
      emitChanges(changes);
    },
  };

  const chromeStub = {
    storage: {
      local: storageArea,
      onChanged: {
        addListener: (listener) => changeListeners.push(listener),
      },
    },
    runtime: {
      id: "test-extension",
      sendMessage: async (message) => {
        if (message?.type === "ACT_FETCH_IMAGE") {
          workerFetchCalls.push(message);
          return typeof options.workerFetch === "function"
            ? options.workerFetch(message)
            : { ok: false, reason: "permission" };
        }
        if (message?.type === "ACT_CHECK_BACKEND") {
          healthCalls.push(message);
          const online =
            typeof options.health === "function" ? await options.health() : true;
          return { ok: online === true };
        }
        return undefined;
      },
      onMessage: { addListener: (listener) => runtimeListeners.push(listener) },
    },
  };

  const sandbox = {
    console: {
      info: (...args) => logs.push(["info", ...args]),
      warn: (...args) => logs.push(["warn", ...args]),
      error: (...args) => logs.push(["error", ...args]),
      log: (...args) => logs.push(["log", ...args]),
    },
    setTimeout: sandboxSetTimeout,
    clearTimeout: sandboxClearTimeout,
    AbortController,
    Blob,
    URL,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
    crypto: globalThis.crypto,
    document,
    location: {
      origin: options.pageOrigin || "http://127.0.0.1:8080",
      href: options.pageHref || `${options.pageOrigin || "http://127.0.0.1:8080"}/reader.html`,
    },
    chrome: chromeStub,
    Element: FakeElement,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    MutationObserver: FakeMutationObserver,
    IntersectionObserver: FakeIntersectionObserver,
    ResizeObserver: FakeResizeObserver,
    getComputedStyle: (element) => element.getComputedStyle(),
    fetch: async (url, init) => {
      fetchCalls.push({ url, init });
      return fetchImpl(url, init);
    },
  };

  const context = vm.createContext(sandbox);
  const load = (relativePath) => {
    const filename = path.join(EXTENSION_DIR, relativePath);
    vm.runInContext(fs.readFileSync(filename, "utf8"), context, { filename });
  };

  load("lib/image-detector.js");
  load("lib/error-info.js");
  load("lib/translation-queue.js");
  load("lib/lazy-observer.js");
  load("lib/typesetting.js");
  load("lib/overlay-renderer.js");
  load("lib/status-badge.js");
  load("lib/theme.js");
  load("lib/translation-feed.js");
  load("lib/chapter-store.js");
  sandbox.ACTTranslationApi = translationApi;
  load("content.js");

  const flush = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  return {
    document,
    sandbox,
    logs,
    translateCalls,
    fetchCalls,
    scrollCalls,
    makeError,
    flush,
    healthCalls,
    workerFetchCalls,
    storage,
    storageWrites,
    storageArea,
    // Send the content script a message, as the popup does, and await its answer.
    message(message, sender = { id: "test-extension" }) {
      return new Promise((resolve) => {
        let waiting = false;
        const respond = (value) =>
          resolve(value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
        for (const listener of runtimeListeners) {
          waiting = listener(message, sender, respond) === true || waiting;
        }
        if (!waiting) {
          setTimeout(() => resolve(undefined), 0);
        }
      });
    },
    chapterRecords() {
      return Object.entries(storage)
        .filter(([key]) => key.startsWith("actChapter:"))
        .map(([, value]) => JSON.parse(JSON.stringify(value)));
    },
    async ready() {
      await flush();
    },
    // Captured timers (>= 1 s): recovery polling and the self-clearing badge.
    pendingTimers() {
      return [...timers.values()].map((timer) => timer.ms);
    },
    async runTimer(ms) {
      const entry = [...timers].find(([, timer]) => ms === undefined || timer.ms === ms);
      if (!entry) {
        throw new Error(`no pending timer${ms === undefined ? "" : ` of ${ms} ms`}`);
      }
      timers.delete(entry[0]);
      entry[1].callback();
      await flush();
      await flush();
    },
    badges() {
      return document.querySelectorAll('[data-act-status-badge="true"]');
    },
    badgeKinds() {
      return this.badges().map((badge) => badge.dataset.actBadgeKind);
    },
    // Ask the content script for its page status, as the popup does.
    pageStatus(sender = { id: "test-extension" }) {
      let response;
      for (const listener of runtimeListeners) {
        listener({ type: "ACT_GET_PAGE_STATUS" }, sender, (value) => {
          response = value;
        });
      }
      // The response was built inside the vm sandbox, whose Object prototype
      // differs from this realm's; a JSON round trip makes deepEqual meaningful.
      return response === undefined ? undefined : JSON.parse(JSON.stringify(response));
    },
    addImage({
      naturalWidth = 436,
      naturalHeight = 654,
      complete = true,
      renderedWidth = 400,
      renderedHeight = 600,
      src = "http://127.0.0.1:8080/comic-page.png",
      connected = true,
      parent = document.body,
    } = {}) {
      const image = new FakeElement("img", document);
      image.naturalWidth = naturalWidth;
      image.naturalHeight = naturalHeight;
      image.complete = complete;
      image.src = src;
      image.currentSrc = src;
      image.rect = {
        width: renderedWidth,
        height: renderedHeight,
        top: 0,
        left: 0,
        right: renderedWidth,
        bottom: renderedHeight,
      };
      image.clientWidth = renderedWidth;
      image.clientHeight = renderedHeight;
      image.clientLeft = 0;
      image.clientTop = 0;
      image.scrollIntoView = (options) => scrollCalls.push({ image, options });
      if (connected) {
        parent.append(image);
      } else {
        image.isConnected = false;
      }
      return image;
    },
    altClick(image) {
      return document.dispatch("click", {
        altKey: true,
        button: 0,
        target: image,
        preventDefault() {},
        stopPropagation() {},
      });
    },
    click(image) {
      return document.dispatch("click", {
        altKey: false,
        button: 0,
        target: image,
        preventDefault() {},
        stopPropagation() {},
      });
    },
    lastIntersectionObserver() {
      // The lazy prefetch observer (rootMargin "800px 0px"), not the feed's
      // own activity observer.
      return (
        FakeIntersectionObserver.instances.find(
          (observer) => observer.options?.rootMargin === "800px 0px",
        ) || null
      );
    },
    feedActivityObserver() {
      return (
        FakeIntersectionObserver.instances.find(
          (observer) => observer.options?.rootMargin?.includes("-45%"),
        ) || null
      );
    },
    lastMutationObserver() {
      return FakeMutationObserver.instances.at(-1) || null;
    },
    changeSetting(key, value) {
      storage[key] = value;
      for (const listener of changeListeners) {
        listener({ [key]: { newValue: value } }, "local");
      }
    },
    cards() {
      return document.querySelectorAll('[data-act-debug-ui="true"]');
    },
    overlays() {
      return document.querySelectorAll('[data-act-overlay-layer="true"]');
    },
    overlayRegions() {
      return document.querySelectorAll('[data-act-translation-region="true"]');
    },
    feedShell() {
      return document.querySelectorAll('[data-act-feed="true"]')[0] || null;
    },
    feedEntries() {
      return document.querySelectorAll('[data-act-feed-entry="true"]');
    },
    feedToggle() {
      return document.querySelectorAll('[data-act-feed-toggle="true"]')[0] || null;
    },
    clickFeedToggle() {
      const toggle = document.querySelectorAll(".act-feed-toggle")[0];
      if (toggle) {
        toggle.dispatch("click", {
          preventDefault() {},
          stopPropagation() {},
        });
      }
      return toggle || null;
    },
    clickFeedEntry(index) {
      const entry = document.querySelectorAll(".act-feed-entry-header")[index];
      if (entry) {
        entry.dispatch("click", {
          preventDefault() {},
          stopPropagation() {},
        });
      }
      return entry || null;
    },
    resizeObservers() {
      return FakeResizeObserver.instances;
    },
  };
}

/*
 * Minimal environment for the overlay renderer on its own (no content script).
 * Exposes the renderer module's pure helpers plus a configured renderer.
 */
function createOverlayEnvironment({ typesetting = false, smart = true } = {}) {
  FakeResizeObserver.instances = [];
  const document = new FakeDocument();
  const sandbox = {
    console: { info() {}, warn() {}, error() {}, log() {} },
    setTimeout,
    clearTimeout,
    document,
    Element: FakeElement,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    ResizeObserver: FakeResizeObserver,
    getComputedStyle: (element) => element.getComputedStyle(),
  };
  const context = vm.createContext(sandbox);
  if (typesetting) {
    vm.runInContext(
      fs.readFileSync(path.join(EXTENSION_DIR, "lib/typesetting.js"), "utf8"),
      context,
      { filename: "lib/typesetting.js" },
    );
  }
  vm.runInContext(
    fs.readFileSync(path.join(EXTENSION_DIR, "lib/overlay-renderer.js"), "utf8"),
    context,
    { filename: "lib/overlay-renderer.js" },
  );

  const api = sandbox.ACTOverlayRenderer;
  const events = [];
  const renderer = api.createOverlayRenderer({
    smart,
    onEvent: (event, detail) => events.push({ event, ...detail }),
  });

  return {
    document,
    api,
    renderer,
    events,
    resizeObservers: () => FakeResizeObserver.instances,
    addImage({
      naturalWidth = 1000,
      naturalHeight = 2000,
      renderedWidth = 500,
      renderedHeight = 1000,
      left = 0,
      top = 0,
      objectFit = "fill",
      parent = document.body,
      connected = true,
    } = {}) {
      const image = new FakeElement("img", document);
      image.naturalWidth = naturalWidth;
      image.naturalHeight = naturalHeight;
      image.complete = true;
      image.src = "http://127.0.0.1:8080/comic.png";
      image.currentSrc = image.src;
      image.rect = {
        width: renderedWidth,
        height: renderedHeight,
        top,
        left,
        right: left + renderedWidth,
        bottom: top + renderedHeight,
      };
      image.clientWidth = renderedWidth;
      image.clientHeight = renderedHeight;
      image.style.objectFit = objectFit;
      if (connected) {
        parent.append(image);
      } else {
        image.isConnected = false;
      }
      return image;
    },
    layers() {
      return document.querySelectorAll('[data-act-overlay-layer="true"]');
    },
    regions() {
      return document.querySelectorAll('[data-act-translation-region="true"]');
    },
  };
}

/*
 * Minimal environment for the status badges on their own, with a controllable
 * timer so the self-clearing "no text found" badge can be tested without waiting.
 */
function createBadgeEnvironment({ onRetry } = {}) {
  FakeResizeObserver.instances = [];
  const document = new FakeDocument();
  const sandbox = {
    console: { info() {}, warn() {}, error() {}, log() {} },
    document,
    Element: FakeElement,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    ResizeObserver: FakeResizeObserver,
    getComputedStyle: (element) => element.getComputedStyle(),
  };
  const context = vm.createContext(sandbox);
  for (const file of ["lib/overlay-renderer.js", "lib/status-badge.js"]) {
    vm.runInContext(fs.readFileSync(path.join(EXTENSION_DIR, file), "utf8"), context, {
      filename: file,
    });
  }

  const timers = new Map();
  let nextTimerId = 1;
  const events = [];
  const retried = [];
  const badges = sandbox.ACTStatusBadge.createStatusBadges({
    setTimer: (callback, ms) => {
      const id = nextTimerId++;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    onRetry: (image) => {
      retried.push(image);
      onRetry?.(image);
    },
    onEvent: (event, detail) => events.push({ event, ...detail }),
  });

  return {
    document,
    api: sandbox.ACTStatusBadge,
    badges,
    events,
    retried,
    timers,
    runTimers() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id);
        timer.callback();
      }
    },
    resizeObservers: () => FakeResizeObserver.instances,
    addImage({
      naturalWidth = 1000,
      naturalHeight = 2000,
      renderedWidth = 500,
      renderedHeight = 1000,
      left = 0,
      top = 0,
      objectFit = "fill",
      parent = document.body,
    } = {}) {
      const image = new FakeElement("img", document);
      image.naturalWidth = naturalWidth;
      image.naturalHeight = naturalHeight;
      image.complete = true;
      image.rect = {
        width: renderedWidth,
        height: renderedHeight,
        top,
        left,
        right: left + renderedWidth,
        bottom: top + renderedHeight,
      };
      image.clientWidth = renderedWidth;
      image.clientHeight = renderedHeight;
      image.style.objectFit = objectFit;
      parent.append(image);
      return image;
    },
    layers: () => document.querySelectorAll('[data-act-badge-layer="true"]'),
    badgeElements: () => document.querySelectorAll('[data-act-status-badge="true"]'),
  };
}

/*
 * Minimal environment for the translation feed on its own (no content script).
 */
function createFeedEnvironment() {
  FakeIntersectionObserver.instances = [];
  const document = new FakeDocument();
  const scrollCalls = [];
  const sandbox = {
    console: { info() {}, warn() {}, error() {}, log() {} },
    setTimeout,
    clearTimeout,
    document,
    Element: FakeElement,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    IntersectionObserver: FakeIntersectionObserver,
    getComputedStyle: (element) => element.getComputedStyle(),
  };
  const context = vm.createContext(sandbox);
  for (const name of ["lib/theme.js", "lib/translation-feed.js"]) {
    vm.runInContext(fs.readFileSync(path.join(EXTENSION_DIR, name), "utf8"), context, {
      filename: name,
    });
  }

  const api = sandbox.ACTTranslationFeed;
  const events = [];
  const themeChanges = [];
  const feed = api.createTranslationFeed({
    onEvent: (event, detail) => events.push({ event, ...detail }),
    onThemeChange: (preference) => themeChanges.push(preference),
  });

  return {
    document,
    api,
    feed,
    events,
    themeChanges,
    scrollCalls,
    addImage({
      naturalWidth = 436,
      naturalHeight = 654,
      renderedWidth = 400,
      renderedHeight = 600,
      src = "http://127.0.0.1:8080/comic.png",
      parent = document.body,
      connected = true,
    } = {}) {
      const image = new FakeElement("img", document);
      image.naturalWidth = naturalWidth;
      image.naturalHeight = naturalHeight;
      image.complete = true;
      image.src = src;
      image.currentSrc = src;
      image.rect = {
        width: renderedWidth,
        height: renderedHeight,
        top: 0,
        left: 0,
        right: renderedWidth,
        bottom: renderedHeight,
      };
      image.clientWidth = renderedWidth;
      image.clientHeight = renderedHeight;
      image.scrollIntoView = (options) => scrollCalls.push({ image, options });
      if (connected) {
        parent.append(image);
      } else {
        image.isConnected = false;
      }
      return image;
    },
    shell() {
      return document.querySelectorAll('[data-act-feed="true"]')[0] || null;
    },
    toggleButton() {
      return document.querySelectorAll(".act-feed-toggle")[0] || null;
    },
    closeButton() {
      return document.querySelectorAll(".act-feed-close")[0] || null;
    },
    entries() {
      return document.querySelectorAll('[data-act-feed-entry="true"]');
    },
    activityObserver() {
      return FakeIntersectionObserver.instances.at(-1) || null;
    },
  };
}

module.exports = {
  createEnvironment,
  createOverlayEnvironment,
  createBadgeEnvironment,
  createFeedEnvironment,
  successResult,
  FakeElement,
};
