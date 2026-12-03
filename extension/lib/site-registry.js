/*
 * Phase 3.7 / C.3 — the sites the user turned the extension on for.
 *
 * Everything here takes the `chrome` object as a parameter, so the whole flow
 * (permission check, script registration, injection into the open tab, removal,
 * restart repair, and the worker's checks on a content script's requests) is
 * covered by tests with a stub instead of a browser.
 *
 * Privacy rule: nothing is injected into a site the user did not enable, and the
 * browser permission is requested by the popup, from a click, for the origins the
 * popup shows.
 */
import {
  CONTENT_SCRIPT_FILES,
  CONTENT_STYLE_FILES,
  FIXTURE_ORIGIN,
  MAX_IMAGE_BYTES,
  SCRIPT_ID_PREFIX,
  bytesToBase64,
  isAllowedContentOrigin,
  isPermittedImageUrl,
  matchPattern,
  normalizeSite,
  normalizeSites,
  originOf,
  permissionOrigins,
  releasableOrigins,
  scriptIdFor,
  siteFor,
} from "./sites.js";

export const STORAGE_KEY = "enabledSites";
export const IMAGE_FETCH_TIMEOUT_MS = 20_000;

export class SiteError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SiteError";
    this.code = code;
  }
}

export async function loadSites(chromeApi) {
  const stored = await chromeApi.storage.local.get({ [STORAGE_KEY]: [] });
  return normalizeSites(stored[STORAGE_KEY]);
}

async function saveSites(chromeApi, sites) {
  await chromeApi.storage.local.set({ [STORAGE_KEY]: normalizeSites(sites) });
}

function scriptDefinition(site) {
  return {
    id: scriptIdFor(site.origin),
    matches: [matchPattern(site.origin)],
    js: [...CONTENT_SCRIPT_FILES],
    css: [...CONTENT_STYLE_FILES],
    runAt: "document_idle",
    allFrames: false,
    persistAcrossSessions: true,
  };
}

async function registerScript(chromeApi, site) {
  const id = scriptIdFor(site.origin);
  const existing = await chromeApi.scripting.getRegisteredContentScripts({ ids: [id] });
  if (existing.length > 0) {
    await chromeApi.scripting.unregisterContentScripts({ ids: [id] });
  }
  await chromeApi.scripting.registerContentScripts([scriptDefinition(site)]);
}

/*
 * Turn the extension on for one site.
 *
 * The browser permission must already be granted (the popup asked for it from a
 * click); this refuses to register anything without it. When `tabId` is given the
 * scripts are also injected into that open tab, so the user does not have to
 * reload to see it work.
 */
export async function enableSite(chromeApi, { origin, extraOrigins = [], tabId } = {}) {
  const site = normalizeSite({ origin, extraOrigins });
  if (!site) {
    throw new SiteError("invalid-site", "That site can't be enabled.");
  }
  const granted = await chromeApi.permissions.contains({
    origins: permissionOrigins(site),
  });
  if (!granted) {
    throw new SiteError("permission-missing", "The browser permission for this site was not granted.");
  }

  await registerScript(chromeApi, site);
  const others = (await loadSites(chromeApi)).filter((entry) => entry.origin !== site.origin);
  await saveSites(chromeApi, [...others, site]);

  let injected = false;
  if (Number.isInteger(tabId)) {
    try {
      await chromeApi.scripting.insertCSS({
        target: { tabId },
        files: [...CONTENT_STYLE_FILES],
      });
      await chromeApi.scripting.executeScript({
        target: { tabId },
        files: [...CONTENT_SCRIPT_FILES],
      });
      injected = true;
    } catch {
      // The registration still applies from the next page load.
    }
  }
  return { site, injected };
}

/*
 * Turn the extension off for one site: stop injecting, forget it, and give back the
 * browser permissions no other site still needs.
 */
export async function disableSite(chromeApi, origin) {
  const sites = await loadSites(chromeApi);
  const removed = siteFor(origin, sites);
  if (!removed) {
    return { removed: false };
  }
  const id = scriptIdFor(origin);
  const registered = await chromeApi.scripting.getRegisteredContentScripts({ ids: [id] });
  if (registered.length > 0) {
    await chromeApi.scripting.unregisterContentScripts({ ids: [id] });
  }
  const remaining = sites.filter((site) => site.origin !== origin);
  await saveSites(chromeApi, remaining);

  const releasable = releasableOrigins(removed, remaining);
  if (releasable.length > 0) {
    try {
      await chromeApi.permissions.remove({ origins: releasable });
    } catch {
      // The site is already off; a leftover permission is harmless.
    }
  }
  return { removed: true };
}

