(() => {
  // The popup injects these scripts into an already-open tab when a site is enabled
  // or its image servers are updated, and the page may already be running them
  // (a registered script, or an earlier injection). A second copy would add a second
  // set of observers and listeners and send every image twice, so a page runs one.
  if (globalThis.__actContentScriptActive === true) {
    return;
  }
  globalThis.__actContentScriptActive = true;

  const CANDIDATE_ATTRIBUTE = "data-act-comic-candidate";
  // Phase 3.4: keep a single in-flight request. The local backend already
  // bounds its own OCR/translation inference, so the extension must not open
  // many simultaneous requests.
  const MAX_CONCURRENT_TRANSLATIONS = 1;
  // Queue images shortly before they become visible so translation can start
  // ahead of the user's scroll position without translating the whole page.
  const LAZY_ROOT_MARGIN = "800px 0px";
  // Phase 3.7: while the backend is unreachable the queue pauses and polls its
  // health with exponential backoff. The delay only resets after a translation
  // actually completes, so a backend that answers /health but still cannot
  // translate cannot cause a tight retry loop.
  const RECOVERY_MIN_MS = 2000;
  const RECOVERY_MAX_MS = 30000;
  const EMPTY_COUNTS = Object.freeze({ queued: 0, processing: 0, success: 0, error: 0 });
  // Queue state -> existing development outline attribute used by content.css.
  const IMAGE_STATE_ATTRIBUTES = Object.freeze({
    queued: "queued",
    processing: "translating",
    success: "translated",
    error: "error",
  });

  const detector = globalThis.ACTImageDetector;
  const queueApi = globalThis.ACTTranslationQueue;
  const lazyObserverApi = globalThis.ACTLazyObserver;
  const overlayRendererApi = globalThis.ACTOverlayRenderer;
  const feedApi = globalThis.ACTTranslationFeed;
  const errorInfoApi = globalThis.ACTErrorInfo;
  const statusBadgeApi = globalThis.ACTStatusBadge;
  // Phase 4.4. Optional: without it the page simply does not remember chapters.
  const chapterApi = globalThis.ACTChapterStore;
  if (
    !detector ||
    !queueApi ||
    !lazyObserverApi ||
    !overlayRendererApi ||
    !feedApi ||
    !errorInfoApi ||
    !statusBadgeApi
  ) {
    return;
  }

  const translationApi = globalThis.ACTTranslationApi;
  let enabled = false;
  let showOverlays = true;
  let sourceLanguage = "auto";
  let backendUrl = "http://127.0.0.1:8000";
  let mutationObserver = null;
  let lazyObserver = null;
  let translationQueue = null;
  let overlayRenderer = null;
  let translationFeed = null;
  let statusBadges = null;
  let debugMode = false;
  let fastMode = false;
  // The reader's names and terms, sent with each translation request.
  let glossary = [];
  let smartTypesetting = true;
  let cleanBubbles = true;
  let themePreference = "system";
  let rememberChapters = true;
  let translateAhead = 2;
  let chapter = null;
  // The comic image the reader most recently came near.
  let readerImage = null;
  // Set once a resumed image turns out not to be cached: resuming the rest would
  // translate a whole chapter nobody has scrolled to.
  let resumeStopped = false;
  let recoveryTimer = null;
  let recoveryDelay = RECOVERY_MIN_MS;
  let recoveredWithoutProgress = false;
  let processedImages = new WeakSet();
  const pendingLoadHandlers = new WeakMap();
  const debugCards = new WeakMap();
  const activeRequests = new Map();

  function removeCandidateMark(image) {
    image.removeAttribute(CANDIDATE_ATTRIBUTE);
  }

  function applyImageState(image, state) {
    const attribute = IMAGE_STATE_ATTRIBUTES[state];
    if (attribute) {
      image.setAttribute("data-act-state", attribute);
    } else {
      image.removeAttribute("data-act-state");
    }
  }

  function removeDebugCard(image) {
    debugCards.get(image)?.remove();
    debugCards.delete(image);
  }

  function cancelImage(image) {
    const activeRequest = activeRequests.get(image);
    if (activeRequest) {
      activeRequests.delete(image);
      activeRequest.controller.abort();
    }
    translationQueue?.forget(image);
    removeDebugCard(image);
    applyImageState(image, null);
  }

  function ensureOverlayRenderer() {
    if (!overlayRenderer) {
      overlayRenderer = overlayRendererApi.createOverlayRenderer({
        smart: smartTypesetting,
        clean: cleanBubbles,
        onEvent: (event, detail) => {
          console.info(`[ACT] overlay ${event}`, {
            regionCount: detail.regionCount ?? null,
          });
        },
      });
    }
    return overlayRenderer;
  }

  function showOverlayFor(image, result) {
    if (!showOverlays || !result?.payload) {
      return;
    }
    ensureOverlayRenderer().render(image, result.payload);
  }

  function ensureBadges() {
    if (!statusBadges) {
      statusBadges = statusBadgeApi.createStatusBadges({
        onRetry: requestManualTranslation,
      });
    }
    return statusBadges;
  }

  function describeError(error) {
    return errorInfoApi.describeError(error, { sourceLanguage });
  }

  function showWaitingBadge(image) {
    ensureBadges().show(image, {
      kind: "paused",
      title: "Waiting for backend",
      message: "Translation resumes by itself.",
    });
  }

  // An explicit request (Alt+Click or the badge's Retry button). It also lifts a
  // pause: the user asked for this image now, and if the backend is still down
  // the attempt simply pauses the queue again.
  function requestManualTranslation(image) {
    if (!enabled || !translationQueue) {
      return;
    }
    translationQueue.enqueue(image, { manual: true });
    translationQueue.resume();
  }

  function clearRecoveryTimer() {
    if (recoveryTimer !== null) {
      clearTimeout(recoveryTimer);
      recoveryTimer = null;
    }
  }

  async function pingBackend() {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "ACT_CHECK_BACKEND",
        backendUrl,
      });
      return response?.ok === true;
    } catch {
      return false;
    }
  }

  function scheduleRecovery() {
    clearRecoveryTimer();
    recoveryTimer = setTimeout(checkRecovery, recoveryDelay);
  }

  async function checkRecovery() {
    recoveryTimer = null;
    if (!enabled || !translationQueue?.isPaused()) {
      return;
    }
    const online = await pingBackend();
    if (!enabled || !translationQueue?.isPaused()) {
      return;
    }
    if (online) {
      translationQueue.resume();
    } else {
      recoveryDelay = Math.min(recoveryDelay * 2, RECOVERY_MAX_MS);
      scheduleRecovery();
    }
  }

  function handleQueuePaused(reason) {
    for (const image of translationQueue?.pendingImages() ?? []) {
      showWaitingBadge(image);
    }
    if (reason !== "offline") {
      return;
    }
    if (recoveredWithoutProgress) {
      // We resumed but the very next attempt failed offline again.
      recoveryDelay = Math.min(recoveryDelay * 2, RECOVERY_MAX_MS);
    }
    scheduleRecovery();
  }

  function handleQueueResumed() {
    clearRecoveryTimer();
    recoveredWithoutProgress = true;
    for (const image of translationQueue?.pendingImages() ?? []) {
      statusBadges?.hide(image);
    }
  }

  // The feed's light/dark button saves the same preference the popup uses.
  function saveTheme(preference) {
    themePreference = preference;
    Promise.resolve(chrome.storage.local.set({ theme: preference })).catch(() => {});
  }

  function ensureFeed() {
    if (!translationFeed) {
      translationFeed = feedApi.createTranslationFeed({
        theme: themePreference,
        onThemeChange: saveTheme,
        onEvent: (event, detail) => {
          console.info(`[ACT] feed ${event}`, {
            regionCount: detail.regionCount ?? null,
            kind: detail.kind ?? null,
          });
        },
      });
    }
    return translationFeed;
  }

  // The feed is a view over the same stored result the overlay uses; it never
  // triggers its own request.
  function publishToFeed(image, result) {
    if (!result?.payload) {
      return;
    }
    ensureFeed().update(image, result.payload);
  }

  // Re-render the stored result of an image that already succeeded (for
  // example after the translator was disabled and enabled again).
  function restoreTranslatedImage(image) {
    if (!translationQueue) {
      return;
    }
    const stored = translationQueue.resultOf(image);
    if (stored?.status === "success") {
      showOverlayFor(image, stored.result);
      publishToFeed(image, stored.result);
    }
  }

  // Drop every stored translation because its identity changed (source
  // language or backend URL). Overlays, feed entries, and cached per-image
  // results are removed together so the two views cannot diverge.
  function invalidateTranslations(reason) {
    for (const image of [...document.images]) {
      releaseImage(image);
    }
    translationFeed?.clear();
    readerImage = null;
    resumeStopped = false;
    console.info("[ACT] translation results invalidated", { reason });
    discoverExistingImages();
  }

  // Release everything attached to an image that changed source or left the
  // page: queued work, overlay layer, feed entry, resize observation, mark.
  function releaseImage(image) {
    cancelImage(image);
    statusBadges?.hide(image);
    overlayRenderer?.remove(image);
    translationFeed?.remove(image);
    lazyObserver?.unobserve(image);
    processedImages.delete(image);
    removeCandidateMark(image);
    if (readerImage === image) {
      readerImage = null;
    }
  }

  // --- Phase 4.4: chapter state and reading ahead ----------------------------------

  // What a stored outcome was produced with. Another language or model set is a
  // different translation, so it does not count as done.
  function textSignature(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) | 0;
    }
    return (hash >>> 0).toString(36);
  }

  function currentVariant() {
    const base = `${sourceLanguage}|${fastMode ? "fast" : "accurate"}`;
    // Only with a list, so that records made without one still match.
    return glossary.length ? `${base}|${textSignature(JSON.stringify(glossary))}` : base;
  }

  function candidateImages() {
    return [...document.querySelectorAll(`img[${CANDIDATE_ATTRIBUTE}="true"]`)];
  }

  function imageId(image) {
    return chapterApi?.imageIdFor(
      image.currentSrc || image.src,
      globalThis.location?.href,
    );
  }

  // The tracker for the chapter on screen. Readers that change the address without
  // reloading the page get a new one.
  function currentChapter() {
    if (!rememberChapters || !chapterApi) {
      return null;
    }
    const id = chapterApi.chapterIdFor(globalThis.location?.href);
    if (!id) {
      return null;
    }
    if (chapter?.id !== id) {
      chapter?.stop();
      resumeStopped = false;
      const tracker = chapterApi.createChapterTracker({
        storage: chrome.storage.local,
        id,
        getTitle: () => document.title,
      });
      chapter = tracker;
      void tracker.load().then(() => {
        if (enabled && chapter === tracker) {
          candidateImages().forEach(resumeImage);
        }
      });
    }
    return chapter;
  }

  // An image translated on an earlier visit is asked for again straight away: the
  // backend normally answers from its cache, so it need not wait for a scroll.
  function resumeImage(image) {
    const id = imageId(image);
    if (
      resumeStopped ||
      !id ||
      !chapter?.isLoaded() ||
      translationQueue?.stateOf(image) !== "idle" ||
      !chapter.doneEarlier(id, currentVariant())
    ) {
      return;
    }
    translationQueue.enqueue(image, { priority: "resume" });
  }

  // Record the candidates in page order.
  function recordChapterImages() {
    const tracker = currentChapter();
    if (!tracker) {
      return;
    }
    candidateImages().forEach((image, position) => {
      const id = imageId(image);
      if (id) {
        tracker.see(id, position);
      }
    });
  }

  function recordOutcome(image, status, variant) {
    const id = imageId(image);
    if (id) {
      currentChapter()?.mark(id, status, variant || currentVariant());
    }
  }

  // Queue the images that follow the one the reader is at, behind everything the
  // reader can see.
  function scheduleReadingAhead() {
    if (!enabled || !translationQueue) {
      return;
    }
    const images = translateAhead > 0 && readerImage ? candidateImages() : [];
    const index = images.indexOf(readerImage);
    const upcoming = index === -1 ? [] : images.slice(index + 1, index + 1 + translateAhead);
    // Pages queued for where the reader was before are no longer worth the wait.
    translationQueue.cancelPriority("ahead", upcoming);
    for (const image of upcoming) {
      if (translationQueue.stateOf(image) === "idle") {
        translationQueue.enqueue(image, { priority: "ahead" });
      }
    }
  }

  function noteCandidate(image) {
    recordChapterImages();
    resumeImage(image);
    // A newly loaded image may be one of the pages right after the reader.
    if (readerImage) {
      scheduleReadingAhead();
    }
  }

  function chapterStatus() {
    return chapter ? chapter.summary(currentVariant()) : null;
  }

  function retryFailedImages() {
    let retried = 0;
    for (const image of candidateImages()) {
      const id = imageId(image);
      const failed =
        translationQueue?.stateOf(image) === "error" ||
        (id && chapter?.statusOf(id, currentVariant()) === "failed" &&
          translationQueue?.stateOf(image) === "idle");
      if (failed) {
        requestManualTranslation(image);
        retried += 1;
      }
    }
    return retried;
  }

  function createDebugCard(image) {
    let card = debugCards.get(image);
    if (card?.isConnected) {
      return card;
    }

    card = document.createElement("section");
    card.className = "act-dev-result";
    card.dataset.actDebugUi = "true";
    card.setAttribute("aria-label", "ACT translation development result");
    const header = document.createElement("div");
    header.className = "act-dev-result-header";
    const title = document.createElement("strong");
    title.className = "act-dev-result-title";
    title.textContent = "ACT Translation Debug";
    const closeButton = document.createElement("button");
    closeButton.className = "act-dev-result-close";
    closeButton.type = "button";
    closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "Remove translation debug result");
    closeButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      removeDebugCard(image);
    });
    header.append(title, closeButton);
    card.append(header);

    image.insertAdjacentElement("afterend", card);
    debugCards.set(image, card);
    return card;
  }

  function updateDebugCard(image, state, lines, mode = "manual") {
    // The development card is opt-in (Developer options in the popup). It changes
    // the page layout, so normal users never see it.
    if (!debugMode) {
      return;
    }
    const card = createDebugCard(image);
    card.dataset.state = state;
    card.dataset.mode = mode;
    const header = card.firstElementChild;
    card.replaceChildren(header, ...lines);
  }

  function createCardLine(className, text) {
    const line = document.createElement("p");
    line.className = className;
    line.textContent = text;
    return line;
  }

  function shorten(text, limit = 120) {
    return text.length > limit ? `${text.slice(0, limit)}…` : text;
  }

  function buildRegionList(regions) {
    const list = document.createElement("ol");
    list.className = "act-dev-result-list";
    for (const region of regions.slice(0, 3)) {
      const item = document.createElement("li");
      item.textContent =
        `${shorten(region.original_text)}\n→ ${shorten(region.translated_text)}\n` +
        `Status: ${region.translation_status} · ` +
        `Language: ${region.source_language || "unknown"}`;
      list.append(item);
    }
    if (regions.length > 3) {
      const remaining = document.createElement("li");
      remaining.textContent = `${regions.length - 3} more regions omitted.`;
      list.append(remaining);
    }
    return list;
  }

  // The Phase 3.3 development card is kept for debugging, but the overlay now
  // shows the translation on the image, so the card is always collapsed.
  function showTranslationResult(image, result, { mode = "auto" } = {}) {
    const { payload, requestId } = result;
    const regions = payload.regions;
    const source =
      typeof payload.source_language === "string"
        ? payload.source_language
        : sourceLanguage;
    const cacheLabel = payload.cache?.hit ? " · cache hit" : "";
    const lines = [
      createCardLine(
        "act-dev-result-status",
        `${regions.length} region${regions.length === 1 ? "" : "s"} returned.`,
      ),
      createCardLine(
        "act-dev-result-meta",
        `${payload.image.width} × ${payload.image.height} · ${source} ` +
          `→ en${cacheLabel}`,
      ),
      createCardLine(
        "act-dev-result-request",
        `Request ID: ${requestId || "unavailable"}`,
      ),
    ];

    if (regions.length === 0) {
      lines.push(
        createCardLine(
          "act-dev-result-meta",
          "No text regions were detected in this image.",
        ),
      );
    } else {
      const details = document.createElement("details");
      details.className = "act-dev-result-details";
      // Automatic translations stay collapsed (the overlay and feed are the
      // reading UI); an explicit Alt+Click opens the development detail.
      details.open = mode === "manual";
      const summary = document.createElement("summary");
      summary.textContent = `Show ${regions.length} region${
        regions.length === 1 ? "" : "s"
      }`;
      details.append(summary, buildRegionList(regions));
      lines.push(details);
    }

    updateDebugCard(image, "translated", lines, mode);
  }

  function showTranslationError(image, error) {
    const kindLabels = {
      "image-fetch": "Image could not be fetched",
      image: "Image could not be uploaded",
      configuration: "Translation settings need attention",
      "backend-network": "Backend offline or browser blocked the request",
      timeout: "Translation request timed out",
      "backend-api": "Backend API error",
      "incompatible-api": "Incompatible backend API version",
      malformed: "Malformed backend response",
    };
    const lines = [
      createCardLine(
        "act-dev-result-status",
        kindLabels[error.kind] || "Translation failed",
      ),
      createCardLine("act-dev-result-meta", error.message),
    ];
    if (error.requestId) {
      lines.push(
        createCardLine(
          "act-dev-result-request",
          `Request ID: ${error.requestId}`,
        ),
      );
    }
    updateDebugCard(image, "error", lines);
    const status = debugCards.get(image)?.querySelector(
      ".act-dev-result-status",
    );
    status?.setAttribute("data-state", "error");
  }

  // An image on another origin (a CDN) cannot be read by the page's own fetch, so
  // the worker reads it. The worker only does that for an image server the user
  // enabled this site with, and sends no cookies.
  function isCrossOrigin(imageSource) {
    const pageOrigin = globalThis.location?.origin;
    if (!pageOrigin) {
      return false;
    }
    try {
      const url = new URL(imageSource, pageOrigin);
      return (url.protocol === "http:" || url.protocol === "https:") && url.origin !== pageOrigin;
    } catch {
      return false;
    }
  }

  async function fetchImageViaWorker(imageSource, signal) {
    let reply;
    try {
      reply = await chrome.runtime.sendMessage({
        type: "ACT_FETCH_IMAGE",
        url: new URL(imageSource, globalThis.location.origin).href,
      });
    } catch {
      reply = null;
    }
    if (signal.aborted) {
      throw new translationApi.TranslationError(
        "cancelled",
        "Image fetch was cancelled.",
      );
    }
    if (reply?.ok === true && typeof reply.imageBase64 === "string") {
      let binary;
      try {
        binary = atob(reply.imageBase64);
      } catch {
        binary = "";
      }
      if (binary.length > 0) {
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index);
        }
        return new Blob([bytes], {
          type: typeof reply.imageType === "string" ? reply.imageType : "image/png",
        });
      }
    }
    if (reply?.reason === "permission" || reply?.reason === "forbidden") {
      throw new translationApi.TranslationError(
        "image-origin",
        "This image's server has not been allowed for this site.",
      );
    }
    throw new translationApi.TranslationError(
      "image-fetch",
      reply?.reason === "size"
        ? "The image is larger than the 20 MiB limit."
        : "The image could not be read.",
    );
  }

  async function fetchImageBlob(image, signal) {
    const imageSource = image.currentSrc || image.src;
    if (!imageSource) {
      throw new translationApi.TranslationError(
        "image-fetch",
        "The selected image has no source URL.",
      );
    }
    if (isCrossOrigin(imageSource)) {
      return fetchImageViaWorker(imageSource, signal);
    }

    let blob;
    try {
      const response = await fetch(imageSource, {
        method: "GET",
        credentials: "same-origin",
        signal,
      });
      if (!response.ok) {
        throw new translationApi.TranslationError(
          "image-fetch",
          `Image fetch returned HTTP ${response.status}.`,
        );
      }
      blob = await response.blob();
    } catch (error) {
      if (error?.kind === "image-fetch") {
        throw error;
      }
      if (signal.aborted) {
        throw new translationApi.TranslationError(
          "cancelled",
          "Image fetch was cancelled.",
        );
      }
      throw new translationApi.TranslationError(
        "image-fetch",
        "Could not fetch the selected image bytes. Same-origin images work " +
          "on the local test page; other sites may block this request.",
      );
    }

    if (blob.size === 0) {
      throw new translationApi.TranslationError(
        "image-fetch",
        "The selected image returned no data.",
      );
    }
    return blob;
  }

  // Shared Phase 3.3 translation path. Both the Alt+Click development trigger
  // and the Phase 3.4 lazy queue worker call this single implementation.
  async function translateCandidate(image, { manual = false } = {}) {
    if (!enabled || !translationApi) {
      return queueApi.SKIP;
    }

    const request = {
      controller: new AbortController(),
    };
    activeRequests.set(image, request);
    updateDebugCard(
      image,
      "processing",
      [
        createCardLine(
          "act-dev-result-status",
          "Fetching image and translating…",
        ),
      ],
      manual ? "manual" : "auto",
    );

    const variant = currentVariant();
    try {
      const imageBlob = await fetchImageBlob(image, request.controller.signal);
      if (!enabled || activeRequests.get(image) !== request) {
        return queueApi.SKIP;
      }
      const result = await translationApi.translateImage({
        imageBlob,
        sourceLanguage,
        targetLanguage: "en",
        // Sent explicitly so the popup's switch, not the server's default, decides.
        ocrProfile: fastMode ? "fast" : "accurate",
        glossary: glossary.length ? glossary : undefined,
        backendUrl,
        signal: request.controller.signal,
      });
      if (!enabled || activeRequests.get(image) !== request) {
        return queueApi.SKIP;
      }

      activeRequests.delete(image);
      showTranslationResult(image, result, {
        mode: manual ? "manual" : "auto",
      });
      console.info("[ACT] translation completed", {
        requestId: result.requestId,
        regionCount: result.payload.regions.length,
      });
      return { ...result, variant };
    } catch (error) {
      if (activeRequests.get(image) === request) {
        activeRequests.delete(image);
      }
      if (error?.kind === "cancelled") {
        removeDebugCard(image);
        return queueApi.SKIP;
      }
      throw error;
    }
  }

  // Phase 3.4 queue/observer logging. Never logs image bytes, OCR text, or
  // translated dialogue; request IDs are logged where already available.
  function handleQueueEvent(event, detail) {
    if (event === "paused") {
      handleQueuePaused(detail.reason);
      console.info("[ACT] translation queue paused", { reason: detail.reason });
      return;
    }
    if (event === "resumed") {
      handleQueueResumed();
      console.info("[ACT] translation queue resumed");
      return;
    }

    const image = detail.image;
    if (!image) {
      return;
    }
    applyImageState(image, detail.state);

    if (event === "queued" && translationQueue?.isPaused()) {
      showWaitingBadge(image);
    } else if (event === "processing") {
      ensureBadges().show(image, { kind: "processing", title: "Translating…" });
    } else if (event === "requeued") {
      showWaitingBadge(image);
      console.info("[ACT] lazy translation requeued", { kind: detail.error?.kind });
      return;
    } else if (event === "skipped" && detail.state === "idle") {
      // Only an image that left the queue loses its badge; asking again for one that is
      // waiting or being translated changes nothing.
      statusBadges?.hide(image);
    }

    if (event === "failed") {
      const info = describeError(detail.error);
      ensureBadges().show(image, {
        kind: "failed",
        title: info.title,
        message: info.message,
        retryable: info.retryable,
      });
      showTranslationError(image, detail.error);
      // The feed keeps a compact placeholder so reading order stays intact; it
      // never shows backend error text.
      ensureFeed().updateFailed(image, detail.error);
      recordOutcome(image, "failed");
      console.warn("[ACT] lazy translation failed", {
        category: info.category,
        kind: detail.error?.kind || "unknown",
        requestId: detail.error?.requestId || null,
      });
      return;
    }

    if (event === "reused") {
      // Re-intersecting an already translated image must not churn the UI; an
      // explicit Alt+Click re-shows the stored result instead.
      if (detail.manual === true) {
        const stored = translationQueue?.resultOf(image);
        if (stored?.result) {
          showTranslationResult(image, stored.result, { mode: "manual" });
        }
      }
      console.info("[ACT] lazy translation reused", { state: detail.state });
      return;
    }

    if (event === "completed") {
      recoveredWithoutProgress = false;
      recoveryDelay = RECOVERY_MIN_MS;
      statusBadges?.hide(image);
      if (detail.result?.payload?.regions?.length === 0) {
        ensureBadges().show(image, { kind: "empty", title: "No text found" });
      }
      showOverlayFor(image, detail.result);
      publishToFeed(image, detail.result);
      recordOutcome(
        image,
        detail.result?.payload?.regions?.length === 0 ? "no-text" : "done",
        detail.result?.variant,
      );
      if (detail.priority === "resume" && detail.result?.payload?.cache?.hit === false) {
        resumeStopped = true;
        translationQueue?.cancelPriority("resume");
      }
    }

    console.info(`[ACT] lazy translation ${event}`, {
      state: detail.state,
      manual: detail.manual === true,
      reason: detail.reason || null,
    });
  }

  function isEligibleForTranslation(image) {
    return Boolean(
      enabled &&
        image?.isConnected &&
        processedImages.has(image) &&
        image.getAttribute(CANDIDATE_ATTRIBUTE) === "true" &&
        image.naturalWidth > 0 &&
        image.naturalHeight > 0 &&
        // An image hidden after discovery (a collapsed tab, a closed reader pane)
        // must not spend a backend request. It is queued again when it shows up
        // near the viewport, because the lazy observer fires when it becomes
        // visible.
        imageIsVisible(image),
    );
  }

  function handleNearViewport(image) {
    if (!enabled || !translationQueue) {
      return;
    }
    translationQueue.enqueue(image);
    readerImage = image;
    const position = candidateImages().indexOf(image);
    if (position !== -1) {
      currentChapter()?.reached(position);
    }
    scheduleReadingAhead();
  }

  function registerCandidateForTranslation(image) {
    if (!lazyObserver?.observe(image)) {
      return;
    }
    console.info("[ACT] lazy translation observed", {
      rootMargin: LAZY_ROOT_MARGIN,
    });
  }

  function handleDocumentClick(event) {
    if (!enabled || !translationApi || !event.altKey || event.button !== 0) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const image = target.closest(`img[${CANDIDATE_ATTRIBUTE}="true"]`);
    if (!image) {
      return;
    }

    event.preventDefault();
    // Alt+Click reuses the Phase 3.4 queue so an already translated image is
    // re-shown, an in-flight image is not duplicated, and an errored image can
    // be retried explicitly.
    requestManualTranslation(image);
  }

  function imageIsVisible(image) {
    const style = getComputedStyle(image);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.contentVisibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return false;
    }

    const rect = image.getBoundingClientRect();
    return (
      image.getClientRects().length > 0 &&
      rect.width > 1 &&
      rect.height > 1
    );
  }

  function evaluateImage(image) {
    if (!enabled || !image.isConnected || processedImages.has(image)) {
      return;
    }

    if (!image.complete) {
      waitForImage(image);
      return;
    }

    const rect = image.getBoundingClientRect();
    const result = detector.classifyImage({
      naturalWidth: image.naturalWidth,
      naturalHeight: image.naturalHeight,
      renderedWidth: rect.width,
      renderedHeight: rect.height,
      visible: imageIsVisible(image),
    });
    processedImages.add(image);

    if (!result.candidate) {
      lazyObserver?.unobserve(image);
      removeCandidateMark(image);
      return;
    }

    image.setAttribute(CANDIDATE_ATTRIBUTE, "true");
    registerCandidateForTranslation(image);
    // A previously translated image keeps its stored result across a
    // disable/enable cycle; re-render its overlay instead of retranslating.
    restoreTranslatedImage(image);
    noteCandidate(image);
    console.info("[ACT] candidate image", {
      width: image.naturalWidth,
      height: image.naturalHeight,
      orientation: result.orientation,
      aspectRatio: result.aspectRatio,
      reason: result.reason,
    });
  }

  function waitForImage(image) {
    if (pendingLoadHandlers.has(image)) {
      return;
    }

    const cleanup = () => {
      image.removeEventListener("load", handleLoad);
      image.removeEventListener("error", handleError);
      pendingLoadHandlers.delete(image);
    };
    const handleLoad = () => {
      cleanup();
      processedImages.delete(image);
      evaluateImage(image);
    };
    const handleError = () => {
      cleanup();
      processedImages.add(image);
      cancelImage(image);
      lazyObserver?.unobserve(image);
      removeCandidateMark(image);
    };

    pendingLoadHandlers.set(image, { handleLoad, handleError });
    image.addEventListener("load", handleLoad, { once: true });
    image.addEventListener("error", handleError, { once: true });
  }

  function collectImages(node, images) {
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }
    if (node.tagName === "IMG") {
      images.add(node);
    }
    node.querySelectorAll("img").forEach((image) => images.add(image));
  }

  function handleMutations(records) {
    if (!enabled) {
      return;
    }

    const imagesToCheck = new Set();
    const imagesToRefresh = new Set();
    const imagesToRelease = new Set();
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.addedNodes) {
          collectImages(node, imagesToCheck);
        }
        for (const node of record.removedNodes) {
          collectImages(node, imagesToRelease);
        }
      } else if (
        record.type === "attributes" &&
        record.target.tagName === "IMG"
      ) {
        imagesToCheck.add(record.target);
        imagesToRefresh.add(record.target);
      }
    }

    // A removed comic image must not leave its overlay layer, resize
    // observation, or queued work behind.
    for (const image of imagesToRelease) {
      if (image.isConnected) {
        continue;
      }
      releaseImage(image);
    }

    for (const image of imagesToCheck) {
      if (imagesToRefresh.has(image)) {
        // Lazy-loaded images swap a placeholder for the real asset. Drop the
        // stale queue/observer/overlay state so the new source is discovered
        // and observed again when it comes near the viewport.
        releaseImage(image);
      }
      evaluateImage(image);
    }
  }

  function discoverExistingImages() {
    for (const image of document.images) {
      evaluateImage(image);
    }
  }

  function startDiscovery() {
    if (mutationObserver) {
      return;
    }

    enabled = true;
    translationQueue ??= queueApi.createTranslationQueue({
      maxConcurrent: MAX_CONCURRENT_TRANSLATIONS,
      runTask: translateCandidate,
      isEligible: isEligibleForTranslation,
      // An unreachable backend pauses the queue instead of failing every image.
      shouldRequeue: (error) => describeError(error).offline && "offline",
      onEvent: handleQueueEvent,
    });
    lazyObserver = lazyObserverApi.createLazyObserver({
      onEnter: handleNearViewport,
      rootMargin: LAZY_ROOT_MARGIN,
    });
    mutationObserver = new MutationObserver(handleMutations);
    mutationObserver.observe(document.documentElement || document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset"],
    });
    discoverExistingImages();
  }

  function stopDiscovery() {
    enabled = false;
    mutationObserver?.disconnect();
    mutationObserver = null;
    lazyObserver?.disconnect();
    lazyObserver = null;
    for (const image of activeRequests.keys()) {
      cancelImage(image);
    }
    // Completed results are kept so re-enabling does not retranslate images
    // that already succeeded; overlays are removed immediately and restored
    // from those results when the translator is enabled again.
    translationQueue?.reset({ keepResults: true });
    chapter?.stop();
    chapter = null;
    readerImage = null;
    resumeStopped = false;
    clearRecoveryTimer();
    recoveryDelay = RECOVERY_MIN_MS;
    recoveredWithoutProgress = false;
    statusBadges?.removeAll();
    overlayRenderer?.removeAll();
    // Nothing of the reading UI stays on the page while the translator is off.
    translationFeed?.destroy();
    translationFeed = null;
    processedImages = new WeakSet();
    document
      .querySelectorAll(`[${CANDIDATE_ATTRIBUTE}="true"]`)
      .forEach(removeCandidateMark);
    document
      .querySelectorAll("img[data-act-state]")
      .forEach((image) => image.removeAttribute("data-act-state"));
    document
      .querySelectorAll('[data-act-debug-ui="true"]')
      .forEach((card) => card.remove());
  }

  function setEnabled(value) {
    if (value === false) {
      stopDiscovery();
    } else {
      startDiscovery();
    }
  }

  function setShowOverlays(value) {
    showOverlays = value !== false;
    if (!showOverlays) {
      overlayRenderer?.removeAll();
      return;
    }
    // Re-render stored results instead of translating again.
    for (const image of document.images) {
      restoreTranslatedImage(image);
    }
  }

  function setDebugMode(value) {
    debugMode = value === true;
    const root = document.documentElement;
    if (debugMode) {
      root?.setAttribute("data-act-debug", "true");
      return;
    }
    root?.removeAttribute("data-act-debug");
    document
      .querySelectorAll('[data-act-debug-ui="true"]')
      .forEach((card) => card.remove());
  }

  // The popup asks for a snapshot of this page's queue and chapter, and can retry what
  // failed or drop the chapter's record.
  chrome.runtime.onMessage?.addListener?.((message, sender, sendResponse) => {
    if (sender?.id !== chrome.runtime.id) {
      return false;
    }
    if (message?.type === "ACT_GET_PAGE_STATUS") {
      const status = {
        ok: true,
        enabled,
        paused: translationQueue?.isPaused() === true,
        counts: translationQueue?.counts() ?? { ...EMPTY_COUNTS },
      };
      const summary = chapterStatus();
      if (summary) {
        status.chapter = summary;
      }
      sendResponse(status);
    } else if (message?.type === "ACT_RETRY_FAILED") {
      sendResponse({ ok: true, retried: retryFailedImages() });
    } else if (message?.type === "ACT_FORGET_CHAPTER") {
      translationQueue?.cancelPriority("resume");
      void (chapter ? chapter.forget() : Promise.resolve()).then(() =>
        sendResponse({ ok: true }),
      );
      return true;
    }
    return false;
  });

  function aheadCount(value) {
    return Number.isInteger(value) && value >= 0 && value <= 5 ? value : 2;
  }

  function glossaryList(value) {
    return Array.isArray(value) ? value : [];
  }

  let settingsRevision = 0;
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }
    // "Clear all chapter data" removed this chapter's record: do not write it back.
    if (chapter && changes[chapter.key] && changes[chapter.key].newValue === undefined) {
      chapter.stop();
      translationQueue?.cancelPriority("resume");
    }
    // Appearance only: handled apart so it never counts as a change to translation settings.
    if (Object.hasOwn(changes, "theme")) {
      themePreference = changes.theme.newValue || "system";
      translationFeed?.setTheme(themePreference);
    }
    if (
      ![
        "enabled",
        "sourceLanguage",
        "backendUrl",
        "showOverlays",
        "debugMode",
        "fastMode",
        "smartTypesetting",
        "cleanBubbles",
        "rememberChapters",
        "translateAhead",
        "glossary",
      ].some((key) => Object.hasOwn(changes, key))
    ) {
      return;
    }
    settingsRevision += 1;
    if (Object.hasOwn(changes, "enabled")) {
      setEnabled(changes.enabled.newValue);
    }
    if (Object.hasOwn(changes, "showOverlays")) {
      setShowOverlays(changes.showOverlays.newValue);
    }
    if (Object.hasOwn(changes, "debugMode")) {
      setDebugMode(changes.debugMode.newValue);
    }
    if (Object.hasOwn(changes, "cleanBubbles")) {
      cleanBubbles = changes.cleanBubbles.newValue !== false;
      overlayRenderer?.setCleanBubbles(cleanBubbles);
    }
    if (Object.hasOwn(changes, "smartTypesetting")) {
      // Redraws the overlays already on screen from their stored results.
      smartTypesetting = changes.smartTypesetting.newValue !== false;
      overlayRenderer?.setSmartTypesetting(smartTypesetting);
    }
    if (Object.hasOwn(changes, "fastMode")) {
      // Applies to images translated from now on; finished translations are
      // still valid translations, so nothing is invalidated.
      fastMode = changes.fastMode.newValue === true;
    }
    if (Object.hasOwn(changes, "glossary")) {
      // Like fast mode: applies to images translated from now on.
      glossary = glossaryList(changes.glossary.newValue);
    }
    if (Object.hasOwn(changes, "translateAhead")) {
      translateAhead = aheadCount(changes.translateAhead.newValue);
      scheduleReadingAhead();
    }
    if (Object.hasOwn(changes, "rememberChapters")) {
      rememberChapters = changes.rememberChapters.newValue !== false;
      if (rememberChapters) {
        if (enabled) {
          recordChapterImages();
        }
      } else {
        // The stored records stay until the popup's "Clear all chapter data".
        chapter?.stop();
        chapter = null;
        translationQueue?.cancelPriority("resume");
      }
    }
    if (Object.hasOwn(changes, "sourceLanguage")) {
      const value = changes.sourceLanguage.newValue;
      const next = ["auto", "ja", "ko", "zh-Hans", "zh-Hant"].includes(value)
        ? value
        : "auto";
      if (next !== sourceLanguage) {
        sourceLanguage = next;
        // Stored results belong to the previous language identity.
        invalidateTranslations("source-language");
      }
    }
    if (Object.hasOwn(changes, "backendUrl")) {
      const next = changes.backendUrl.newValue;
      if (next !== backendUrl) {
        backendUrl = next;
        invalidateTranslations("backend-url");
      }
    }
  });

  const initialRevision = settingsRevision;
  chrome.storage.local
    .get({
      enabled: true,
      showOverlays: true,
      sourceLanguage: "auto",
      backendUrl: "http://127.0.0.1:8000",
      debugMode: false,
      fastMode: false,
      smartTypesetting: true,
      cleanBubbles: true,
      rememberChapters: true,
      translateAhead: 2,
      glossary: [],
      theme: "system",
    })
    .then((settings) => {
      if (initialRevision === settingsRevision) {
        themePreference = settings.theme || "system";
        translationFeed?.setTheme(themePreference);
        smartTypesetting = settings.smartTypesetting !== false;
        cleanBubbles = settings.cleanBubbles !== false;
        rememberChapters = settings.rememberChapters !== false;
        translateAhead = aheadCount(settings.translateAhead);
        sourceLanguage = settings.sourceLanguage || "auto";
        backendUrl = settings.backendUrl || "http://127.0.0.1:8000";
        fastMode = settings.fastMode === true;
        glossary = glossaryList(settings.glossary);
        setDebugMode(settings.debugMode);
        setShowOverlays(settings.showOverlays);
        setEnabled(settings.enabled);
      }
    })
    .catch(() => {
      if (initialRevision === settingsRevision) {
        sourceLanguage = "auto";
        backendUrl = "http://127.0.0.1:8000";
        setShowOverlays(true);
        setEnabled(true);
      }
    });

  document.addEventListener("click", handleDocumentClick, true);
})();
