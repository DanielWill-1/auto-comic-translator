import { API_VERSION, HEALTH_TIMEOUT_MS } from "./constants.js";
import { normalizeBackendUrl } from "./settings.js";
import "./translation-api.js";

export async function translateImage(options) {
  return globalThis.ACTTranslationApi.translateImage(options);
}

function isPermittedDefaultBackend(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    return (
      parsed.origin === "http://127.0.0.1:8000" &&
      parsed.pathname === "/"
    );
  } catch {
    return false;
  }
}

export async function checkHealth(
  baseUrl,
  timeoutMs = HEALTH_TIMEOUT_MS,
) {
  let normalizedUrl;
  try {
    normalizedUrl = normalizeBackendUrl(baseUrl);
  } catch {
    return {
      state: "disconnected",
      message: "Enter a valid HTTP or HTTPS backend URL.",
    };
  }

  if (!isPermittedDefaultBackend(normalizedUrl)) {
    return {
      state: "permission-needed",
      message: "Custom host saved; browser permission support is needed to check it.",
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${normalizedUrl}/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    });

    if (!response.ok) {
      return {
        state: "disconnected",
        message: `Backend returned HTTP ${response.status}.`,
      };
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      return {
        state: "disconnected",
        message: "Backend returned invalid JSON.",
      };
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return {
        state: "disconnected",
        message: "Backend returned an invalid health response.",
      };
    }
    if (payload.api_version !== API_VERSION) {
      return {
        state: "incompatible",
        message: "Unsupported backend API version.",
      };
    }
    if (payload.status !== "ok") {
      return {
        state: "disconnected",
        message: "Backend health check did not pass.",
      };
    }

    return { state: "connected", message: "Backend connected." };
  } catch (error) {
    if (error?.name === "AbortError") {
      return { state: "disconnected", message: "Backend check timed out." };
    }
    return { state: "disconnected", message: "Backend offline. Start it with start-backend.bat." };
  } finally {
    clearTimeout(timeoutId);
  }
}

const KNOWN_OCR_LANGUAGES = new Set(["ko", "ja", "zh", "zh-Hant"]);

/*
 * Which OCR languages the backend can serve, from `GET /ready`.
 *
 * `/ready` answers 503 until every OCR reader has been initialized, but still
 * includes `ocr_languages`, so the body is read whatever the status. Anything
 * unexpected yields `ocrLanguages: null` ("unknown") rather than a guess, and the
 * caller disables nothing in that case.
 */
export async function fetchReadiness(baseUrl, timeoutMs = HEALTH_TIMEOUT_MS) {
  const unknown = { ocrLanguages: null, ocrProfile: null, ocrProfiles: null };
  let normalizedUrl;
  try {
    normalizedUrl = normalizeBackendUrl(baseUrl);
  } catch {
    return unknown;
  }
  if (!isPermittedDefaultBackend(normalizedUrl)) {
    return unknown;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${normalizedUrl}/ready`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    });
    const payload = await response.json();
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      payload.api_version !== API_VERSION ||
      !Array.isArray(payload.ocr_languages)
    ) {
      return unknown;
    }
    const knownLanguages = (list) =>
      list.filter(
        (language) => typeof language === "string" && KNOWN_OCR_LANGUAGES.has(language),
      );
    // Installed languages per profile; null when an older backend does not say.
    let ocrProfiles = null;
    const reported = payload.ocr_profiles;
    if (reported && typeof reported === "object" && !Array.isArray(reported)) {
      ocrProfiles = {};
      for (const profile of ["accurate", "fast"]) {
        ocrProfiles[profile] = Array.isArray(reported[profile])
          ? knownLanguages(reported[profile])
          : null;
      }
    }
    return {
      ocrLanguages: knownLanguages(payload.ocr_languages),
      ocrProfile: typeof payload.ocr_profile === "string" ? payload.ocr_profile : null,
      ocrProfiles,
    };
  } catch {
    return unknown;
  } finally {
    clearTimeout(timeoutId);
  }
}
