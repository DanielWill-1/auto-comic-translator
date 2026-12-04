/*
 * Phase 3.7 — pure helpers for the popup's status and language availability.
 *
 * No DOM and no `chrome.*`: everything here takes plain data, so it can be tested
 * without a browser.
 */

// Popup source-language value -> the language key the backend reports in
// `/ready` `ocr_languages`. `auto` has no key of its own: it is usable as soon as
// any reader is installed.
const BACKEND_LANGUAGE_KEY = Object.freeze({
  auto: null,
  ja: "ja",
  ko: "ko",
  "zh-Hans": "zh",
  "zh-Hant": "zh-Hant",
});

/*
 * Which source languages the backend can actually serve.
 *
 * `ocrLanguages` is the list from `/ready`; anything that is not an array (the
 * backend is unreachable or too old to report it) means "unknown", and nothing is
 * disabled because of a guess.
 */
export function languageAvailability(ocrLanguages) {
  const known = Array.isArray(ocrLanguages);
  const result = {};
  for (const [value, key] of Object.entries(BACKEND_LANGUAGE_KEY)) {
    if (!known) {
      result[value] = { available: true, known: false };
    } else if (key === null) {
      result[value] = { available: ocrLanguages.length > 0, known: true };
    } else {
      result[value] = { available: ocrLanguages.includes(key), known: true };
    }
  }
  return result;
}

/*
 * One-sentence explanation shown under the language picker when the saved choice
 * cannot be served, or an empty string when there is nothing to say.
 */
export function languageNote(selected, availability) {
  const entry = availability?.[selected];
  if (!entry || entry.available || !entry.known) {
    return "";
  }
  return selected === "auto"
    ? "No OCR models are installed on the backend, so nothing can be translated yet."
    : "This language's OCR models are not installed on the backend. Pick another language or install them.";
}

/*
 * The installed-language list that applies to the chosen speed.
 *
 * `ocrProfiles` is `/ready`'s per-profile map and `fallback` the server-default
 * list. When the backend does not report per-profile lists (an older backend) the
 * default list is all there is, whatever mode is chosen.
 */
export function languagesForMode(ocrProfiles, fastMode, fallback) {
  const list = ocrProfiles?.[fastMode ? "fast" : "accurate"];
  return Array.isArray(list) ? list : fallback;
}

/*
 * Whether Fast mode can be used, and a note when it cannot.
 *
 * Unknown (no report from the backend) leaves the switch usable: nothing is
 * disabled because of a guess.
 */
export function fastModeAvailability(ocrProfiles) {
  const fast = ocrProfiles?.fast;
  if (!Array.isArray(fast)) {
    return { available: true, note: "" };
  }
  if (fast.length === 0) {
    return {
      available: false,
      note: "The faster OCR models are not installed on the backend.",
    };
  }
  return { available: true, note: "" };
}

const PLURAL = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/*
 * Summary of the active page for the popup.
 *
 * `status` is the content script's `ACT_GET_PAGE_STATUS` answer, or null/undefined
 * when the page has no content script (a browser page, or a site the extension is
 * not enabled on).
 */
export function formatPageStatus(status) {
  if (!status || status.ok !== true) {
    return { text: "The translator is not active on this page.", tone: "idle" };
  }
  if (status.enabled === false) {
    return { text: "The translator is turned off.", tone: "idle" };
  }

  const counts = status.counts || {};
  const queued = Number(counts.queued) || 0;
  const translating = Number(counts.processing) || 0;
  const translated = Number(counts.success) || 0;
  const failed = Number(counts.error) || 0;

  if (status.paused === true) {
    const waiting = queued + translating;
    return {
      text:
        waiting > 0
          ? `Waiting for the backend. ${PLURAL(waiting, "image")} will translate when it is back.`
          : "Waiting for the backend.",
      tone: "warn",
    };
  }

  const parts = [];
  if (translated) parts.push(`${translated} translated`);
  if (translating) parts.push(`${translating} translating`);
  if (queued) parts.push(`${queued} queued`);
  if (failed) parts.push(`${failed} failed`);
  if (parts.length === 0) {
    return { text: "No comic images translated yet.", tone: "idle" };
  }
  return {
    text: parts.join(" · "),
    tone: failed > 0 ? "warn" : translating + queued > 0 ? "busy" : "idle",
  };
}

/*
 * The page's non-zero counts, in the order the popup's legend shows them. Null when a
 * sentence says it better: no content script, translator off, backend away, or nothing
 * to count yet.
 */
export function pageCounts(status) {
  if (!status || status.ok !== true || status.enabled === false || status.paused === true) {
    return null;
  }
  const counts = status.counts || {};
  const entries = [
    ["translated", counts.success],
    ["translating", counts.processing],
    ["queued", counts.queued],
    ["failed", counts.error],
  ]
    .map(([key, count]) => ({ key, count: Number(count) || 0 }))
    .filter((entry) => entry.count > 0);
  return entries.length > 0 ? entries : null;
}

/*
 * The chapter's progress bar: how much of the chapter is translated, and how much of the
 * rest is being translated right now. Null when there is no chapter to measure.
 */
export function chapterProgress(chapter, status) {
  const total = Number(chapter?.total) || 0;
  if (total <= 0 || chapter.forgotten === true) {
    return null;
  }
  const translated = Math.min(Number(chapter.translated) || 0, total);
  const translating = Math.min(Number(status?.counts?.processing) || 0, total - translated);
  const noText = Number(chapter.noText) || 0;
  // Rounded down, so a chapter never reads 100% while a page is still missing.
  const percent = Math.floor((translated * 100) / total);
  return {
    total,
    translated,
    translatedPercent: (translated * 100) / total,
    translatingPercent: (translating * 100) / total,
    label: `${translated} of ${total} \u00B7 ${percent}%${noText ? ` \u00B7 ${noText} without text` : ""}`,
  };
}

/*
 * The popup's line about the chapter on the active page (Phase 4.4), and which of its
 * buttons make sense. `chapter` is the content script's summary; null when the page does
 * not remember chapters or has no comic images.
 */
export function formatChapterStatus(chapter) {
  if (!chapter) {
    return null;
  }
  if (chapter.forgotten === true) {
    return {
      text: "Chapter forgotten. It is remembered again after a reload.",
      canRetry: false,
      canForget: false,
    };
  }
  const total = Number(chapter.total) || 0;
  if (total === 0) {
    return null;
  }
  const translated = Number(chapter.translated) || 0;
  const noText = Number(chapter.noText) || 0;
  const failed = Number(chapter.failed) || 0;
  const parts = [`Chapter: ${translated} of ${PLURAL(total, "image")} translated`];
  if (noText) parts.push(`${noText} without text`);
  if (failed) parts.push(`${failed} failed`);
  return { text: parts.join(" · "), canRetry: failed > 0, canForget: true };
}
