/*
 * Phase 3.7 — per-image status badge.
 *
 * A small badge in the top-right corner of a comic image that says what is
 * happening to it: translating, waiting for the backend, failed (with a Retry
 * button), or "no text found" (which clears itself). It never changes the page's
 * layout: the badge lives in an absolutely positioned layer next to the image, the
 * same way the translation overlay does, and reuses its geometry helpers.
 *
 * Accessibility: the badge is a polite live region, and Retry is a real button
 * with an accessible name, reachable by keyboard. All text is set with
 * `textContent`; nothing from the backend can become markup.
 *
 * Depends on `ACTOverlayRenderer` (geometry), loaded before this file.
 */
(() => {
  const LAYER_Z_INDEX = 2147483001;
  const BADGE_MARGIN_PX = 8;
  const TRANSIENT_MS = 4000;
  const KINDS = Object.freeze({
    PROCESSING: "processing",
    PAUSED: "paused",
    FAILED: "failed",
    EMPTY: "empty",
  });
  const TRANSIENT_KINDS = new Set([KINDS.EMPTY]);

  function createStatusBadges({
    doc = globalThis.document,
    resizeObserverFactory = globalThis.ResizeObserver,
    styleOf = (element) => globalThis.getComputedStyle(element),
    setTimer = (callback, ms) => globalThis.setTimeout(callback, ms),
    clearTimer = (id) => globalThis.clearTimeout(id),
    onRetry = () => {},
    onEvent = () => {},
  } = {}) {
    const geometry = globalThis.ACTOverlayRenderer;
    if (!geometry?.computeDrawnRect || !geometry?.computeLayerOrigin) {
      throw new Error("ACTOverlayRenderer must be loaded before ACTStatusBadge.");
    }

    const records = new Map();
    let resizeObserver = null;

    function position(image, record) {
      const elementRect = image.getBoundingClientRect();
      const style = styleOf(image) || {};
      const contentLeft = elementRect.left + (image.clientLeft || 0);
      const contentTop = elementRect.top + (image.clientTop || 0);
      const drawn = geometry.computeDrawnRect({
        elementLeft: contentLeft,
        elementTop: contentTop,
        elementWidth: image.clientWidth || elementRect.width,
        elementHeight: image.clientHeight || elementRect.height,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
        objectFit: style.objectFit || "fill",
      });
      const origin = geometry.computeLayerOrigin(doc, record.layer);
      // The badge's right edge sits BADGE_MARGIN_PX inside the drawn image; CSS
      // `transform: translateX(-100%)` aligns it without measuring its width.
      record.badge.style.left = `${drawn.left + drawn.width - BADGE_MARGIN_PX - origin.left}px`;
      record.badge.style.top = `${drawn.top + BADGE_MARGIN_PX - origin.top}px`;
    }

    function handleResize(entries) {
      for (const entry of entries) {
        const record = records.get(entry?.target);
        if (record) {
          position(entry.target, record);
        }
      }
    }

    function ensureRecord(image) {
      let record = records.get(image);
      if (record?.layer.isConnected) {
        return record;
      }
      if (record) {
        clearTimer(record.timer);
        records.delete(image);
      }

      const layer = doc.createElement("div");
      layer.className = "act-badge-layer";
      layer.dataset.actBadgeLayer = "true";
      layer.style.zIndex = String(LAYER_Z_INDEX);
      const badge = doc.createElement("div");
      badge.className = "act-status-badge";
      badge.dataset.actStatusBadge = "true";
      badge.setAttribute("role", "status");
      badge.setAttribute("aria-live", "polite");
      layer.append(badge);
      image.insertAdjacentElement("afterend", layer);

      record = { layer, badge, kind: null, timer: null };
      records.set(image, record);
      if (typeof resizeObserverFactory === "function") {
        resizeObserver ??= new resizeObserverFactory(handleResize);
        resizeObserver.observe(image);
      }
      return record;
    }

    function buildContent(image, { kind, title, message, retryable }) {
      const nodes = [];
      const titleNode = doc.createElement("span");
      titleNode.className = "act-badge-title";
      titleNode.textContent = title;
      nodes.push(titleNode);

      if (message && kind !== KINDS.PROCESSING && kind !== KINDS.EMPTY) {
        const messageNode = doc.createElement("span");
        messageNode.className = "act-badge-message";
        messageNode.textContent = message;
        nodes.push(messageNode);
      }
      if (kind === KINDS.FAILED && retryable) {
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "act-badge-retry";
        button.textContent = "Retry";
        button.setAttribute("aria-label", "Retry translating this image");
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          onRetry(image);
        });
        nodes.push(button);
      }
      return nodes;
    }

    function show(image, details) {
      if (!image?.isConnected || !Object.values(KINDS).includes(details?.kind)) {
        return false;
      }
      const record = ensureRecord(image);
      clearTimer(record.timer);
      record.timer = null;
      record.kind = details.kind;
      record.badge.dataset.actBadgeKind = details.kind;
      record.badge.replaceChildren(
        ...buildContent(image, {
          kind: details.kind,
          title: String(details.title ?? ""),
          message: details.message ? String(details.message) : "",
          retryable: details.retryable === true,
        }),
      );
      position(image, record);
      if (TRANSIENT_KINDS.has(details.kind)) {
        record.timer = setTimer(() => hide(image), TRANSIENT_MS);
      }
      onEvent("shown", { image, kind: details.kind });
      return true;
    }

    function hide(image) {
      const record = records.get(image);
      if (!record) {
        return false;
      }
      clearTimer(record.timer);
      record.layer.remove();
      records.delete(image);
      resizeObserver?.unobserve?.(image);
      onEvent("hidden", { image });
      return true;
    }

    function removeAll() {
      for (const image of [...records.keys()]) {
        hide(image);
      }
    }

    return Object.freeze({
      show,
      hide,
      removeAll,
      has: (image) => records.has(image),
      kindOf: (image) => records.get(image)?.kind ?? null,
      count: () => records.size,
      layerFor: (image) => records.get(image)?.layer ?? null,
    });
  }

  globalThis.ACTStatusBadge = Object.freeze({
    KINDS,
    TRANSIENT_MS,
    createStatusBadges,
  });
})();
