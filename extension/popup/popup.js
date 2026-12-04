import "../lib/chapter-store.js";
import { DISPLAY_MODES, SOURCE_LANGUAGES } from "../lib/constants.js";
import { checkHealth, fetchReadiness } from "../lib/api.js";
import { loadSites } from "../lib/site-registry.js";
import { formatGlossary, parseGlossaryText } from "../lib/glossary-text.js";
import {
  FIXTURE_ORIGIN,
  hostOf,
  imageOriginsFrom,
  permissionOrigins,
  siteCardState,
  siteFor,
} from "../lib/sites.js";
import {
  chapterProgress,
  fastModeAvailability,
  formatChapterStatus,
  formatPageStatus,
  languageAvailability,
  languageNote,
  languagesForMode,
  pageCounts,
} from "../lib/popup-status.js";
import {
  loadSettings,
  normalizeBackendUrl,
  saveSetting,
} from "../lib/settings.js";

const connectionLabel = document.querySelector("#connection-label");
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
const cleanBubblesInput = document.querySelector("#clean-bubbles");
const fastModeNote = document.querySelector("#fast-mode-note");
const glossaryInput = document.querySelector("#glossary");
const glossarySave = document.querySelector("#glossary-save");
const glossaryError = document.querySelector("#glossary-error");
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
const themeToggle = document.querySelector("#theme-toggle");
const darkSheet = document.querySelector("#dark-theme");
let themePreference = "system";
const siteCard = document.querySelector(".site-card");
const siteHost = document.querySelector("#site-host");
const siteBadge = document.querySelector("#site-badge");
const sitesButton = document.querySelector("#sites-button");
const developerSection = document.querySelector(".developer");
const pageLegend = document.querySelector("#page-legend");
const chapterCount = document.querySelector("#chapter-count");
const chapterProgressBar = document.querySelector("#chapter-progress");
const progressDone = document.querySelector("#progress-done");
const progressBusy = document.querySelector("#progress-busy");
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

// The pill's word for each backend state. The full sentence goes underneath it when
// there is something to explain.
const CONNECTION_LABELS = Object.freeze({
  connected: "Connected",
  checking: "Checking\u2026",
  disconnected: "Offline",
  incompatible: "Incompatible",
  "permission-needed": "Needs access",
  "not-checked": "Not checked",
});

function showConnection(state, message) {
  const label = CONNECTION_LABELS[state] ?? CONNECTION_LABELS["not-checked"];
  checkButton.dataset.state = state;
  checkButton.setAttribute("aria-label", `Backend: ${label}. Check again`);
  connectionLabel.textContent = label;
  connectionMessage.dataset.state = state;
  connectionMessage.textContent = message;
}

// Draw the saved light/dark choice: the dark sheet is forced on, forced off, or left
// to follow the system.
function applyTheme() {
  const { DARK_QUERY, resolve } = globalThis.ACTTheme;
  const forced = { dark: "all", light: "not all" }[themePreference];
  darkSheet.media = forced ?? DARK_QUERY;
  const theme = resolve(themePreference);
  themeToggle.dataset.theme = theme;
  const label = `Switch to ${theme === "dark" ? "light" : "dark"} mode`;
  themeToggle.setAttribute("aria-label", label);
  themeToggle.setAttribute("title", label);
}

