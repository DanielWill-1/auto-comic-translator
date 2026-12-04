/*
 * Phase 4.1 — smart typesetting.
 *
 * Decides, for each translated region, the box it is drawn in, the font size, and
 * the line breaks, so English reads naturally instead of being squeezed into the
 * source text's OCR box. This is DOM/browser rendering only: nothing here touches
 * the image, and there is no bubble detection or inpainting (those are 4.2 and 4.7).
 *
 * Why it is needed: Japanese and Korean are often set in tall narrow columns. A
 * 17 x 90 px column cannot hold horizontal English at a readable size, so the box
 * has to grow sideways. English is also usually longer than the source text.
 *
 * Rules (each one is covered by tests):
 *   1. The layout box always CONTAINS the original box, so the source text stays
 *      covered. A box only grows; it never shrinks below the original.
 *   2. Growth stays inside the visible image and under a cap (width, height), so one
 *      long line cannot blank out the page.
 *   3. Lines are wrapped here, by measurement, and the box is sized from the result,
 *      so the text cannot overflow what we drew. A word is split across lines only
 *      as a last resort (when no candidate keeps every word whole).
 *   4. Boxes avoid overlapping their neighbours: the boxes already placed AND the
 *      original boxes of regions not yet placed (they sit on text we must not cover).
 *   5. The font never exceeds a size derived from the source glyph size, and never
 *      drops below a readable floor. Between those, a smaller font is preferred
 *      over a very large box (cost trade-off below).
 *   0. When the backend found the speech bubble / text area around a region (4.2),
 *      that area is the available space: the box may grow up to all of it, and the
 *      generic caps below do not apply inside it. If the text does not fit even there
 *      (or no area was found) the layout falls back to the generic rules below, so a
 *      missing or wrong area can never make things worse than 4.1.
 *   6. If the text does not fit within the caps, a second attempt relaxes them (a
 *      much larger box, but never more than `relaxedAreaFraction` of the image).
 *      Only if that fails too is the text truncated with an ellipsis, inside the
 *      normally capped box, rather than spilling out of it. Losing words from the
 *      page is worse than covering more of it, but covering all of it is worse still.
 *
 * Pure and dependency-free. The text measurer is injected, so tests are deterministic.
 */
