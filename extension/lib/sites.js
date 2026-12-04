/*
 * Phase 3.7 / C.3 — per-site opt-in: pure helpers.
 *
 * The extension runs only on sites the user turns on. This module holds the rules
 * that decide what a "site" is and which image servers it may use, with no
 * `chrome.*` and no DOM, so every rule is unit tested. Nothing here grants access;
 * the browser's own permission prompt does that. These helpers only say what to ask
 * for and what to accept.
 */

// The development fixture is built into the manifest and always on.
export const FIXTURE_ORIGIN = "http://127.0.0.1:8080";

// Everything the content script needs, in load order. A test keeps this identical
// to the static `content_scripts` entry in manifest.json.
export const CONTENT_SCRIPT_FILES = Object.freeze([
  "lib/image-detector.js",
  "lib/error-info.js",
  "lib/translation-queue.js",
  "lib/lazy-observer.js",
  "lib/typesetting.js",
  "lib/overlay-renderer.js",
  "lib/status-badge.js",
  "lib/theme.js",
  "lib/translation-feed.js",
  "lib/translation-api.js",
  "lib/chapter-store.js",
  "content.js",
]);
export const CONTENT_STYLE_FILES = Object.freeze(["content.css"]);

export const SCRIPT_ID_PREFIX = "act-site-";
export const MAX_SITES = 50;
export const MAX_IMAGE_ORIGINS_PER_SITE = 6;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/*
 * The origin of an http(s) URL, or null for anything the extension must never run
 * on: browser pages, files, extension pages, URLs with credentials, or junk.
 */
export function originOf(url) {
  if (typeof url !== "string" || url.length === 0 || url.length > 4096) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    return null;
  }
  return parsed.origin;
}

export function matchPattern(origin) {
  return `${origin}/*`;
}

export function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return "";
  }
}

// FNV-1a: a small stable hash, so one origin always maps to one script id.
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function scriptIdFor(origin) {
  return `${SCRIPT_ID_PREFIX}${fnv1a(origin)}`;
}

/*
 * Distinct image-server origins among `urls`, other than the page's own, in first
 * seen order and capped. These are the extra origins a site needs permission for
 * (a comic's pages usually come from a CDN, not the reading page's host).
 */
export function imageOriginsFrom(urls, pageOrigin, max = MAX_IMAGE_ORIGINS_PER_SITE) {
  const found = [];
  for (const url of Array.isArray(urls) ? urls : []) {
    const origin = originOf(url);
    if (
      origin &&
      origin !== pageOrigin &&
      origin !== FIXTURE_ORIGIN &&
      !found.includes(origin)
    ) {
      found.push(origin);
      if (found.length >= max) {
        break;
      }
    }
  }
  return found;
}

/*
 * One saved site, or null when it is not valid. A site never lists the fixture,
 * never lists its own origin as an image server, and never has duplicates.
 */
export function normalizeSite(raw) {
  const origin = originOf(typeof raw?.origin === "string" ? raw.origin : "");
  if (!origin || origin !== raw.origin || origin === FIXTURE_ORIGIN) {
    return null;
  }
  const extraOrigins = imageOriginsFrom(
    Array.isArray(raw.extraOrigins) ? raw.extraOrigins : [],
    origin,
  );
  return { origin, extraOrigins };
}

/* The saved list, repaired: invalid entries dropped, duplicates merged, capped. */
export function normalizeSites(raw) {
  const sites = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const site = normalizeSite(entry);
    if (site && !sites.some((existing) => existing.origin === site.origin)) {
      sites.push(site);
      if (sites.length >= MAX_SITES) {
        break;
      }
    }
  }
  return sites;
}

/* Match patterns to request from the browser for this site. */
export function permissionOrigins(site) {
  return [site.origin, ...site.extraOrigins].map(matchPattern);
}

/* Origins that no remaining site needs any more: safe to give back. */
export function releasableOrigins(removed, remainingSites) {
  const stillNeeded = new Set(
    remainingSites.flatMap((site) => [site.origin, ...site.extraOrigins]),
  );
  return [removed.origin, ...removed.extraOrigins]
    .filter((origin) => !stillNeeded.has(origin))
    .map(matchPattern);
}

export function siteFor(origin, sites) {
  return sites.find((site) => site.origin === origin) || null;
}

/* May a content script on `pageOrigin` talk to the worker at all? */
export function isAllowedContentOrigin(pageOrigin, sites) {
  return pageOrigin === FIXTURE_ORIGIN || siteFor(pageOrigin, sites) !== null;
}

/*
 * May the worker fetch `imageUrl` for a page on `pageOrigin`? Only the page's own
 * origin or an image server that site was enabled with. Anything else is refused
 * before the browser's permission check even runs.
 */
export function isPermittedImageUrl(imageUrl, pageOrigin, sites) {
  const imageOrigin = originOf(imageUrl);
  if (!imageOrigin || !isAllowedContentOrigin(pageOrigin, sites)) {
    return false;
  }
  if (imageOrigin === pageOrigin) {
    return true;
  }
  return siteFor(pageOrigin, sites)?.extraOrigins.includes(imageOrigin) === true;
}

/*
 * What the popup shows for the active tab.
 *
 * kind: "unavailable" (not a normal web page), "fixture" (built in), "enabled",
 * or "disabled".
 */
export function siteCardState(tabUrl, sites) {
  const origin = originOf(tabUrl);
  if (!origin) {
    return {
      kind: "unavailable",
      origin: null,
      host: "",
      text: "The extension can't run on this kind of page.",
    };
  }
  const host = hostOf(origin);
  if (origin === FIXTURE_ORIGIN) {
    return { kind: "fixture", origin, host, text: `${host} is the built-in test page and is always on.` };
  }
  const site = siteFor(origin, sites);
  if (site) {
    const servers = site.extraOrigins.length;
    return {
      kind: "enabled",
      origin,
      host,
      text:
        servers > 0
          ? `Enabled on ${host}, plus ${servers} image server${servers === 1 ? "" : "s"}.`
          : `Enabled on ${host}.`,
    };
  }
  return {
    kind: "disabled",
    origin,
    host,
    text: `Not enabled on ${host}. Nothing runs on this site until you turn it on.`,
  };
}

/* Standard-base64 of bytes, in chunks that cannot overflow the call stack. */
export function bytesToBase64(bytes) {
  const chunks = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(chunks.join(""));
}
