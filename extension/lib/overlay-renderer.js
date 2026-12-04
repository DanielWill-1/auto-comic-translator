/*
 * Phase 3.5 — translated-region overlay renderer.
 *
 * Renders the translated OCR regions of a validated API v1 response over the
 * original comic image as absolutely positioned DOM nodes. The bitmap itself is
 * never modified: no canvas, no inpainting, no replacement.
 *
 * Coordinate contract: API `bbox` values are in ORIGINAL image pixels and are
 * scaled against the rectangle where the browser actually draws the bitmap.
 * That rectangle accounts for the element's content box and for `object-fit`
 * (`fill`, `contain`, `cover`, `none`, `scale-down`).
 *
 * The overlay layer is inserted as a sibling immediately after the image and is
 * absolutely positioned in the same containing block, so normal page scrolling
 * moves the image and its overlay together without per-scroll measurement.
 *
 * The module is DOM-injectable and split into pure geometry helpers plus a
 * renderer factory so it can be tested without a browser.
 */
(() => {
  const MIN_FONT_PX = 11;
  const MAX_FONT_PX = 22;
  const FONT_HEIGHT_RATIO = 0.5;
  const LAYER_Z_INDEX = 2147483000;
  // Another box may cover this share of the smaller one before a region is no longer
  // drawn clean (bare text under, or over, another box cannot be read).
  const CLEAN_OVERLAP_TOLERANCE = 0.04;
  const OBJECT_FIT_VALUES = new Set([
    "fill",
    "contain",
    "cover",
    "none",
    "scale-down",
  ]);

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  /*
   * Rectangle where the browser draws the bitmap, in viewport coordinates.
   * `elementWidth`/`elementHeight` are the image's content box (border box
   * minus borders), because padding/borders are not part of the drawn image.
   */
  function computeDrawnRect({
    elementLeft,
    elementTop,
    elementWidth,
    elementHeight,
    naturalWidth,
    naturalHeight,
    objectFit = "fill",
  }) {
    const fit = OBJECT_FIT_VALUES.has(objectFit) ? objectFit : "fill";
    const hasNaturalSize = naturalWidth > 0 && naturalHeight > 0;
    if (!hasNaturalSize || fit === "fill") {
      return {
        left: elementLeft,
        top: elementTop,
        width: elementWidth,
        height: elementHeight,
      };
    }

    const widthScale = elementWidth / naturalWidth;
    const heightScale = elementHeight / naturalHeight;
    let width;
    let height;
    if (fit === "contain") {
      const scale = Math.min(widthScale, heightScale);
      width = naturalWidth * scale;
      height = naturalHeight * scale;
    } else if (fit === "cover") {
      const scale = Math.max(widthScale, heightScale);
      width = naturalWidth * scale;
      height = naturalHeight * scale;
    } else if (fit === "none") {
      width = naturalWidth;
      height = naturalHeight;
    } else {
      const scale = Math.min(1, Math.min(widthScale, heightScale));
      width = naturalWidth * scale;
      height = naturalHeight * scale;
    }

    return {
      left: elementLeft + (elementWidth - width) / 2,
      top: elementTop + (elementHeight - height) / 2,
      width,
      height,
    };
  }

  /*
   * Viewport-coordinate origin of the containing block an absolutely positioned
   * layer is placed in. The layer itself must sit at that origin (CSS gives it
   * `top: 0; left: 0`), so `viewportCoordinate - origin` is its local coordinate.
   * Shared by every layer that is positioned over an image.
   */
  function computeLayerOrigin(doc, layer) {
    const view = doc.defaultView || globalThis;
    const scrollX = view.scrollX || 0;
    const scrollY = view.scrollY || 0;
    const parent = layer.offsetParent;
    if (!parent || parent === doc.body || parent === doc.documentElement) {
      // Absolutely positioned in the initial containing block: document
      // coordinates are viewport coordinates plus the scroll offset.
      return { left: -scrollX, top: -scrollY };
    }
    const rect = parent.getBoundingClientRect();
    return {
      left: rect.left + (parent.clientLeft || 0) - (parent.scrollLeft || 0),
      top: rect.top + (parent.clientTop || 0) - (parent.scrollTop || 0),
    };
  }

  /*
   * Map one backend region onto the drawn bitmap. Returns `null` for a region
   * that cannot be placed safely (malformed, out of range, zero-size, or fully
   * outside the visible part of the image). Coordinates are relative to the
   * overlay layer's containing block.
   */
  function mapRegionRect(region, { drawnRect, clipRect, imageWidth, imageHeight }) {
    const bbox = region?.bbox;
    if (!bbox || typeof bbox !== "object") {
      return null;
    }
    const coordinates = [bbox.x1, bbox.y1, bbox.x2, bbox.y2];
    if (coordinates.some((value) => !Number.isFinite(value))) {
      return null;
    }
    if (bbox.x1 < 0 || bbox.y1 < 0 || bbox.x2 <= bbox.x1 || bbox.y2 <= bbox.y1) {
      return null;
    }
    if (bbox.x2 > imageWidth || bbox.y2 > imageHeight) {
      return null;
    }

    const scaleX = drawnRect.width / imageWidth;
    const scaleY = drawnRect.height / imageHeight;
    let left = drawnRect.left + bbox.x1 * scaleX;
    let top = drawnRect.top + bbox.y1 * scaleY;
    let right = drawnRect.left + bbox.x2 * scaleX;
    let bottom = drawnRect.top + bbox.y2 * scaleY;

    // `object-fit: cover`/`none` crop the bitmap inside the element box; the
    // visible part is the intersection with the element's content box.
    const clip = clipRect || drawnRect;
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.left + clip.width);
    bottom = Math.min(bottom, clip.top + clip.height);
    if (right - left < 1 || bottom - top < 1) {
      return null;
    }

    return { left, top, width: right - left, height: bottom - top };
  }

  function intersectRects(a, b) {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.left + a.width, b.left + b.width);
    const bottom = Math.min(a.top + a.height, b.top + b.height);
    return right - left >= 1 && bottom - top >= 1
      ? { left, top, width: right - left, height: bottom - top }
      : null;
  }

  function fontSizeForRect(rect) {
    return clamp(
      Math.round(rect.height * FONT_HEIGHT_RATIO),
      MIN_FONT_PX,
      MAX_FONT_PX,
    );
  }

  // Black or white, whichever reads better on `fill` (#rrggbb); one of them always
  // reaches a contrast of 4.5:1.
  function inkFor(fill) {
    const [red, green, blue] = [1, 3, 5].map((at) => {
      const channel = parseInt(fill.slice(at, at + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "dark" : "light";
  }

  // How far, in image pixels, the patch reaches past the OCR box, which is often tighter
  // than its glyphs. It is exactly the band the backend checked for being one flat colour
  // (docs/API.md, `bubble_fill`).
  function patchPad({ x1, y1, x2, y2 }) {
    return 2 + clamp(Math.round(0.08 * Math.min(x2 - x1, y2 - y1)), 2, 6);
  }

  // The patch over a region's source text: its box, padded, never past its bubble.
  function patchBox({ bbox, bubble }) {
    const pad = patchPad(bbox);
    return {
      x1: Math.max(bubble.x1, bbox.x1 - pad),
      y1: Math.max(bubble.y1, bbox.y1 - pad),
      x2: Math.min(bubble.x2, bbox.x2 + pad),
      y2: Math.min(bubble.y2, bbox.y2 + pad),
    };
  }

  // Whether `rect` shares more than a sliver with any of `others`.
  function collides(rect, others) {
    return others.some((other) => {
      const shared = other ? intersectRects(rect, other) : null;
      if (!shared) {
        return false;
      }
      const smaller = Math.min(rect.width * rect.height, other.width * other.height);
      return shared.width * shared.height > CLEAN_OVERLAP_TOLERANCE * smaller;
    });
  }

  function createOverlayRenderer({
    document: doc = globalThis.document,
    resizeObserverFactory = globalThis.ResizeObserver,
    styleOf = (element) => globalThis.getComputedStyle(element),
    typesetting = globalThis.ACTTypesetting,
    smart = true,
    clean = true,
    onEvent = () => {},
  } = {}) {
    if (!doc) {
      throw new TypeError("A document is required to render overlays.");
    }

    const records = new Map();
    let resizeObserver = null;
    // Smart typesetting (Phase 4.1) needs the typesetting module; without it, or when
    // switched off, regions keep the original behaviour: the source box, a font from
    // its height, and the browser's own wrapping.
    let smartTypesetting = smart !== false;
    // Clean bubbles (Phase 4.7): paint over the source text where the backend found a
    // flat-coloured bubble and the English fits inside it.
    let cleanBubbles = clean !== false;
    let textMeasure = null;

    function layerOrigin(layer) {
      return computeLayerOrigin(doc, layer);
    }

    function measure(image, record, payload) {
      const elementRect = image.getBoundingClientRect();
      const style = styleOf(image) || {};
      const contentLeft = elementRect.left + (image.clientLeft || 0);
      const contentTop = elementRect.top + (image.clientTop || 0);
      const contentWidth = image.clientWidth || elementRect.width;
      const contentHeight = image.clientHeight || elementRect.height;
      const drawnRect = computeDrawnRect({
        elementLeft: contentLeft,
        elementTop: contentTop,
        elementWidth: contentWidth,
        elementHeight: contentHeight,
        naturalWidth: image.naturalWidth || payload.image.width,
        naturalHeight: image.naturalHeight || payload.image.height,
        objectFit: style.objectFit || "fill",
      });
      const origin = layerOrigin(record.layer);
      return {
        drawnRect: {
          left: drawnRect.left - origin.left,
          top: drawnRect.top - origin.top,
          width: drawnRect.width,
          height: drawnRect.height,
        },
        clipRect: {
          left: contentLeft - origin.left,
          top: contentTop - origin.top,
          width: contentWidth,
          height: contentHeight,
        },
        imageWidth: payload.image.width,
        imageHeight: payload.image.height,
      };
    }

    function createRegionElement(region, rect) {
      const element = doc.createElement("div");
      element.className = "act-translation-region";
      element.dataset.actTranslationRegion = "true";
      element.style.left = `${rect.left}px`;
      element.style.top = `${rect.top}px`;
      element.style.width = `${rect.width}px`;
      element.style.minHeight = `${rect.height}px`;
      element.style.fontSize = `${fontSizeForRect(rect)}px`;
      // Translated text is always inserted as text, never as markup.
      element.textContent =
        typeof region.translated_text === "string" ? region.translated_text : "";
      return element;
    }

    // A region laid out by the typesetting engine: its own box, font size, and line
    // breaks. The lines are final (`white-space: pre`), so the browser cannot re-wrap
    // them into something taller than the box.
    function createFittedElement(layout) {
      const element = doc.createElement("div");
      element.className = "act-translation-region";
      element.dataset.actTranslationRegion = "true";
      element.dataset.actFit = "lines";
      if (layout.grown) {
        element.dataset.actGrown = "true";
      }
      if (layout.truncated) {
        element.dataset.actTruncated = "true";
      }
      if (layout.inBubble) {
        element.dataset.actInBubble = "true";
      }
      element.style.left = `${layout.rect.left}px`;
      element.style.top = `${layout.rect.top}px`;
      element.style.width = `${layout.rect.width}px`;
      element.style.minHeight = `${layout.rect.height}px`;
      element.style.fontSize = `${layout.fontSize}px`;
      // Translated text is always inserted as text, never as markup.
      element.textContent = layout.lines.join("\n");
      return element;
    }

    // Turns a fitted region into a clean one and returns the patch that hides its source
    // text, or null to keep the usual look. English that does not fit inside the bubble,
    // or that meets another box or untranslated text (`others`), keeps the usual look:
    // nothing outside the bubble is painted, and bare text never lies over other text.
    function cleanRegion(element, region, layout, geometry, others) {
      if (
        !cleanBubbles ||
        !region.bubble_fill ||
        !layout.inBubble ||
        layout.overlaps ||
        collides(layout.rect, others)
      ) {
        return null;
      }
      const rect = mapRegionRect({ bbox: patchBox(region) }, geometry);
      if (!rect) {
        return null;
      }
      const patch = doc.createElement("div");
      patch.className = "act-bubble-patch";
      patch.dataset.actBubblePatch = "true";
      patch.style.left = `${rect.left}px`;
      patch.style.top = `${rect.top}px`;
      patch.style.width = `${rect.width}px`;
      patch.style.height = `${rect.height}px`;
      patch.style.backgroundColor = region.bubble_fill;
      element.dataset.actClean = inkFor(region.bubble_fill);
      element.style.textShadow = `0 0 2px ${region.bubble_fill}, 0 0 3px ${region.bubble_fill}`;
      return patch;
    }

    function layoutItems(items, geometry) {
      if (!smartTypesetting || !typesetting?.layoutRegions || items.length === 0) {
        return null;
      }
      const bounds = intersectRects(geometry.drawnRect, geometry.clipRect);
      if (!bounds) {
        return null;
      }
      textMeasure ??= typesetting.createMeasurer(doc);
      return typesetting.layoutRegions({
        regions: items.map((item) => ({
          text: item.region.translated_text,
          rect: item.rect,
          // The speech bubble / text area the backend found around this text, mapped
          // onto the drawn image exactly like the text box (null when there is none).
          available: item.region.bubble
            ? mapRegionRect({ bbox: item.region.bubble }, geometry)
            : null,
        })),
        bounds,
        measure: textMeasure,
      });
    }

    function ensureRecord(image) {
      let record = records.get(image);
      if (record?.layer.isConnected) {
        return record;
      }
      if (record) {
        records.delete(image);
      }

      const layer = doc.createElement("div");
      layer.className = "act-overlay-layer";
      layer.dataset.actOverlayLayer = "true";
      layer.setAttribute("aria-hidden", "true");
      layer.style.zIndex = String(LAYER_Z_INDEX);
      image.insertAdjacentElement("afterend", layer);

      record = { layer, payload: null, regionCount: 0 };
      records.set(image, record);

      if (typeof resizeObserverFactory === "function") {
        if (!resizeObserver) {
          resizeObserver = new resizeObserverFactory(handleResize);
        }
        resizeObserver.observe(image);
      }
      return record;
    }

    function draw(image, record) {
      const payload = record.payload;
      if (!payload) {
        return 0;
      }
      const geometry = measure(image, record, payload);
      const items = [];
      // Where source text stays visible because nothing is drawn for it.
      const untouched = [];
      for (const region of payload.regions || []) {
        const rect = mapRegionRect(region, geometry);
        if (!rect) {
          continue;
        }
        // A fallback region carries the untranslated original text; drawing it
        // over its own source text would not help a reader, so it is skipped.
        if (
          region.translation_status === "fallback" ||
          typeof region.translated_text !== "string" ||
          region.translated_text.trim() === ""
        ) {
          untouched.push(rect);
          continue;
        }
        items.push({ region, rect });
      }

      const layouts = layoutItems(items, geometry);
      const patches = [];
      const elements = items.map((item, index) => {
        const layout = layouts?.[index];
        if (!layout) {
          return createRegionElement(item.region, item.rect);
        }
        const element = createFittedElement(layout);
        const others = layouts.map((other, at) => (at === index ? null : (other?.rect ?? items[at].rect)));
        const patch = cleanRegion(element, item.region, layout, geometry, [...others, ...untouched]);
        if (patch) {
          patches.push(patch);
        }
        return element;
      });

      // Every patch goes under every text box, so no patch can hide any English.
      record.layer.replaceChildren(...patches, ...elements);
      record.regionCount = elements.length;
      return elements.length;
    }

    function handleResize(entries) {
      for (const entry of entries) {
        const image = entry?.target;
        const record = image ? records.get(image) : null;
        if (!record) {
          continue;
        }
        // Resizing only repositions existing regions; no retranslation.
        draw(image, record);
      }
    }

    function render(image, payload) {
      if (!image?.isConnected || !payload?.image) {
        return 0;
      }
      const record = ensureRecord(image);
      record.payload = payload;
      const count = draw(image, record);
      onEvent("rendered", { image, regionCount: count });
      return count;
    }

    // Switch smart typesetting on or off and redraw what is on screen from the stored
    // payloads; nothing is retranslated.
    function setSmartTypesetting(value) {
      const next = value !== false;
      if (next === smartTypesetting) {
        return;
      }
      smartTypesetting = next;
      for (const [image, record] of records) {
        if (image.isConnected) {
          draw(image, record);
        }
      }
    }

    function setCleanBubbles(value) {
      const next = value !== false;
      if (next === cleanBubbles) {
        return;
      }
      cleanBubbles = next;
      for (const [image, record] of records) {
        if (image.isConnected) {
          draw(image, record);
        }
      }
    }

    function remove(image) {
      const record = records.get(image);
      if (!record) {
        return false;
      }
      record.layer.remove();
      records.delete(image);
      resizeObserver?.unobserve?.(image);
      onEvent("removed", { image });
      return true;
    }

    function removeAll() {
      for (const image of [...records.keys()]) {
        remove(image);
      }
    }

    function cleanup() {
      removeAll();
      resizeObserver?.disconnect?.();
      resizeObserver = null;
    }

    return Object.freeze({
      render,
      remove,
      removeAll,
      cleanup,
      setSmartTypesetting,
      setCleanBubbles,
      isSmartTypesetting: () => smartTypesetting && Boolean(typesetting?.layoutRegions),
      hasOverlay: (image) => records.has(image),
      overlayCount: () => records.size,
      regionCount: (image) => records.get(image)?.regionCount ?? 0,
      layerFor: (image) => records.get(image)?.layer ?? null,
    });
  }

  globalThis.ACTOverlayRenderer = Object.freeze({
    MIN_FONT_PX,
    MAX_FONT_PX,
    LAYER_Z_INDEX,
    patchPad,
    inkFor,
    computeDrawnRect,
    computeLayerOrigin,
    mapRegionRect,
    fontSizeForRect,
    createOverlayRenderer,
  });
})();
