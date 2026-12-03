/*
 * Phase 4.4 — chapter state.
 *
 * A chapter is a page URL without its fragment and tracking parameters. For each chapter
 * the extension remembers which comic images it has seen, in page order, and how each one
 * went, so a reload can bring translations back at once and the popup can show progress.
 *
 * No translation results are stored here: the backend's cache already holds them, and a
 * "done" image is simply asked for again.
 *
 * Each chapter has its own storage key, so tabs reading different chapters cannot
 * overwrite each other. Storage failures never reach the caller: forgetting progress
 * must not stop translation.
 */
(() => {
  const KEY_PREFIX = "actChapter:";
  const MAX_CHAPTERS = 50;
  const CHAPTERS_WHEN_FULL = 10;
  const MAX_IMAGES = 500;
  const MAX_URL_LENGTH = 2048;
  const STATUS = Object.freeze({
    PENDING: "pending",
    DONE: "done",
    FAILED: "failed",
    EMPTY: "no-text",
  });
  const STATUS_VALUES = new Set(Object.values(STATUS));
  const TRACKING_PARAMETERS = new Set([
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "yclid",
    "igshid",
    "mc_cid",
    "mc_eid",
    "_ga",
    "_gl",
  ]);

  function webUrl(value, base) {
    if (typeof value !== "string" || value.length === 0) {
      return null;
    }
    try {
      const url = base ? new URL(value, base) : new URL(value);
      return url.protocol === "http:" || url.protocol === "https:" ? url : null;
    } catch {
      return null;
    }
  }

  // The identity of the chapter shown at `href`, or null for anything not on the web.
  function chapterIdFor(href) {
    const url = webUrl(href);
    if (!url) {
      return null;
    }
    url.hash = "";
    url.username = "";
    url.password = "";
    for (const name of [...url.searchParams.keys()]) {
      const lower = name.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMETERS.has(lower)) {
        url.searchParams.delete(name);
      }
    }
    url.searchParams.sort();
    return url.href.length <= MAX_URL_LENGTH ? url.href : null;
  }

  // Query parameters that sign or expire a link and change on every load while the
  // image stays the same.
  const SIGNING_PARAMETERS = new Set([
    "token",
    "signature",
    "sig",
    "expires",
    "policy",
    "key-pair-id",
    "hmac",
  ]);

  // The identity of an image within a chapter. `data:` and `blob:` sources have none that
  // survives a reload (and a data URL can be megabytes), so they are not remembered.
  // The identity is only for the record; the image is always fetched from its real source.
  function imageIdFor(source, base) {
    const url = webUrl(source, base);
    if (!url) {
      return null;
    }
    url.hash = "";
    for (const name of [...url.searchParams.keys()]) {
      const lower = name.toLowerCase();
      if (
        SIGNING_PARAMETERS.has(lower) ||
        lower.startsWith("x-amz-") ||
        lower.startsWith("x-goog-")
      ) {
        url.searchParams.delete(name);
      }
    }
    return url.href.length <= MAX_URL_LENGTH ? url.href : null;
  }

  const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);

  function readImages(value) {
    const images = new Map();
    if (!Array.isArray(value)) {
      return images;
    }
    for (const entry of value.slice(0, MAX_IMAGES)) {
      if (typeof entry?.src !== "string" || !STATUS_VALUES.has(entry.status)) {
        continue;
      }
      images.set(entry.src, {
        src: entry.src,
        status: entry.status,
        variant: typeof entry.variant === "string" ? entry.variant : null,
        position: finiteOr(entry.position, images.size),
      });
    }
    return images;
  }

  async function chapterKeys(storage) {
    const everything = await storage.get(null);
    return Object.entries(everything || {}).filter(([key]) => key.startsWith(KEY_PREFIX));
  }

  // Keep the MAX_CHAPTERS most recently visited chapters.
  async function evictOldChapters(storage, limit = MAX_CHAPTERS) {
    const entries = await chapterKeys(storage);
    if (entries.length <= limit) {
      return 0;
    }
    const oldest = entries
      .sort((a, b) => finiteOr(a[1]?.lastVisited, 0) - finiteOr(b[1]?.lastVisited, 0))
      .slice(0, entries.length - limit)
      .map(([key]) => key);
    await storage.remove(oldest);
    return oldest.length;
  }

  async function clearAllChapters(storage) {
    const keys = (await chapterKeys(storage)).map(([key]) => key);
    if (keys.length > 0) {
      await storage.remove(keys);
    }
    return keys.length;
  }

  async function countChapters(storage) {
    return (await chapterKeys(storage)).length;
  }

  /*
   * The record of one chapter for as long as the page shows it.
   *
   * `variant` (language and OCR profile) is recorded with each outcome: a page translated
   * from another language, or with other models, does not count as done for this one.
   */
  function createChapterTracker({ storage, id, getTitle = () => "", now = () => Date.now() }) {
    const key = `${KEY_PREFIX}${id}`;
    let images = new Map();
    // Images an earlier visit left "done" (source -> variant), until this view has its
    // own outcome for them. These are what a reload brings back at once.
    const earlier = new Map();
    let furthest = -1;
    let stopped = false;
    let loaded = false;
    let readable = true;
    let dirty = false;
    let writing = null;
    let evicted = false;
    let loading = null;

    function load() {
      loading ??= (async () => {
        try {
          const stored = (await storage.get(key))?.[key];
          if (stored && stored.id === id) {
            const remembered = readImages(stored.images);
            for (const entry of remembered.values()) {
              if (entry.status === STATUS.DONE) {
                earlier.set(entry.src, entry.variant);
              }
            }
            // Images seen while loading keep their current place on the page.
            for (const [src, seen] of images) {
              const before = remembered.get(src);
              if (!before) {
                remembered.set(src, seen);
              } else if (seen.status === STATUS.PENDING) {
                before.position = seen.position;
              } else {
                remembered.set(src, seen);
              }
            }
            images = remembered;
            furthest = Math.max(furthest, finiteOr(stored.furthest, -1));
          }
        } catch {
          // Unreadable storage: remember in memory only, and never overwrite what is there.
          readable = false;
        }
        loaded = true;
      })();
      return loading;
    }

    function snapshot() {
      return {
        v: 1,
        id,
        title: String(getTitle() || "").slice(0, 200),
        lastVisited: now(),
        furthest,
        images: [...images.values()]
          .sort((a, b) => a.position - b.position)
          .map((entry) => ({ ...entry })),
      };
    }

    async function write() {
      await load();
      while (dirty && !stopped && readable) {
        dirty = false;
        try {
          await storage.set({ [key]: snapshot() });
          if (!evicted) {
            evicted = true;
            await evictOldChapters(storage);
          }
        } catch {
          // A full or failing store loses progress, nothing else. If it is full, make
          // room: settings share it and must keep saving.
          try {
            await evictOldChapters(storage, CHAPTERS_WHEN_FULL);
          } catch {
            // The store is not usable at all.
          }
        }
      }
      writing = null;
    }

    // Writes are serialized and coalesced: any number of changes made while one write is
    // in flight become a single following write.
    function persist() {
      if (stopped) {
        return;
      }
      dirty = true;
      writing ??= write();
    }

    function see(source, position) {
      if (stopped || typeof source !== "string") {
        return false;
      }
      const entry = images.get(source);
      if (entry) {
        if (entry.position === position) {
          return true;
        }
        entry.position = position;
      } else {
        if (images.size >= MAX_IMAGES) {
          return false;
        }
        images.set(source, { src: source, status: STATUS.PENDING, variant: null, position });
      }
      persist();
      return true;
    }

    function mark(source, status, variant) {
      const entry = images.get(source);
      if (stopped || !entry || !STATUS_VALUES.has(status)) {
        return false;
      }
      entry.status = status;
      entry.variant = variant;
      earlier.delete(source);
      persist();
      return true;
    }

    function reached(position) {
      if (stopped || !(position > furthest)) {
        return;
      }
      furthest = position;
      persist();
    }

    function statusOf(source, variant) {
      const entry = images.get(source);
      if (!entry) {
        return null;
      }
      return entry.variant === null || entry.variant === variant ? entry.status : STATUS.PENDING;
    }

    function doneEarlier(source, variant) {
      return !stopped && earlier.get(source) === variant;
    }

    function summary(variant) {
      const counts = { total: images.size, translated: 0, failed: 0, noText: 0 };
      for (const source of images.keys()) {
        const status = statusOf(source, variant);
        if (status === STATUS.DONE) {
          counts.translated += 1;
        } else if (status === STATUS.EMPTY) {
          counts.noText += 1;
        } else if (status === STATUS.FAILED) {
          counts.failed += 1;
        }
      }
      return { ...counts, furthest, forgotten: stopped };
    }

    // Stop recording for the rest of this page view (the record was cleared elsewhere,
    // or the page moved on to another chapter). Nothing is written or removed.
    function stop() {
      stopped = true;
      dirty = false;
    }

    async function forget() {
      stop();
      images = new Map();
      furthest = -1;
      try {
        await writing;
        await storage.remove(key);
      } catch {
        // Nothing to do: it will age out of the list of chapters.
      }
    }

    return Object.freeze({
      id,
      key,
      load,
      see,
      mark,
      reached,
      statusOf,
      doneEarlier,
      summary,
      stop,
      forget,
      isLoaded: () => loaded,
      isStopped: () => stopped,
      idle: async () => {
        await loading;
        await writing;
      },
    });
  }

  globalThis.ACTChapterStore = Object.freeze({
    KEY_PREFIX,
    MAX_CHAPTERS,
    MAX_IMAGES,
    STATUS,
    chapterIdFor,
    imageIdFor,
    createChapterTracker,
    evictOldChapters,
    clearAllChapters,
    countChapters,
  });
})();
