/*
 * Phase 3.7 — user-facing error categories.
 *
 * Turns a `TranslationError` (kind plus optional HTTP status and API error code)
 * into a small, stable description the UI can show: a category, a short title for
 * badges, and one sentence of guidance. Raw backend text, request IDs, URLs, and
 * file paths are never part of the description, so nothing sensitive can reach the
 * page through it.
 *
 * Pure and dependency-free so it can be tested without a browser.
 */
(() => {
  const CATEGORY = Object.freeze({
    OFFLINE: "offline",
    TIMEOUT: "timeout",
    OCR_UNAVAILABLE: "ocr-unavailable",
    IMAGE: "image-unreadable",
    IMAGE_SERVER: "image-server-not-allowed",
    BACKEND: "backend-error",
    RESPONSE: "invalid-response",
    CONFIGURATION: "configuration",
    UNKNOWN: "unknown",
  });

  const LANGUAGE_NAMES = Object.freeze({
    ja: "Japanese",
    ko: "Korean",
    "zh-Hans": "Chinese",
    "zh-Hant": "Chinese",
    zh: "Chinese",
  });

  // HTTP statuses the backend uses for "this image was rejected".
  const IMAGE_REJECTED_STATUSES = new Set([400, 413, 415, 422]);

  function ocrMessage(sourceLanguage) {
    const name = LANGUAGE_NAMES[sourceLanguage];
    return name
      ? `The local OCR models for ${name} are not installed.`
      : "No local OCR models are installed for this language.";
  }

  function build(category, title, message, { retryable = true } = {}) {
    return Object.freeze({
      category,
      title,
      message,
      retryable,
      // Offline is the only category that pauses the whole queue.
      offline: category === CATEGORY.OFFLINE,
    });
  }

  function describeError(error, { sourceLanguage = "auto" } = {}) {
    const kind = typeof error?.kind === "string" ? error.kind : "";
    const status = Number.isInteger(error?.status) ? error.status : null;
    const code = typeof error?.code === "string" ? error.code : "";

    switch (kind) {
      case "backend-network":
        return build(
          CATEGORY.OFFLINE,
          "Backend offline",
          "The local translator can't be reached. Run start-backend.bat; translation then resumes.",
        );
      case "timeout":
        return build(
          CATEGORY.TIMEOUT,
          "Timed out",
          "The translation took too long. Try again, or turn on Fast mode in the popup.",
        );
      case "image-origin":
        return build(
          CATEGORY.IMAGE_SERVER,
          "Image server not allowed",
          "This page's images come from a server you have not allowed. Press \"Update image servers\" in the popup.",
        );
      case "image-fetch":
      case "image":
        return build(
          CATEGORY.IMAGE,
          "Image can't be read",
          "The page's image could not be read or is too large to send.",
        );
      case "malformed":
      case "incompatible-api":
        return build(
          CATEGORY.RESPONSE,
          "Unexpected response",
          "The backend answered in a way this extension doesn't understand. Update both to the same version.",
          { retryable: kind === "malformed" },
        );
      case "configuration":
        return build(
          CATEGORY.CONFIGURATION,
          "Settings need attention",
          "Open the extension popup and check the backend address and language.",
          { retryable: false },
        );
      case "backend-api":
        if (status === 503 && code === "OCR_READERS_UNAVAILABLE") {
          return build(
            CATEGORY.OCR_UNAVAILABLE,
            "OCR language not installed",
            ocrMessage(sourceLanguage),
          );
        }
        if (status !== null && IMAGE_REJECTED_STATUSES.has(status)) {
          return build(
            CATEGORY.IMAGE,
            "Image rejected",
            "The backend could not accept this image.",
          );
        }
        return build(
          CATEGORY.BACKEND,
          "Backend error",
          "The backend hit a problem while translating this image.",
        );
      default:
        return build(
          CATEGORY.UNKNOWN,
          "Translation failed",
          "Something went wrong while translating this image.",
        );
    }
  }

  globalThis.ACTErrorInfo = Object.freeze({ CATEGORY, describeError });
})();