(() => {
  const DEFAULTS = Object.freeze({
    minFontPx: 11,
    maxFontPx: 24,
    paddingX: 4,
    paddingY: 2,
    lineHeight: 1.15,
    // Growth caps: a box may use at most this share of the visible image, and at most
    // this many times its original width / height.
    maxWidthFraction: 0.55,
    maxHeightFraction: 0.45,
    maxWidthStretch: 8,
    maxHeightStretch: 2.5,
    // Second attempt, used only when the text does not fit within the caps above.
    relaxedWidthFraction: 0.95,
    relaxedHeightFraction: 0.9,
    relaxedAreaFraction: 0.35,
    // Preferred font = this share of the smaller side of the original box.
    glyphRatio: 0.75,
    // The browser draws text a little differently from the canvas that measured it
    // (kerning, subpixel rounding). Lines are wrapped for a box this much narrower
    // than the real one, so a line cannot come out wider than the box.
    widthSafety: 1.04,
    // One pixel of font size is worth this much box-area growth (see layoutOne).
    fontWeight: 0.6,
    // Growing to one side only (to dodge a neighbour) costs this much extra, so a
    // centred box wins whenever it is just as good.
    offCenterPenalty: 0.05,
    // Newly covered area allowed before a candidate counts as overlapping, as a
    // share of its own area.
    overlapTolerance: 0.04,
  });

  const WIDTH_FACTORS = Object.freeze([1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8]);
  const HEIGHT_FACTORS = Object.freeze([1, 1.15, 1.3, 1.5, 2, 2.5]);
  const ELLIPSIS = "…";
  // Used when no canvas is available: an average glyph is about this wide, in em.
  const FALLBACK_EM_WIDTH = 0.56;
  const FONT_FAMILY = "system-ui, sans-serif";
  const FONT_WEIGHT = 600;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function normalizeText(text) {
    return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  }

  /*
   * A `measure(text, fontPx) -> width` backed by a canvas when there is one, and by
   * an average glyph width otherwise. Widths are cached per (font size, text).
   */
  function createMeasurer(doc = globalThis.document) {
    let context = null;
    try {
      context = doc?.createElement?.("canvas")?.getContext?.("2d") ?? null;
    } catch {
      context = null;
    }
    const cache = new Map();
    return function measure(text, fontPx) {
      const key = `${fontPx}\u0000${text}`;
      const cached = cache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      let width;
      if (context && typeof context.measureText === "function") {
        context.font = `${FONT_WEIGHT} ${fontPx}px ${FONT_FAMILY}`;
        width = context.measureText(text).width;
      }
      if (!Number.isFinite(width)) {
        width = text.length * fontPx * FALLBACK_EM_WIDTH;
      }
      if (cache.size > 20000) {
        cache.clear();
      }
      cache.set(key, width);
      return width;
    };
  }

  // Break a word that is wider than the box into pieces that fit (at least one
  // character each, so it always terminates).
  function breakWord(word, maxWidth, fontPx, measure) {
    const pieces = [];
    let piece = "";
    for (const character of word) {
      if (piece && measure(piece + character, fontPx) > maxWidth) {
        pieces.push(piece);
        piece = character;
      } else {
        piece += character;
      }
    }
    if (piece) {
      pieces.push(piece);
    }
    return pieces;
  }

  /*
   * Greedy word wrap of `text` into lines no wider than `maxWidth`.
   * `broken` is true when some word was wider than the box and had to be split.
   */
  function wrapDetailed(text, maxWidth, fontPx, measure) {
    const words = normalizeText(text).split(" ").filter(Boolean);
    if (words.length === 0) {
      return { lines: [], broken: false };
    }
    let broken = false;
    const lines = [];
    let line = "";
    const flush = () => {
      if (line) {
        lines.push(line);
        line = "";
      }
    };
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate, fontPx) <= maxWidth) {
        line = candidate;
        continue;
      }
      flush();
      if (measure(word, fontPx) <= maxWidth) {
        line = word;
      } else {
        broken = true;
        const pieces = breakWord(word, maxWidth, fontPx, measure);
        lines.push(...pieces.slice(0, -1));
        line = pieces[pieces.length - 1] ?? "";
      }
    }
    flush();
    return { lines, broken };
  }

  function wrapText(text, maxWidth, fontPx, measure) {
    return wrapDetailed(text, maxWidth, fontPx, measure).lines;
  }

  function textHeight(lineCount, fontPx, options) {
    return lineCount * fontPx * options.lineHeight + 2 * options.paddingY;
  }

  function widestLine(lines, fontPx, measure) {
    return lines.reduce((widest, line) => Math.max(widest, measure(line, fontPx)), 0);
  }

  function containsRect(outer, inner, tolerance = 1) {
    return (
      outer.left <= inner.left + tolerance &&
      outer.top <= inner.top + tolerance &&
      outer.left + outer.width >= inner.left + inner.width - tolerance &&
      outer.top + outer.height >= inner.top + inner.height - tolerance
    );
  }

  function intersectionArea(a, b) {
    const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
    const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
    return width > 0 && height > 0 ? width * height : 0;
  }

  function overlapWith(rect, obstacles) {
    let total = 0;
    for (const obstacle of obstacles) {
      total += intersectionArea(rect, obstacle);
    }
    return total;
  }

  function clampRect(rect, bounds) {
    const left = clamp(rect.left, bounds.left, bounds.left + bounds.width);
    const top = clamp(rect.top, bounds.top, bounds.top + bounds.height);
    const right = clamp(rect.left + rect.width, bounds.left, bounds.left + bounds.width);
    const bottom = clamp(rect.top + rect.height, bounds.top, bounds.top + bounds.height);
    return right - left >= 1 && bottom - top >= 1
      ? { left, top, width: right - left, height: bottom - top }
      : null;
  }

  /*
   * A `width x height` box around `original`. `shareLeft` / `shareTop` say how much
   * of the horizontal / vertical growth goes to the left / top: 0.5 centres the
   * original in the box, 0 keeps its left (top) edge and grows right (down), 1 keeps
   * its right (bottom) edge and grows left (up). The box is then shifted back inside
   * `bounds` if it sticks out.
   *
   * Because the width and height are at least the original's, the result always
   * contains the original: the growth is split between the two sides, and the only
   * shift is one that starts from a box already extending past an edge that the
   * original sits inside.
   */
  function growRect(original, width, height, bounds, shareLeft = 0.5, shareTop = 0.5) {
    const left = clamp(
      original.left - (width - original.width) * shareLeft,
      bounds.left,
      bounds.left + bounds.width - width,
    );
    const top = clamp(
      original.top - (height - original.height) * shareTop,
      bounds.top,
      bounds.top + bounds.height - height,
    );
    return { left, top, width, height };
  }

  // Which side the growth goes to: [shareLeft, shareTop]. Centred first.
  const ANCHORS = Object.freeze([
    [0.5, 0.5],
    [0, 0.5],
    [1, 0.5],
    [0.5, 0],
    [0.5, 1],
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]);

  function candidateSizes(original, bounds, options) {
    const maxWidth = Math.min(
      bounds.width,
      Math.max(
        original.width,
        Math.min(bounds.width * options.maxWidthFraction, original.width * options.maxWidthStretch),
      ),
    );
    // A cap below one line of text would make fitting impossible for a region that
    // is shorter than a line, so the cap never falls under one minimum-size line.
    const oneLine = textHeight(1, options.minFontPx, options);
    const maxHeight = Math.min(
      bounds.height,
      Math.max(
        original.height,
        oneLine,
        Math.min(bounds.height * options.maxHeightFraction, original.height * options.maxHeightStretch),
      ),
    );
    const sizes = (base, factors, cap) => {
      const values = new Set(factors.map((factor) => Math.min(cap, base * factor)));
      values.add(cap);
      return [...values].sort((a, b) => a - b);
    };
    return {
      maxWidth,
      maxHeight,
      widths: sizes(original.width, WIDTH_FACTORS, maxWidth),
      heights: sizes(original.height, HEIGHT_FACTORS, maxHeight),
    };
  }

  function preferredFontSize(original, options) {
    return clamp(
      Math.round(Math.min(original.width, original.height) * options.glyphRatio),
      options.minFontPx,
      options.maxFontPx,
    );
  }

  // Keep what fits in `maxLines` and end the last kept line with an ellipsis.
  function truncateLines(lines, maxLines, maxWidth, fontPx, measure) {
    const kept = lines.slice(0, Math.max(1, maxLines));
    let last = kept[kept.length - 1];
    while (last.length > 1 && measure(last + ELLIPSIS, fontPx) > maxWidth) {
      last = last.slice(0, -1);
    }
    kept[kept.length - 1] = `${last.replace(/[\s.,;:!?-]+$/, "")}${ELLIPSIS}`;
    return kept;
  }

  /*
   * Best layout of one region within the given caps, or null when nothing fits.
   * `obstacles` are boxes this one must not newly cover. `areaCap`, when given, is the
   * largest box area allowed.
   */
  function searchLayout(text, original, bounds, obstacles, measure, options, areaCap) {
    const preferred = preferredFontSize(original, options);
    const { widths, heights } = candidateSizes(original, bounds, options);
    const originalArea = original.width * original.height;
    const baseline = overlapWith(original, obstacles);

    // First look only for layouts that keep every word whole; split a word across
    // lines only if no such layout exists ("He / re / 's" is never preferable to a
    // wider box or a smaller font).
    let best = null;
    let leastOverlap = null;
    for (const allowBroken of [false, true]) {
      if (best || leastOverlap) {
        break;
      }
      for (let fontPx = preferred; fontPx >= options.minFontPx; fontPx -= 1) {
        for (const width of widths) {
          const innerWidth = (width - 2 * options.paddingX) / options.widthSafety;
          if (innerWidth < fontPx * 0.5) {
            continue;
          }
          const { lines, broken } = wrapDetailed(text, innerWidth, fontPx, measure);
          if (broken && !allowBroken) {
            continue;
          }
          const neededHeight = textHeight(lines.length, fontPx, options);
          const height = heights.find((candidate) => candidate >= neededHeight);
          if (height === undefined || (areaCap !== undefined && width * height > areaCap)) {
            continue;
          }
          // The same size can sit in different places around the source text; try
          // growing to either side so a box can dodge a neighbour.
          const tried = new Set();
          for (const [shareLeft, shareTop] of ANCHORS) {
            const rect = growRect(original, width, height, bounds, shareLeft, shareTop);
            const signature = `${rect.left}|${rect.top}`;
            if (tried.has(signature)) {
              continue;
            }
            tried.add(signature);
            const added = Math.max(0, overlapWith(rect, obstacles) - baseline);
            // A smaller font is cheaper than a very large box, up to fontWeight area
            // units per pixel of font size.
            const centred = shareLeft === 0.5 && shareTop === 0.5;
            const cost =
              (preferred - fontPx) * options.fontWeight +
              (width * height) / originalArea +
              (centred ? 0 : options.offCenterPenalty);
            const candidate = { rect, fontSize: fontPx, lines, cost, added, broken };
            if (added <= options.overlapTolerance * width * height) {
              if (!best || cost < best.cost) {
                best = candidate;
              }
            } else if (
              !leastOverlap ||
              added < leastOverlap.added ||
              (added === leastOverlap.added && cost < leastOverlap.cost)
            ) {
              leastOverlap = candidate;
            }
          }
        }
      }
    }

    const chosen = best || leastOverlap;
    if (!chosen) {
      return null;
    }
    return {
      rect: chosen.rect,
      fontSize: chosen.fontSize,
      lines: chosen.lines,
      grown: chosen.rect.width > original.width + 0.5 || chosen.rect.height > original.height + 0.5,
      overlaps: !best,
      broken: chosen.broken,
      truncated: false,
    };
  }

  /*
   * Layout of one region: inside its speech bubble if it has one and the text fits
   * there, otherwise within the normal caps, then with relaxed caps, and only then
   * truncated. A bubble too narrow to keep the words whole gives way to a normal box
   * that does.
   */
  function layoutOne(text, original, bounds, obstacles, measure, options, available) {
    let inBubble = null;
    if (available) {
      inBubble = searchLayout(text, original, available, obstacles, measure, {
        ...options,
        // Inside the bubble the whole area is fair game; the generic caps exist to stop
        // a box taking over a page, and a bubble is already the right size.
        maxWidthFraction: 1,
        maxHeightFraction: 1,
        maxWidthStretch: Infinity,
        maxHeightStretch: Infinity,
      });
      if (inBubble && !inBubble.broken) {
        return { ...inBubble, relaxed: false, inBubble: true };
      }
    }
    const normal = searchLayout(text, original, bounds, obstacles, measure, options);
    if (inBubble && (!normal || normal.broken)) {
      return { ...inBubble, relaxed: false, inBubble: true };
    }
    if (normal) {
      return { ...normal, relaxed: false, inBubble: false };
    }

    const relaxedOptions = {
      ...options,
      maxWidthFraction: options.relaxedWidthFraction,
      maxHeightFraction: options.relaxedHeightFraction,
      maxWidthStretch: Infinity,
      maxHeightStretch: Infinity,
    };
    const relaxed = searchLayout(
      text,
      original,
      bounds,
      obstacles,
      measure,
      relaxedOptions,
      bounds.width * bounds.height * options.relaxedAreaFraction,
    );
    if (relaxed) {
      return { ...relaxed, relaxed: true, inBubble: false };
    }

    // Nothing fits even then: use the normally capped box and truncate rather than let
    // text spill out of it.
    const { maxWidth, maxHeight } = candidateSizes(original, bounds, options);
    const fontPx = options.minFontPx;
    const innerWidth = Math.max(
      (maxWidth - 2 * options.paddingX) / options.widthSafety,
      fontPx,
    );
    const wrapped = wrapText(text, innerWidth, fontPx, measure);
    const maxLines = Math.floor((maxHeight - 2 * options.paddingY) / (fontPx * options.lineHeight));
    return {
      rect: growRect(original, maxWidth, maxHeight, bounds),
      fontSize: fontPx,
      lines: truncateLines(wrapped, maxLines, innerWidth, fontPx, measure),
      grown: true,
      overlaps: false,
      truncated: true,
      relaxed: false,
      inBubble: false,
    };
  }

  /*
   * Lay out every region of one image.
   *
   * regions: [{ text, rect }] in reading order, rects in layer coordinates.
   * bounds:  the visible part of the image, same coordinates.
   * Returns an array aligned with `regions`; an entry is null for a region that has
   * no text or no usable rect.
   */
  function layoutRegions({ regions, bounds, measure, options = {} } = {}) {
    const settings = { ...DEFAULTS, ...options };
    const list = Array.isArray(regions) ? regions : [];
    const results = new Array(list.length).fill(null);
    if (!bounds || !(bounds.width >= 1) || !(bounds.height >= 1) || typeof measure !== "function") {
      return results;
    }
    const originals = list.map((region) =>
      region?.rect && normalizeText(region.text) ? clampRect(region.rect, bounds) : null,
    );
    // The speech bubble / text area around each region, when it is usable: inside the
    // image and containing the text box (so a mismatched one is ignored, not trusted).
    const availables = list.map((region, index) => {
      const original = originals[index];
      const area = region?.available ? clampRect(region.available, bounds) : null;
      return original && area && containsRect(area, original) ? area : null;
    });
    const placed = [];
    for (let index = 0; index < list.length; index += 1) {
      const original = originals[index];
      if (!original) {
        continue;
      }
      // Boxes already placed, plus the original boxes of regions still to come: those
      // sit on source text that this box must not cover.
      const obstacles = [
        ...placed,
        ...originals.slice(index + 1).filter(Boolean),
      ];
      const layout = layoutOne(
        normalizeText(list[index].text),
        original,
        bounds,
        obstacles,
        measure,
        settings,
        availables[index],
      );
      results[index] = { ...layout, original };
      placed.push(layout.rect);
    }
    return results;
  }

  globalThis.ACTTypesetting = Object.freeze({
    DEFAULTS,
    ELLIPSIS,
    createMeasurer,
    normalizeText,
    wrapText,
    layoutRegions,
    preferredFontSize,
  });
})();
