import "../lib/chapter-store.js";
import { DISPLAY_MODES, SOURCE_LANGUAGES } from "../lib/constants.js";
import { checkHealth, fetchReadiness } from "../lib/api.js";
import { loadSites } from "../lib/site-registry.js";
import {
  hostOf,
  imageOriginsFrom,
  permissionOrigins,
  siteCardState,
  siteFor,
} from "../lib/sites.js";
import {
  fastModeAvailability,
  formatChapterStatus,
  formatPageStatus,
  languageAvailability,
  languageNote,
  languagesForMode,
} from "../lib/popup-status.js";
import {
  loadSettings,
  normalizeBackendUrl,
  saveSetting,
} from "../lib/settings.js";

const connectionCard = document.querySelector(".connection-card");
const connectionMessage = document.querySelector("#connection-message");
const checkButton = document.querySelector("#check-connection");
const enabledInput = document.querySelector("#enabled");
const showOverlaysInput = document.querySelector("#show-overlays");
const sourceSelect = document.querySelector("#source-language");
const displaySelect = document.querySelector("#display-mode");
const backendForm = document.querySelector("#backend-form");
const backendInput = document.querySelector("#backend-url");
const backendError = document.querySelector("#backend-error");
const saveFeedback = document.querySelector("#save-feedback");
const debugModeInput = document.querySelector("#debug-mode");
const fastModeInput = document.querySelector("#fast-mode");
const smartTypesettingInput = document.querySelector("#smart-typesetting");
const fastModeNote = document.querySelector("#fast-mode-note");
const languageNoteElement = document.querySelector("#language-note");
const pageStatusText = document.querySelector("#page-status-text");
const PAGE_STATUS_REFRESH_MS = 2000;
const siteText = document.querySelector("#site-text");
const siteToggle = document.querySelector("#site-toggle");
const siteUpdate = document.querySelector("#site-update");
const siteHint = document.querySelector("#site-hint");
const siteError = document.querySelector("#site-error");
const siteCount = document.querySelector("#site-count");
const siteList = document.querySelector("#site-list");
const chapterBlock = document.querySelector("#chapter-block");
const chapterText = document.querySelector("#chapter-text");
const chapterRetry = document.querySelector("#chapter-retry");
const chapterForget = document.querySelector("#chapter-forget");
const translateAheadSelect = document.querySelector("#translate-ahead");
const rememberChaptersInput = document.querySelector("#remember-chapters");
const clearChaptersButton = document.querySelector("#clear-chapters");

function addOptions(select, options) {
  for (const { value, label } of options) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
}

function showConnection(state, message) {
  connectionCard.dataset.state = state;
  connectionMessage.textContent = message;
}

function showBackendError(message) {
  backendError.textContent = message;
  backendInput.setAttribute("aria-invalid", message ? "true" : "false");
}

// Disable the source languages the backend has no OCR models for, and explain a
// saved choice that cannot be served. Unknown availability disables nothing.
function applyLanguageAvailability(ocrLanguages) {
  const availability = languageAvailability(ocrLanguages);
  for (const option of sourceSelect.options) {
    const entry = availability[option.value];
    const baseLabel = option.dataset.baseLabel || option.textContent;
    option.dataset.baseLabel = baseLabel;
    const unavailable = entry?.known === true && entry.available === false;
    option.disabled = unavailable;
    option.textContent = unavailable ? `${baseLabel} (not installed)` : baseLabel;
  }
  languageNoteElement.textContent = languageNote(sourceSelect.value, availability);
}

// The last /ready answer, kept so the language list can follow the Fast mode
// switch without asking the backend again.
let lastReadiness = { ocrLanguages: null, ocrProfiles: null };

function applyReadiness() {
  const { available, note } = fastModeAvailability(lastReadiness.ocrProfiles);
  fastModeNote.textContent = note;
  // A saved "on" stays on and visible; it just cannot be switched on from here
  // while the models are missing, and requests keep working as the backend allows.
  fastModeInput.disabled = !available && !fastModeInput.checked;
  applyLanguageAvailability(
    languagesForMode(
      lastReadiness.ocrProfiles,
      fastModeInput.checked,
      lastReadiness.ocrLanguages,
    ),
  );
}

async function refreshReadiness(baseUrl) {
  lastReadiness = await fetchReadiness(baseUrl);
  applyReadiness();
}

// A message to the active tab's content script. A page without one (a browser page,
// or a site the extension is not enabled on) simply has no answer.
async function askPage(message) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id !== undefined) {
      return await chrome.tabs.sendMessage(tab.id, message);
    }
  } catch {
    // No content script on this page.
  }
  return null;
}

