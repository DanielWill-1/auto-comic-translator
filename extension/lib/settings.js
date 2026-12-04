import {
  DEFAULT_BACKEND_URL,
  DISPLAY_MODES,
  SOURCE_LANGUAGES,
} from "./constants.js";
import { isGlossary } from "./glossary-text.js";
import "./theme.js";

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  showOverlays: true,
  backendUrl: DEFAULT_BACKEND_URL,
  sourceLanguage: "auto",
  targetLanguage: "en",
  displayMode: "overlay",
  // Developer options: shows the debug card and candidate outlines on the page.
  debugMode: false,
  // Fast mode: the backend's smaller OCR models. Several times quicker, but it may
  // miss or alter some characters. Off by default.
  fastMode: false,
  // Smart text fitting (Phase 4.1): grow and re-flow translated text so it is readable.
  // Off keeps the text strictly in the source text's box.
  smartTypesetting: true,
  // Phase 4.7: paint over the source text inside flat-coloured speech bubbles.
  cleanBubbles: true,
  // Phase 4.4: remember each chapter's progress and bring translations back on reload.
  rememberChapters: true,
  // Phase 4.4: how many pages after the one being read are translated in advance.
  // 0 turns it off.
  translateAhead: 2,
  // Phase 4.6: the reader's own names and terms, sent with each translation request.
  glossary: Object.freeze([]),
  // Light or dark for the popup and the feed; "system" follows the computer.
  theme: "system",
});

const SETTING_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));
const SOURCE_VALUES = new Set(SOURCE_LANGUAGES.map(({ value }) => value));
const DISPLAY_VALUES = new Set(DISPLAY_MODES.map(({ value }) => value));
const THEME_VALUES = new Set(globalThis.ACTTheme.CHOICES);
export const TRANSLATE_AHEAD_CHOICES = Object.freeze([0, 1, 2, 4]);

export function normalizeBackendUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Enter a backend URL.");
  }

  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error("Use an HTTP or HTTPS URL.");
  }

  const normalized = trimmed.replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Enter a valid backend URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Use an HTTP or HTTPS URL.");
  }
  if (!parsed.hostname) {
    throw new Error("Enter a valid backend host.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Backend URLs cannot contain login credentials.");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("Backend URLs cannot contain a query or fragment.");
  }

  return normalized;
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  let backendUrl =
    typeof stored.backendUrl === "string"
      ? stored.backendUrl
      : DEFAULT_SETTINGS.backendUrl;
  try {
    backendUrl = normalizeBackendUrl(backendUrl);
  } catch {
    // Keep a previously saved invalid value visible so the popup can explain it.
  }

  return {
    enabled:
      typeof stored.enabled === "boolean"
        ? stored.enabled
        : DEFAULT_SETTINGS.enabled,
    showOverlays:
      typeof stored.showOverlays === "boolean"
        ? stored.showOverlays
        : DEFAULT_SETTINGS.showOverlays,
    backendUrl,
    sourceLanguage: SOURCE_VALUES.has(stored.sourceLanguage)
      ? stored.sourceLanguage
      : DEFAULT_SETTINGS.sourceLanguage,
    targetLanguage: "en",
    displayMode: DISPLAY_VALUES.has(stored.displayMode)
      ? stored.displayMode
      : DEFAULT_SETTINGS.displayMode,
    debugMode:
      typeof stored.debugMode === "boolean"
        ? stored.debugMode
        : DEFAULT_SETTINGS.debugMode,
    fastMode:
      typeof stored.fastMode === "boolean"
        ? stored.fastMode
        : DEFAULT_SETTINGS.fastMode,
    smartTypesetting:
      typeof stored.smartTypesetting === "boolean"
        ? stored.smartTypesetting
        : DEFAULT_SETTINGS.smartTypesetting,
    cleanBubbles:
      typeof stored.cleanBubbles === "boolean"
        ? stored.cleanBubbles
        : DEFAULT_SETTINGS.cleanBubbles,
    rememberChapters:
      typeof stored.rememberChapters === "boolean"
        ? stored.rememberChapters
        : DEFAULT_SETTINGS.rememberChapters,
    translateAhead: TRANSLATE_AHEAD_CHOICES.includes(stored.translateAhead)
      ? stored.translateAhead
      : DEFAULT_SETTINGS.translateAhead,
    glossary: isGlossary(stored.glossary) ? stored.glossary : [],
    theme: THEME_VALUES.has(stored.theme) ? stored.theme : DEFAULT_SETTINGS.theme,
  };
}

export async function saveSetting(key, value) {
  if (!SETTING_KEYS.has(key)) {
    throw new Error("Unknown setting.");
  }

  let validatedValue = value;
  if (key === "enabled" && typeof value !== "boolean") {
    throw new Error("Invalid translator setting.");
  }
  if (key === "showOverlays" && typeof value !== "boolean") {
    throw new Error("Invalid overlay setting.");
  }
  if (key === "debugMode" && typeof value !== "boolean") {
    throw new Error("Invalid developer option.");
  }
  if (key === "fastMode" && typeof value !== "boolean") {
    throw new Error("Invalid fast mode setting.");
  }
  if (key === "smartTypesetting" && typeof value !== "boolean") {
    throw new Error("Invalid text fitting setting.");
  }
  if (key === "cleanBubbles" && typeof value !== "boolean") {
    throw new Error("Invalid clean bubbles setting.");
  }
  if (key === "rememberChapters" && typeof value !== "boolean") {
    throw new Error("Invalid chapter setting.");
  }
  if (key === "translateAhead" && !TRANSLATE_AHEAD_CHOICES.includes(value)) {
    throw new Error("Choose how many pages to translate ahead.");
  }
  if (key === "glossary" && !isGlossary(value)) {
    throw new Error("Invalid name list.");
  }
  if (key === "theme" && !THEME_VALUES.has(value)) {
    throw new Error("Choose a light or dark theme.");
  }
  if (key === "backendUrl") {
    validatedValue = normalizeBackendUrl(value);
  }
  if (key === "sourceLanguage" && !SOURCE_VALUES.has(value)) {
    throw new Error("Choose a supported source language.");
  }
  if (key === "displayMode" && !DISPLAY_VALUES.has(value)) {
    throw new Error("Choose a supported display mode.");
  }
  if (key === "targetLanguage" && value !== "en") {
    throw new Error("English is the only supported target language.");
  }

  await chrome.storage.local.set({ [key]: validatedValue });
  return validatedValue;
}