/*
 * Make the browser's registered scripts match the saved list. Run at start-up and
 * install: registrations can be lost (an extension update, a profile reset), and
 * scripts for a site no longer saved must not linger.
 */
export async function syncRegistrations(chromeApi) {
  const sites = await loadSites(chromeApi);
  const registered = await chromeApi.scripting.getRegisteredContentScripts();
  const ours = registered.filter((script) => script.id?.startsWith(SCRIPT_ID_PREFIX));
  const wanted = new Set(sites.map((site) => scriptIdFor(site.origin)));

  const stale = ours.filter((script) => !wanted.has(script.id)).map((script) => script.id);
  if (stale.length > 0) {
    await chromeApi.scripting.unregisterContentScripts({ ids: stale });
  }
  // A registration keeps the file list it was made with, so one made by an earlier
  // version of the extension is replaced.
  const outdated = ours
    .filter((script) => wanted.has(script.id) && Array.isArray(script.js))
    .filter((script) => script.js.join("|") !== CONTENT_SCRIPT_FILES.join("|"))
    .map((script) => script.id);
  if (outdated.length > 0) {
    await chromeApi.scripting.unregisterContentScripts({ ids: outdated });
  }
  const present = new Set(
    ours.map((script) => script.id).filter((id) => !outdated.includes(id)),
  );
  const missing = [];
  for (const site of sites) {
    // A site whose permission was revoked in the browser's own settings cannot run.
    const granted = await chromeApi.permissions.contains({ origins: [matchPattern(site.origin)] });
    if (granted && !present.has(scriptIdFor(site.origin))) {
      missing.push(scriptDefinition(site));
    }
  }
  if (missing.length > 0) {
    await chromeApi.scripting.registerContentScripts(missing);
  }
  return { registered: missing.length, unregistered: stale.length };
}

/* The origin a message came from, from a content script or extension page. */
export function senderOrigin(sender) {
  if (typeof sender?.origin === "string" && sender.origin !== "null") {
    return originOf(sender.origin) || null;
  }
  return originOf(sender?.url) || null;
}

/*
 * Only a content script on the test fixture or an enabled site may use the worker.
 */
export async function isSenderAllowed(chromeApi, sender) {
  if (sender?.id !== chromeApi.runtime.id) {
    return false;
  }
  const origin = senderOrigin(sender);
  if (!origin) {
    return false;
  }
  if (origin === FIXTURE_ORIGIN) {
    return true;
  }
  return isAllowedContentOrigin(origin, await loadSites(chromeApi));
}

/* Only this extension's own popup may change which sites are enabled. */
export function isPopupSender(chromeApi, sender) {
  if (sender?.id !== chromeApi.runtime.id || typeof sender.url !== "string") {
    return false;
  }
  return sender.url.split(/[?#]/)[0] === chromeApi.runtime.getURL("popup/popup.html");
}

/*
 * Fetch one page image on behalf of a content script, for the case the page itself
 * cannot read it (a different origin: a CDN).
 *
 * Refused unless the page's site was enabled with that image server and the browser
 * still holds the permission. Cookies are not sent. The reply never contains a
 * URL, header, or error text.
 *
 * reason: "forbidden" (sender not allowed), "permission" (origin not allowed),
 * "fetch" (network, HTTP error, or not an image), "size" (over the limit).
 */
export async function fetchImageForSite(chromeApi, fetchImpl, message, sender) {
  if (!(await isSenderAllowed(chromeApi, sender))) {
    return { ok: false, reason: "forbidden" };
  }
  const pageOrigin = senderOrigin(sender);
  const sites = await loadSites(chromeApi);
  const url = message?.url;
  if (!isPermittedImageUrl(url, pageOrigin, sites)) {
    return { ok: false, reason: "permission" };
  }
  const imageOrigin = originOf(url);
  const granted = await chromeApi.permissions.contains({ origins: [matchPattern(imageOrigin)] });
  if (!granted) {
    return { ok: false, reason: "permission" };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      credentials: "omit",
      redirect: "follow",
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, reason: "fetch" };
    }
    const declared = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
      return { ok: false, reason: "size" };
    }
    const imageType = (response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!imageType.startsWith("image/")) {
      return { ok: false, reason: "fetch" };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) {
      return { ok: false, reason: "fetch" };
    }
    if (bytes.length > MAX_IMAGE_BYTES) {
      return { ok: false, reason: "size" };
    }
    return { ok: true, imageType, imageBase64: bytesToBase64(bytes) };
  } catch {
    return { ok: false, reason: "fetch" };
  } finally {
    clearTimeout(timeoutId);
  }
}
