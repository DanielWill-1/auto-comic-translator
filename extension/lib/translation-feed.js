/*
 * Phase 3.6 — translation feed.
 *
 * A compact, collapsible, page-overlaying panel that lists the translated
 * regions of every translated comic image in DOM reading order.
 *
 * It is a *view* over results that already exist: the per-image validated API v1
 * payloads stored by the Phase 3.4 queue. It never OCRs, translates, or fetches
 * anything, and it never modifies the comic reader's layout.
 *
 * Ordering is DOM order (live `document.images` index), not completion order, so
 * lazily translated images that finish out of order still read in page order.
 *
 * All OCR/translated strings are inserted with `textContent`; nothing from the
 * backend is ever interpreted as markup.
 */
(() => {
  const LANGUAGE_LABELS = Object.freeze({
    auto: "Auto",
    ja: "Japanese",
    ko: "Korean",
    zh: "Chinese",
    "zh-Hans": "Chinese (Simplified)",
    "zh-Hant": "Chinese (Traditional)",
    en: "English",
  });
  // Only an image crossing the middle band of the viewport counts as "current".
  const ACTIVITY_ROOT_MARGIN = "-45% 0px -45% 0px";
  const FALLBACK_NOTE = "Translation unavailable — showing original text";
  const ACTIVE_CLASS = "act-feed-entry-active";
  const SVG_NS = "http://www.w3.org/2000/svg";
  // 24x24 line icons, the same drawing style as the popup's.
  const ICONS = Object.freeze({
    sun: [
      "M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z",
      "M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1",
    ],
    moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"],
    close: ["M6 6l12 12M18 6L6 18"],
  });

  function defaultLabelFor(code) {
    if (typeof code !== "string" || code === "") {
      return "Unknown";
    }
    return LANGUAGE_LABELS[code] || code;
  }

  function createTranslationFeed({
    document: doc = globalThis.document,
    intersectionObserverFactory = globalThis.IntersectionObserver,
    labelFor = defaultLabelFor,
    onEvent = () => {},
    themeApi = globalThis.ACTTheme,
    theme = "system",
    onThemeChange = () => {},
  } = {}) {
    if (!doc) {
      throw new TypeError("A document is required to build the translation feed.");
    }

    const records = new Map();
    let shell = null;
    let toggleButton = null;
    let closeButton = null;
    let themeButton = null;
    let summaryElement = null;
    let toggleCount = null;
    let themePreference = theme;
    let stopWatchingSystem = null;
    let listElement = null;
    let emptyMessage = null;
    let open = false;
    let currentImage = null;
    let activityObserver = null;
    let sequenceCounter = 0;

    function orderIndexOf(image) {
      const images = doc.images;
      for (let index = 0; index < images.length; index += 1) {
        if (images[index] === image) {
          return index;
        }
      }
      return Number.MAX_SAFE_INTEGER;
    }

    function sortedRecords() {
      return [...records.values()].sort((left, right) => {
        const difference = orderIndexOf(left.image) - orderIndexOf(right.image);
        return difference !== 0 ? difference : left.sequence - right.sequence;
      });
    }

    function createIcon(name) {
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", `act-icon act-icon-${name}`);
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      for (const data of ICONS[name]) {
        const path = doc.createElementNS(SVG_NS, "path");
        path.setAttribute("d", data);
        svg.append(path);
      }
      return svg;
    }

    function createSpan(className, text = "") {
      const span = doc.createElement("span");
      span.className = className;
      span.textContent = text;
      return span;
    }

    function themeView() {
      return doc.defaultView || globalThis;
    }

    function applyTheme() {
      if (!shell) {
        return;
      }
      const resolved = themeApi.resolve(themePreference, themeView());
      shell.dataset.actTheme = resolved;
      toggleButton.dataset.actTheme = resolved;
      const label = `Switch to ${resolved === "dark" ? "light" : "dark"} mode`;
      themeButton.setAttribute("aria-label", label);
      themeButton.setAttribute("title", label);
    }

    function setTheme(preference) {
      themePreference = themeApi.normalize(preference);
      applyTheme();
    }

    function createShell() {
      shell = doc.createElement("aside");
      shell.className = "act-feed";
      shell.dataset.actFeed = "true";
      shell.setAttribute("role", "complementary");
      shell.setAttribute("aria-label", "Translation feed");
      // Escape closes the panel from anywhere inside it and hands focus back to
      // the toggle, so a keyboard user is never stranded in a hidden panel.
      shell.addEventListener("keydown", (event) => {
        if (event?.key === "Escape" && open) {
          event.preventDefault?.();
          event.stopPropagation?.();
          closeAndReturnFocus();
        }
      });

      const header = doc.createElement("div");
      header.className = "act-feed-header";
      const heading = doc.createElement("div");
      heading.className = "act-feed-heading";
      const title = doc.createElement("strong");
      title.className = "act-feed-title";
      title.textContent = "Translation feed";
      summaryElement = createSpan("act-feed-summary");
      heading.append(title, summaryElement);
      themeButton = doc.createElement("button");
      themeButton.className = "act-feed-theme";
      themeButton.type = "button";
      themeButton.append(createIcon("sun"), createIcon("moon"));
      themeButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        setTheme(themeApi.next(themePreference, themeView()));
        onThemeChange(themePreference);
      });
      closeButton = doc.createElement("button");
      closeButton.className = "act-feed-close";
      closeButton.type = "button";
      closeButton.append(createIcon("close"));
      closeButton.setAttribute("aria-label", "Close translation feed");
      closeButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeAndReturnFocus();
      });
      header.append(heading, themeButton, closeButton);

      emptyMessage = doc.createElement("p");
      emptyMessage.className = "act-feed-empty";
      emptyMessage.textContent =
        "No translations yet. Scroll through the comic to translate pages.";

      listElement = doc.createElement("div");
      listElement.className = "act-feed-body";
      listElement.setAttribute("role", "list");
      listElement.setAttribute("aria-label", "Translated regions in reading order");

      const footer = doc.createElement("div");
      footer.className = "act-feed-footer";
      const footerDot = createSpan("act-feed-dot");
      footerDot.setAttribute("aria-hidden", "true");
      footer.append(footerDot, createSpan("act-feed-footer-text", "Translated on this device."));

      shell.append(header, emptyMessage, listElement, footer);

      toggleButton = doc.createElement("button");
      toggleButton.className = "act-feed-toggle";
      toggleButton.dataset.actFeedToggle = "true";
      toggleButton.type = "button";
      const toggleDot = createSpan("act-feed-dot");
      toggleDot.setAttribute("aria-hidden", "true");
      toggleCount = createSpan("act-feed-toggle-count");
      toggleButton.append(toggleDot, createSpan("act-feed-toggle-label", "Feed"), toggleCount);
      toggleButton.setAttribute("aria-label", "Open translation feed");
      toggleButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (open) {
          closeAndReturnFocus();
        } else {
          setOpen(true);
          // Opened by the user: move focus into the panel so the keyboard can
          // reach its entries (and Escape works) without tabbing through the page.
          closeButton?.focus?.();
        }
      });

      (doc.body || doc.documentElement).append(shell, toggleButton);
      applyOpenState();
      applyTheme();
      showSummary();
      stopWatchingSystem = themeApi.onSystemChange(themeView(), applyTheme);
      onEvent("shell-created", {});
    }

    function applyOpenState() {
      if (!shell) {
        return;
      }
      shell.dataset.actFeedOpen = open ? "true" : "false";
      shell.hidden = !open;
      toggleButton.setAttribute("aria-expanded", open ? "true" : "false");
      toggleButton.setAttribute(
        "aria-label",
        open ? "Hide translation feed" : "Open translation feed",
      );
    }

    function ensureShell() {
      if (!shell) {
        createShell();
      }
      return shell;
    }

    function setOpen(value) {
      ensureShell();
      open = value !== false;
      applyOpenState();
      onEvent(open ? "opened" : "closed", {});
    }

    function closeAndReturnFocus() {
      setOpen(false);
      toggleButton?.focus?.();
    }

    // Smooth scrolling is motion; honour the reader's reduced-motion preference.
    function prefersReducedMotion() {
      const view = doc.defaultView || globalThis;
      try {
        return view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
      } catch {
        return false;
      }
    }

    function createRegion(region) {
      const wrapper = doc.createElement("div");
      wrapper.className = "act-feed-region";
      const isFallback = region?.translation_status === "fallback";
      wrapper.dataset.actFeedRegion = isFallback ? "fallback" : "ok";

      const originalLabel = doc.createElement("span");
      originalLabel.className = "act-feed-label";
      originalLabel.textContent = "Original";
      const original = doc.createElement("p");
      original.className = "act-feed-original";
      original.textContent =
        typeof region?.original_text === "string" ? region.original_text : "";

      const translatedLabel = doc.createElement("span");
      translatedLabel.className = "act-feed-label";
      translatedLabel.textContent = "English";
      const translated = doc.createElement("p");
      translated.className = "act-feed-translated";
      if (isFallback) {
        // A fallback region carries the untranslated original text; presenting
        // it as English would be wrong, so say what actually happened.
        translated.textContent = FALLBACK_NOTE;
        translated.dataset.actFeedFallback = "true";
      } else {
        translated.textContent =
          typeof region?.translated_text === "string"
            ? region.translated_text
            : "";
      }

      wrapper.append(originalLabel, original, translatedLabel, translated);
      return wrapper;
    }

    function renderEntryBody(record, payload) {
      const regions = Array.isArray(payload?.regions) ? payload.regions : [];
      const elements = regions.map(createRegion);
      record.body.replaceChildren(...elements);
      record.regionCount = elements.length;
      record.fallbackCount = elements.filter(
        (element) => element.dataset.actFeedRegion === "fallback",
      ).length;
      const parts = [
        `${record.regionCount} region${record.regionCount === 1 ? "" : "s"}`,
      ];
      if (record.fallbackCount > 0) {
        parts.push(`${record.fallbackCount} fallback`);
      }
      record.status.textContent = parts.join(" · ");
      record.element.dataset.actFeedState = "translated";
      record.element.dataset.actFeedFallbacks = record.fallbackCount > 0 ? "true" : "false";
    }

    function showSummary() {
      if (!summaryElement) {
        return;
      }
      const images = records.size;
      let regions = 0;
      for (const record of records.values()) {
        regions += record.regionCount;
      }
      summaryElement.textContent =
        images === 0
          ? "No pages yet"
          : `${images} image${images === 1 ? "" : "s"} · ${regions} region${regions === 1 ? "" : "s"}`;
      toggleCount.textContent = images === 0 ? "" : String(images);
    }

    function createRecord(image) {
      const element = doc.createElement("section");
      element.className = "act-feed-entry";
      element.dataset.actFeedEntry = "true";
      element.setAttribute("role", "listitem");

      const header = doc.createElement("button");
      header.className = "act-feed-entry-header";
      header.type = "button";
      const title = doc.createElement("span");
      title.className = "act-feed-entry-title";
      const languages = doc.createElement("span");
      languages.className = "act-feed-entry-langs";
      const status = doc.createElement("span");
      status.className = "act-feed-entry-status";
      header.append(title, languages, status);
      header.addEventListener("click", (event) => {
        event.preventDefault();
        scrollToImage(image);
      });

      const body = doc.createElement("div");
      body.className = "act-feed-entry-body";
      element.append(header, body);

      return {
        image,
        element,
        header,
        title,
        languages,
        status,
        body,
        regionCount: 0,
        fallbackCount: 0,
        position: 0,
        sequence: sequenceCounter,
      };
    }

    function scrollToImage(image) {
      if (!image?.isConnected) {
        return false;
      }
      if (typeof image.scrollIntoView === "function") {
        image.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
      }
      onEvent("navigated", { image });
      return true;
    }

    /*
     * Re-order entry elements to match reading order. Existing entry content is
     * never rebuilt; only node positions and the "Image N" numbering change.
     */
    function reorder() {
      const ordered = sortedRecords();
      let reference = null;
      for (let index = ordered.length - 1; index >= 0; index -= 1) {
        const record = ordered[index];
        if (
          record.element.parentNode !== listElement ||
          record.element.nextSibling !== reference
        ) {
          listElement.insertBefore(record.element, reference);
        }
        reference = record.element;
        const position = index + 1;
        if (record.position !== position) {
          record.position = position;
          record.title.textContent = `Image ${position}`;
        }
      }
      if (emptyMessage) {
        emptyMessage.hidden = ordered.length > 0;
      }
      showSummary();
    }

    function ensureRecord(image) {
      let record = records.get(image);
      if (record) {
        return record;
      }
      record = createRecord(image);
      sequenceCounter += 1;
      records.set(image, record);
      listElement.append(record.element);
      observeImage(image);
      return record;
    }

    function update(image, payload) {
      if (!image?.isConnected || !payload) {
        return null;
      }
      ensureShell();
      const record = ensureRecord(image);
      record.languages.textContent =
        `${labelFor(payload.source_language)} → ${labelFor(payload.target_language)}`;
      renderEntryBody(record, payload);
      reorder();
      onEvent("entry-updated", { image, regionCount: record.regionCount });
      return record;
    }

    function updateFailed(image, error) {
      if (!image?.isConnected) {
        return null;
      }
      ensureShell();
      const record = ensureRecord(image);
      record.languages.textContent = "";
      record.status.textContent = "Translation unavailable";
      record.body.replaceChildren();
      record.regionCount = 0;
      record.fallbackCount = 0;
      record.element.dataset.actFeedState = "error";
      reorder();
      onEvent("entry-failed", { image, kind: error?.kind || "unknown" });
      return record;
    }

    function remove(image) {
      const record = records.get(image);
      if (!record) {
        return false;
      }
      record.element.remove();
      records.delete(image);
      if (currentImage === image) {
        currentImage = null;
      }
      activityObserver?.unobserve?.(image);
      reorder();
      onEvent("entry-removed", { image });
      return true;
    }

    function clear() {
      for (const record of records.values()) {
        record.element.remove();
        activityObserver?.unobserve?.(record.image);
      }
      records.clear();
      currentImage = null;
      if (emptyMessage) {
        emptyMessage.hidden = false;
      }
      showSummary();
      onEvent("cleared", {});
    }

    function setCurrent(image) {
      if (image === currentImage) {
        return false;
      }
      records.get(currentImage)?.element.classList.remove(ACTIVE_CLASS);
      currentImage = image;
      records.get(currentImage)?.element.classList.add(ACTIVE_CLASS);
      onEvent("current-changed", { image });
      return true;
    }

    function handleActivity(entries) {
      for (const entry of entries) {
        if (entry?.isIntersecting && records.has(entry.target)) {
          setCurrent(entry.target);
          return;
        }
      }
      // Nothing crosses the middle band right now: keep the last highlight so
      // the feed does not flicker between images.
    }

    function observeImage(image) {
      if (typeof intersectionObserverFactory !== "function") {
        return false;
      }
      if (!activityObserver) {
        activityObserver = new intersectionObserverFactory(handleActivity, {
          root: null,
          rootMargin: ACTIVITY_ROOT_MARGIN,
        });
      }
      activityObserver.observe(image);
      return true;
    }

    function setEnabled(value) {
      if (value === false) {
        clear();
        if (shell) {
          setOpen(false);
        }
        return;
      }
      applyOpenState();
    }

    function destroy() {
      clear();
      activityObserver?.disconnect?.();
      activityObserver = null;
      stopWatchingSystem?.();
      stopWatchingSystem = null;
      shell?.remove();
      toggleButton?.remove();
      shell = null;
      toggleButton = null;
      closeButton = null;
      themeButton = null;
      summaryElement = null;
      toggleCount = null;
      listElement = null;
      emptyMessage = null;
      open = false;
    }

    return Object.freeze({
      setOpen,
      isOpen: () => open,
      toggle: () => setOpen(!open),
      update,
      updateFailed,
      remove,
      clear,
      setCurrent,
      setEnabled,
      setTheme,
      destroy,
      currentImage: () => currentImage,
      entryCount: () => records.size,
      regionCountFor: (image) => records.get(image)?.regionCount ?? 0,
      entryFor: (image) => records.get(image)?.element ?? null,
      titleFor: (image) => records.get(image)?.title.textContent ?? null,
      elements: () => sortedRecords().map((record) => record.element),
    });
  }

  globalThis.ACTTranslationFeed = Object.freeze({
    LANGUAGE_LABELS,
    FALLBACK_NOTE,
    ACTIVITY_ROOT_MARGIN,
    ACTIVE_CLASS,
    createTranslationFeed,
  });
})();