function showChapter(summary) {
  const view = formatChapterStatus(summary);
  chapterBlock.hidden = view === null;
  chapterText.textContent = view?.text ?? "";
  chapterRetry.hidden = view?.canRetry !== true;
  chapterForget.hidden = view?.canForget !== true;
}

// Ask the active tab's content script what it is doing.
async function refreshPageStatus() {
  const status = await askPage({ type: "ACT_GET_PAGE_STATUS" });
  const { text, tone } = formatPageStatus(status);
  pageStatusText.textContent = text;
  pageStatusText.dataset.tone = tone;
  showChapter(status?.ok === true ? status.chapter : null);
}

async function chapterAction(type, done) {
  const reply = await askPage({ type });
  showSaveFeedback(reply?.ok === true ? done : "The page did not answer");
  await refreshPageStatus();
}

async function clearChapterData() {
  try {
    await globalThis.ACTChapterStore.clearAllChapters(chrome.storage.local);
    showSaveFeedback("Chapter data cleared");
  } catch {
    showSaveFeedback("Could not clear chapter data");
  }
  await refreshPageStatus();
}

// --- This site (C.3) ---------------------------------------------------------------

let activeTab = null;
let enabledSites = [];

function showSiteError(message) {
  siteError.textContent = message;
}

function renderSiteList() {
  siteCount.textContent = String(enabledSites.length);
  const items = enabledSites.map((site) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = hostOf(site.origin);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${hostOf(site.origin)}`);
    remove.addEventListener("click", () => removeSite(site.origin));
    item.append(name, remove);
    return item;
  });
  siteList.replaceChildren(...items);
}

async function refreshSite() {
  try {
    enabledSites = await loadSites(chrome);
    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    enabledSites = [];
    activeTab = null;
  }
  const state = siteCardState(activeTab?.url, enabledSites);
  siteText.textContent = state.text;
  const canToggle = state.kind === "enabled" || state.kind === "disabled";
  siteToggle.hidden = !canToggle;
  siteToggle.textContent =
    state.kind === "enabled" ? "Disable on this site" : "Enable on this site";
  siteUpdate.hidden = state.kind !== "enabled";
  siteHint.hidden = state.kind !== "disabled";
  renderSiteList();
}

// The distinct servers the open page's comic-sized images come from. The page's own
// origin is not included: it is asked for anyway.
async function scanImageOrigins(tab, pageOrigin) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () =>
        Array.from(document.images)
          .filter((image) => (image.naturalWidth || image.width) >= 200 || (image.naturalHeight || image.height) >= 200)
          .map((image) => image.currentSrc || image.src),
    });
    return imageOriginsFrom(injection?.result, pageOrigin);
  } catch {
    return [];
  }
}

// Enable the site, or widen it to image servers the page uses now. The browser's
// permission prompt is the only thing that grants access, and it is shown for
// exactly the origins listed here.
async function enableOrUpdateSite() {
  const state = siteCardState(activeTab?.url, enabledSites);
  if (state.kind !== "disabled" && state.kind !== "enabled") {
    return;
  }
  showSiteError("");
  siteToggle.disabled = true;
  siteUpdate.disabled = true;
  try {
    const known = siteFor(state.origin, enabledSites)?.extraOrigins ?? [];
    const found = await scanImageOrigins(activeTab, state.origin);
    // Servers allowed earlier come first so they are never pushed out by the cap.
    const extraOrigins = imageOriginsFrom([...known, ...found], state.origin);
    const granted = await chrome.permissions.request({
      origins: permissionOrigins({ origin: state.origin, extraOrigins }),
    });
    if (!granted) {
      showSiteError("Permission was not granted, so nothing was changed.");
      return;
    }
    const reply = await chrome.runtime.sendMessage({
      type: "ACT_ENABLE_SITE",
      origin: state.origin,
      extraOrigins,
      tabId: activeTab.id,
    });
    if (reply?.ok !== true) {
      showSiteError("Could not enable this site. Try again.");
    }
  } catch {
    showSiteError("Could not enable this site. Try again.");
  } finally {
    siteToggle.disabled = false;
    siteUpdate.disabled = false;
    await refreshSite();
  }
}

async function removeSite(origin) {
  showSiteError("");
  try {
    const reply = await chrome.runtime.sendMessage({ type: "ACT_DISABLE_SITE", origin });
    if (reply?.ok !== true) {
      showSiteError("Could not remove this site. Try again.");
    }
  } catch {
    showSiteError("Could not remove this site. Try again.");
  }
  await refreshSite();
}

function showSaveFeedback(message) {
  saveFeedback.textContent = message;
}

async function persistPreference(key, value) {
  try {
    await saveSetting(key, value);
    showSaveFeedback("Saved");
  } catch {
    showSaveFeedback("Could not save");
  }
}

async function saveBackendUrl() {
  let normalizedUrl;
  try {
    normalizedUrl = normalizeBackendUrl(backendInput.value);
    await saveSetting("backendUrl", normalizedUrl);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not save this URL.";
    showBackendError(message);
    showConnection("not-checked", "Backend URL is invalid.");
    showSaveFeedback("");
    backendInput.focus();
    return null;
  }

  backendInput.value = normalizedUrl;
  showBackendError("");
  showConnection("not-checked", "Backend URL saved. Check connection to verify.");
  showSaveFeedback("Backend URL saved");
  return normalizedUrl;
}

async function runHealthCheck(baseUrl = backendInput.value) {
  let normalizedUrl;
  try {
    normalizedUrl = normalizeBackendUrl(baseUrl);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Enter a valid backend URL.";
    showBackendError(message);
    showConnection("disconnected", "Backend URL needs attention.");
    return;
  }

  backendInput.value = normalizedUrl;
  showBackendError("");
  showConnection("checking", "Checking backend…");
  checkButton.disabled = true;
  checkButton.textContent = "Checking…";
  const result = await checkHealth(normalizedUrl);
  showConnection(result.state, result.message);
  if (result.state === "connected") {
    await refreshReadiness(normalizedUrl);
  } else {
    lastReadiness = { ocrLanguages: null, ocrProfiles: null };
    applyReadiness();
  }
  checkButton.disabled = false;
  checkButton.textContent = "Check";
}

async function handleConnectionCheck() {
  const normalizedUrl = await saveBackendUrl();
  if (normalizedUrl) {
    await runHealthCheck(normalizedUrl);
  }
}

async function initialize() {
  addOptions(sourceSelect, SOURCE_LANGUAGES);
  addOptions(
    displaySelect,
    DISPLAY_MODES.map(({ value, label }) => ({ value, label })),
  );

  try {
    const settings = await loadSettings();
    enabledInput.checked = settings.enabled;
    showOverlaysInput.checked = settings.showOverlays;
    sourceSelect.value = settings.sourceLanguage;
    displaySelect.value = settings.displayMode;
    debugModeInput.checked = settings.debugMode;
    fastModeInput.checked = settings.fastMode;
    smartTypesettingInput.checked = settings.smartTypesetting;
    translateAheadSelect.value = String(settings.translateAhead);
    rememberChaptersInput.checked = settings.rememberChapters;
    backendInput.value = settings.backendUrl;
    void refreshSite();
    void refreshPageStatus();
    setInterval(refreshPageStatus, PAGE_STATUS_REFRESH_MS);
    await runHealthCheck(settings.backendUrl);
  } catch {
    showConnection("disconnected", "Could not load extension settings.");
    showSaveFeedback("Settings unavailable");
  }
}

enabledInput.addEventListener("change", () => {
  persistPreference("enabled", enabledInput.checked);
});

showOverlaysInput.addEventListener("change", () => {
  persistPreference("showOverlays", showOverlaysInput.checked);
});

sourceSelect.addEventListener("change", () => {
  persistPreference("sourceLanguage", sourceSelect.value);
  void refreshReadiness(backendInput.value);
});

siteToggle.addEventListener("click", () => {
  const state = siteCardState(activeTab?.url, enabledSites);
  if (state.kind === "enabled") {
    void removeSite(state.origin);
  } else {
    void enableOrUpdateSite();
  }
});

siteUpdate.addEventListener("click", () => {
  void enableOrUpdateSite();
});

smartTypesettingInput.addEventListener("change", () => {
  persistPreference("smartTypesetting", smartTypesettingInput.checked);
});

fastModeInput.addEventListener("change", () => {
  persistPreference("fastMode", fastModeInput.checked);
  // The installed languages can differ between the two model sets.
  applyReadiness();
});

translateAheadSelect.addEventListener("change", () => {
  persistPreference("translateAhead", Number(translateAheadSelect.value));
});

rememberChaptersInput.addEventListener("change", () => {
  persistPreference("rememberChapters", rememberChaptersInput.checked);
});

chapterRetry.addEventListener("click", () => {
  void chapterAction("ACT_RETRY_FAILED", "Retrying failed images");
});

chapterForget.addEventListener("click", () => {
  void chapterAction("ACT_FORGET_CHAPTER", "Chapter forgotten");
});

clearChaptersButton.addEventListener("click", () => {
  void clearChapterData();
});

debugModeInput.addEventListener("change", () => {
  persistPreference("debugMode", debugModeInput.checked);
});

displaySelect.addEventListener("change", () => {
  persistPreference("displayMode", displaySelect.value);
});

backendForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await saveBackendUrl();
});

checkButton.addEventListener("click", handleConnectionCheck);

backendInput.addEventListener("input", () => {
  if (backendError.textContent) {
    showBackendError("");
  }
});

initialize();
