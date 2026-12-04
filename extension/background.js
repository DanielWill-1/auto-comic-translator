import "./lib/translation-api.js";
import { checkHealth } from "./lib/api.js";
import {
  disableSite,
  enableSite,
  fetchImageForSite,
  isPopupSender,
  isSenderAllowed,
  syncRegistrations,
} from "./lib/site-registry.js";

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const SOURCE_LANGUAGES = new Set([
  "auto",
  "ja",
  "ko",
  "zh-Hans",
  "zh-Hant",
]);
const OCR_PROFILES = new Set(["accurate", "fast"]);
const activeRequests = new Map();

class WorkerRequestError extends Error {
  constructor(kind, message, requestId = null) {
    super(message);
    this.kind = kind;
    this.requestId = requestId;
  }
}

function imageFromMessage(message) {
  if (
    typeof message.imageBase64 !== "string" ||
    message.imageBase64.length === 0 ||
    message.imageBase64.length > MAX_BASE64_LENGTH
  ) {
    throw new WorkerRequestError("image", "The selected image data is invalid.");
  }

  let binary;
  try {
    binary = atob(message.imageBase64);
  } catch {
    throw new WorkerRequestError("image", "The selected image data is invalid.");
  }
  if (binary.length === 0 || binary.length > MAX_IMAGE_BYTES) {
    throw new WorkerRequestError(
      "image",
      "The selected image exceeds the backend's 20 MiB limit.",
    );
  }

  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const imageType =
    typeof message.imageType === "string" && message.imageType.length <= 100
      ? message.imageType
      : "application/octet-stream";
  return new Blob([bytes], { type: imageType });
}

function errorResponse(error) {
  return {
    ok: false,
    error: {
      kind: typeof error?.kind === "string" ? error.kind : "backend-network",
      message:
        typeof error?.message === "string"
          ? error.message.slice(0, 300)
          : "The local translation request failed.",
      requestId:
        typeof error?.requestId === "string"
          ? error.requestId
          : null,
      status:
        Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599
          ? error.status
          : null,
      code:
        typeof error?.code === "string" && /^[A-Z0-9_]{1,80}$/.test(error.code)
          ? error.code
          : null,
    },
  };
}

async function handleTranslation(message, sender) {
  const requestId = message.requestId;
  if (!(await isSenderAllowed(chrome, sender))) {
    return errorResponse(
      new WorkerRequestError(
        "configuration",
        "Translation requests are accepted only from the test page and sites you enabled.",
      ),
    );
  }
  if (
    typeof requestId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(requestId) ||
    typeof message.backendUrl !== "string" ||
    (message.backendUrl !== DEFAULT_BACKEND_URL &&
      message.backendUrl !== `${DEFAULT_BACKEND_URL}/`) ||
    !SOURCE_LANGUAGES.has(message.sourceLanguage) ||
    message.targetLanguage !== "en" ||
    (message.ocrProfile !== undefined && !OCR_PROFILES.has(message.ocrProfile))
  ) {
    return errorResponse(
      new WorkerRequestError(
        "configuration",
        "The translation request settings are not supported.",
      ),
    );
  }

  const controller = new AbortController();
  activeRequests.set(requestId, controller);
  try {
    const imageBlob = imageFromMessage(message);
    const result = await globalThis.ACTTranslationApi.submitImageFromWorker({
      imageBlob,
      sourceLanguage: message.sourceLanguage,
      targetLanguage: message.targetLanguage,
      ocrProfile: message.ocrProfile,
      glossary: message.glossary,
      backendUrl: message.backendUrl,
      signal: controller.signal,
    });
    return { ok: true, ...result };
  } catch (error) {
    return errorResponse(error);
  } finally {
    activeRequests.delete(requestId);
  }
}

function isPermittedBackendUrl(value) {
  return (
    typeof value === "string" &&
    (value === DEFAULT_BACKEND_URL || value === `${DEFAULT_BACKEND_URL}/`)
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // The content script polls this while the backend is unreachable, so it can
  // resume the queue as soon as the backend answers again. Health checks run in
  // the worker because the page's origin cannot call the local backend itself.
  if (message?.type === "ACT_CHECK_BACKEND") {
    void (async () => {
      if (
        !isPermittedBackendUrl(message.backendUrl) ||
        !(await isSenderAllowed(chrome, sender))
      ) {
        return { ok: false };
      }
      const result = await checkHealth(message.backendUrl);
      return { ok: result.state === "connected" };
    })().then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  // The page itself could not read an image (a different origin, usually a CDN).
  // The worker may fetch it only for a site the user enabled with that image
  // server, without cookies; see lib/site-registry.js.
  if (message?.type === "ACT_FETCH_IMAGE") {
    void fetchImageForSite(chrome, fetch, message, sender).then(
      sendResponse,
      () => sendResponse({ ok: false, reason: "fetch" }),
    );
    return true;
  }

  // Site opt-in. Only this extension's own popup may change the list; the popup
  // has already obtained the browser permission from a click.
  if (message?.type === "ACT_ENABLE_SITE" || message?.type === "ACT_DISABLE_SITE") {
    if (!isPopupSender(chrome, sender)) {
      sendResponse({ ok: false, code: "forbidden" });
      return false;
    }
    const action =
      message.type === "ACT_ENABLE_SITE"
        ? enableSite(chrome, {
            origin: message.origin,
            extraOrigins: message.extraOrigins,
            tabId: message.tabId,
          })
        : disableSite(chrome, message.origin);
    void action.then(
      (result) => sendResponse({ ok: true, ...result }),
      (error) =>
        sendResponse({
          ok: false,
          code: typeof error?.code === "string" ? error.code : "failed",
        }),
    );
    return true;
  }

  if (message?.type === "ACT_TRANSLATE_IMAGE") {
    void handleTranslation(message, sender).then(sendResponse, (error) =>
      sendResponse(errorResponse(error)),
    );
    return true;
  }

  if (
    message?.type === "ACT_CANCEL_TRANSLATION" &&
    sender.id === chrome.runtime.id &&
    typeof message.requestId === "string"
  ) {
    activeRequests.get(message.requestId)?.abort();
    sendResponse({ ok: true });
  }
  return false;
});

// Registered content scripts can be lost (an extension update, a reset profile),
// and a site whose permission was revoked must stop running. Keep the browser's
// registrations equal to the saved list.
function repairSiteRegistrations() {
  void syncRegistrations(chrome).catch(() => {});
}
chrome.runtime.onInstalled.addListener(repairSiteRegistrations);
chrome.runtime.onStartup.addListener(repairSiteRegistrations);