async function toggleTheme() {
  themePreference = globalThis.ACTTheme.next(themePreference);
  applyTheme();
  await persistPreference("theme", themePreference);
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

function showChapter(summary, status) {
  const view = formatChapterStatus(summary);
  const progress = view === null ? null : chapterProgress(summary, status);
  chapterBlock.hidden = view === null;
  chapterBlock.dataset.progress = String(progress !== null);
  chapterText.textContent = view?.text ?? "";
  chapterCount.textContent = progress?.label ?? "";
  chapterProgressBar.hidden = progress === null;
  if (progress !== null) {
    chapterProgressBar.setAttribute("aria-valuemax", String(progress.total));
    chapterProgressBar.setAttribute("aria-valuenow", String(progress.translated));
    progressDone.style.width = `${progress.translatedPercent}%`;
    progressBusy.style.left = `${progress.translatedPercent}%`;
    progressBusy.style.width = `${progress.translatingPercent}%`;
  }
  chapterRetry.hidden = view?.canRetry !== true;
  chapterForget.hidden = view?.canForget !== true;
}

function textSpan(className, text) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

// The coloured counts ("1 translated, 1 translating, 4 queued") drawn from the same
// numbers as the sentence screen readers get.
function showLegend(entries) {
  pageLegend.hidden = entries === null;
  pageStatusText.dataset.legend = String(entries !== null);
  const nodes = [];
  for (const { key, count } of entries ?? []) {
    if (nodes.length > 0) {
      nodes.push(textSpan("legend-separator", "\u00B7"));
    }
    const item = textSpan("legend-item", "");
    item.dataset.key = key;
    item.append(textSpan("legend-count", String(count)), ` ${key}`);
    nodes.push(item);
  }
  pageLegend.replaceChildren(...nodes);
}

// Ask the active tab's content script what it is doing.
async function refreshPageStatus() {
  const status = await askPage({ type: "ACT_GET_PAGE_STATUS" });
  const { text, tone } = formatPageStatus(status);
  pageStatusText.textContent = text;
  pageStatusText.dataset.tone = tone;
  showLegend(pageCounts(status));
  showChapter(status?.ok === true ? status.chapter : null, status);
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

// The built-in test page is always on, so it is listed first and has no Remove.
function builtInSiteItem() {
  const item = document.createElement("li");
  item.append(
    textSpan("site-name", hostOf(FIXTURE_ORIGIN)),
    textSpan("site-origin-note", "Built-in test page"),
  );
  return item;
}

function renderSiteList() {
  const items = enabledSites.map((site) => {
    const item = document.createElement("li");
    const name = textSpan("site-name", hostOf(site.origin));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "link danger";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${hostOf(site.origin)}`);
    remove.addEventListener("click", () => removeSite(site.origin));
    item.append(name, remove);
    return item;
  });
  siteCount.textContent = String(items.length + 1);
  siteList.replaceChildren(builtInSiteItem(), ...items);
}

const SITE_BADGES = Object.freeze({ fixture: "Always on", enabled: "On", disabled: "Off" });

function showSiteHead(state) {
  siteCard.dataset.kind = state.kind;
  siteHost.textContent = state.host || "This page";
  const badge = SITE_BADGES[state.kind] ?? "";
  siteBadge.textContent = badge;
  siteBadge.hidden = badge === "";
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
  showSiteHead(state);
  siteText.textContent = state.text;
  const canToggle = state.kind === "enabled" || state.kind === "disabled";
  siteToggle.hidden = !canToggle;
  siteToggle.textContent =
    state.kind === "enabled" ? "Disable on this site" : "Enable on this site";
  // Turning a site on is the main action; turning it off should not look like one.
  siteToggle.className = state.kind === "enabled" ? "button button-quiet" : "button";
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

async function saveGlossary() {
  const { entries, error } = parseGlossaryText(glossaryInput.value);
  glossaryError.textContent = error || "";
  if (error) return;
  glossaryInput.value = formatGlossary(entries);
  await persistPreference("glossary", entries);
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
    developerSection.open = true;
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
    developerSection.open = true;
    showConnection("disconnected", "Backend URL needs attention.");
    return;
  }

  backendInput.value = normalizedUrl;
  showBackendError("");
  showConnection("checking", "Checking backend…");
  checkButton.disabled = true;
  const result = await checkHealth(normalizedUrl);
  showConnection(result.state, result.message);
  if (result.state === "connected") {
    await refreshReadiness(normalizedUrl);
  } else {
    lastReadiness = { ocrLanguages: null, ocrProfiles: null };
    applyReadiness();
  }
  checkButton.disabled = false;
}

async function handleConnectionCheck() {
  const normalizedUrl = await saveBackendUrl();
  if (normalizedUrl) {
    await runHealthCheck(normalizedUrl);
  }
}

async function initialize() {
  // The list starts closed; the button above it opens it.
  siteList.hidden = true;
  addOptions(sourceSelect, SOURCE_LANGUAGES);
  addOptions(
    displaySelect,
    DISPLAY_MODES.map(({ value, label }) => ({ value, label })),
  );

  try {
    const settings = await loadSettings();
    themePreference = settings.theme;
    applyTheme();
    globalThis.ACTTheme.onSystemChange(globalThis, applyTheme);
    enabledInput.checked = settings.enabled;
    showOverlaysInput.checked = settings.showOverlays;
    sourceSelect.value = settings.sourceLanguage;
    displaySelect.value = settings.displayMode;
    debugModeInput.checked = settings.debugMode;
    fastModeInput.checked = settings.fastMode;
    smartTypesettingInput.checked = settings.smartTypesetting;
    cleanBubblesInput.checked = settings.cleanBubbles;
    translateAheadSelect.value = String(settings.translateAhead);
    rememberChaptersInput.checked = settings.rememberChapters;
    glossaryInput.value = formatGlossary(settings.glossary);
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

themeToggle.addEventListener("click", () => {
  void toggleTheme();
});

sitesButton.addEventListener("click", () => {
  const open = siteList.hidden;
  siteList.hidden = !open;
  sitesButton.setAttribute("aria-expanded", String(open));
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

cleanBubblesInput.addEventListener("change", () => {
  persistPreference("cleanBubbles", cleanBubblesInput.checked);
});

smartTypesettingInput.addEventListener("change", () => {
  persistPreference("smartTypesetting", smartTypesettingInput.checked);
});

fastModeInput.addEventListener("change", () => {
  persistPreference("fastMode", fastModeInput.checked);
  // The installed languages can differ between the two model sets.
  applyReadiness();
});

glossarySave.addEventListener("click", () => {
  void saveGlossary();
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
