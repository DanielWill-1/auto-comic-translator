/*
 * Phase 3.4 — bounded lazy translation queue.
 *
 * Small, dependency-free queue (FIFO within a priority) with per-image state tracking. It owns no
 * DOM knowledge and no backend knowledge: the caller supplies `runTask(image)`
 * (the existing Phase 3.3 translation path) and `isEligible(image)`.
 *
 * Lifecycle per image:
 *   idle -> queued -> processing -> success | error
 *
 * A successfully translated image is terminal for the page session. An errored
 * image is terminal for automatic queueing (no retry storm) but can be retried
 * by an explicit manual trigger (Alt+Click or a Retry button).
 *
 * Phase 3.7: when `shouldRequeue(error)` is truthy (the backend is unreachable)
 * the image is NOT marked failed. It goes back to the front of the queue and the
 * queue pauses, so one outage does not turn every following image into a failure.
 * The caller resumes the queue once the backend answers again.
 *
 * Phase 4.4: waiting images have a priority. `visible` (the default: the reader is at or
 * near the image, or asked for it) runs before `resume` (translated on an earlier visit,
 * so normally a backend cache hit), which runs before `ahead` (pages the reader has not
 * reached). Work already running is never interrupted. Asking again at a higher priority
 * moves a waiting image forward; asking at a lower one changes nothing.
 */
(() => {
  const STATE = Object.freeze({
    IDLE: "idle",
    QUEUED: "queued",
    PROCESSING: "processing",
    SUCCESS: "success",
    ERROR: "error",
  });

  const DEFAULT_MAX_CONCURRENT = 1;
  // Lower runs first.
  const PRIORITY = Object.freeze({ visible: 0, resume: 1, ahead: 2 });

  // Returned by a task that decided not to translate (image detached, source
  // changed, translator disabled). The queue returns the image to `idle`
  // instead of recording an error.
  const SKIP = Symbol("ACT_QUEUE_SKIP");

  function createTranslationQueue({
    maxConcurrent = DEFAULT_MAX_CONCURRENT,
    runTask,
    isEligible = () => true,
    shouldRequeue = () => false,
    onEvent = () => {},
  } = {}) {
    if (typeof runTask !== "function") {
      throw new TypeError("A runTask function is required.");
    }
    const limit =
      Number.isFinite(maxConcurrent) && maxConcurrent >= 1
        ? Math.floor(maxConcurrent)
        : DEFAULT_MAX_CONCURRENT;

    let states = new WeakMap();
    let results = new WeakMap();
    let epochs = new WeakMap();
    let manualFlags = new WeakMap();
    let priorities = new WeakMap();
    let pending = [];
    let inFlight = new Set();
    let active = 0;
    let generation = 0;
    let paused = false;
    let pauseReason = null;
    let tally = { queued: 0, processing: 0, success: 0, error: 0 };

    function stateOf(image) {
      return states.get(image) || STATE.IDLE;
    }

    function resultOf(image) {
      return results.get(image) || null;
    }

    function setState(image, state) {
      const previous = states.get(image);
      if (previous && previous in tally) {
        tally[previous] -= 1;
      }
      if (state === STATE.IDLE) {
        states.delete(image);
      } else {
        states.set(image, state);
        tally[state] += 1;
      }
    }

    function bumpEpoch(image) {
      const epoch = (epochs.get(image) || 0) + 1;
      epochs.set(image, epoch);
      return epoch;
    }

    function isManual(image) {
      return manualFlags.get(image) === true;
    }

    function priorityOf(image) {
      return priorities.get(image) || "visible";
    }

    function notify(event, image, detail) {
      onEvent(event, {
        image,
        manual: isManual(image),
        priority: priorityOf(image),
        ...detail,
      });
    }

    // Behind everything waiting at the same or a higher priority.
    function place(image) {
      const rank = PRIORITY[priorityOf(image)];
      const index = pending.findIndex((entry) => PRIORITY[priorityOf(entry)] > rank);
      if (index === -1) {
        pending.push(image);
      } else {
        pending.splice(index, 0, image);
      }
    }

    function enqueue(image, { manual = false, priority = "visible" } = {}) {
      if (!image) {
        return false;
      }

      const state = stateOf(image);
      if (state === STATE.SUCCESS) {
        notify("reused", image, { manual, state, reason: "already-translated" });
        return false;
      }
      if (state === STATE.QUEUED || state === STATE.PROCESSING) {
        if (state === STATE.QUEUED && PRIORITY[priority] < PRIORITY[priorityOf(image)]) {
          priorities.set(image, priority);
          pending = pending.filter((entry) => entry !== image);
          place(image);
        }
        notify("skipped", image, {
          manual,
          state,
          reason: "already-in-progress",
        });
        return false;
      }
      if (state === STATE.ERROR && !manual) {
        notify("skipped", image, { manual, state, reason: "previous-error" });
        return false;
      }
      if (!isEligible(image)) {
        notify("skipped", image, { manual, state, reason: "ineligible" });
        return false;
      }

      manualFlags.set(image, manual);
      priorities.set(image, PRIORITY[priority] === undefined ? "visible" : priority);
      setState(image, STATE.QUEUED);
      place(image);
      inFlight.add(image);
      notify("queued", image, { state: STATE.QUEUED });
      pump();
      return true;
    }

    function pump() {
      while (!paused && active < limit && pending.length > 0) {
        const image = pending.shift();
        if (!isEligible(image)) {
          // The image was removed or changed while it waited. Skip it cleanly
          // so it cannot hold a worker slot.
          inFlight.delete(image);
          setState(image, STATE.IDLE);
          notify("skipped", image, { state: STATE.IDLE, reason: "ineligible" });
          continue;
        }
        start(image);
      }
    }

    function start(image) {
      const gen = generation;
      const epoch = bumpEpoch(image);
      const manual = isManual(image);
      active += 1;
      setState(image, STATE.PROCESSING);
      notify("processing", image, { state: STATE.PROCESSING });

      Promise.resolve()
        .then(() => runTask(image, { manual }))
        .then(
          (result) => {
            if (gen !== generation || epochs.get(image) !== epoch) {
              return;
            }
            inFlight.delete(image);
            if (result === SKIP) {
              setState(image, STATE.IDLE);
              notify("skipped", image, { state: STATE.IDLE, reason: "not-eligible" });
              return;
            }
            results.set(image, { status: STATE.SUCCESS, result });
            setState(image, STATE.SUCCESS);
            notify("completed", image, { state: STATE.SUCCESS, result });
          },
          (error) => {
            if (gen !== generation || epochs.get(image) !== epoch) {
              return;
            }
            const requeueReason = shouldRequeue(error);
            if (requeueReason) {
              // The backend is unreachable: keep the image first in line and stop
              // pulling more work until the caller resumes the queue.
              setState(image, STATE.QUEUED);
              pending.unshift(image);
              notify("requeued", image, { state: STATE.QUEUED, error });
              pause(typeof requeueReason === "string" ? requeueReason : "requeued");
              return;
            }
            inFlight.delete(image);
            results.set(image, { status: STATE.ERROR, error });
            setState(image, STATE.ERROR);
            notify("failed", image, { state: STATE.ERROR, error });
          },
        )
        .then(() => {
          if (gen !== generation) {
            return;
          }
          active = Math.max(0, active - 1);
          pump();
        });
    }

    function pause(reason = "paused") {
      const changed = !paused;
      paused = true;
      pauseReason = reason;
      if (changed) {
        onEvent("paused", { image: null, manual: false, reason });
      }
    }

    function resume() {
      if (!paused) {
        return false;
      }
      paused = false;
      pauseReason = null;
      onEvent("resumed", { image: null, manual: false });
      pump();
      return true;
    }

    function cancel(image) {
      if (stateOf(image) !== STATE.QUEUED) {
        return false;
      }
      pending = pending.filter((entry) => entry !== image);
      inFlight.delete(image);
      setState(image, STATE.IDLE);
      notify("skipped", image, { state: STATE.IDLE, reason: "cancelled" });
      return true;
    }

    // Drop every waiting (not running) image of one priority, except those in `keep`.
    function cancelPriority(priority, keep = []) {
      const kept = new Set(keep);
      let dropped = 0;
      for (const image of [...pending]) {
        if (priorityOf(image) === priority && !kept.has(image) && cancel(image)) {
          dropped += 1;
        }
      }
      return dropped;
    }

    // Drop all knowledge of an image (used when its source changes or it is
    // removed). In-flight work for that image is invalidated so it cannot
    // write a stale result back into the queue.
    function forget(image) {
      pending = pending.filter((entry) => entry !== image);
      inFlight.delete(image);
      bumpEpoch(image);
      setState(image, STATE.IDLE);
      results.delete(image);
    }

    /*
     * `keepResults` preserves completed per-image results (and their `success`
     * or `error` state) so that pausing and resuming the translator does not
     * retranslate images that already succeeded. Transient work is always
     * dropped and cannot be resumed.
     */
    function reset({ keepResults = false } = {}) {
      generation += 1;
      pending = [];
      if (keepResults) {
        for (const image of inFlight) {
          setState(image, STATE.IDLE);
        }
        manualFlags = new WeakMap();
        priorities = new WeakMap();
      } else {
        states = new WeakMap();
        results = new WeakMap();
        epochs = new WeakMap();
        manualFlags = new WeakMap();
        priorities = new WeakMap();
        tally = { queued: 0, processing: 0, success: 0, error: 0 };
      }
      inFlight = new Set();
      active = 0;
      paused = false;
      pauseReason = null;
    }

    function stats() {
      return { active, pending: pending.length, maxConcurrent: limit };
    }

    // Images per state. Counts only images the queue currently knows about.
    function counts() {
      return { ...tally };
    }

    return Object.freeze({
      STATE,
      SKIP,
      maxConcurrent: limit,
      enqueue,
      cancel,
      cancelPriority,
      priorityOf,
      forget,
      reset,
      pause,
      resume,
      pendingImages: () => [...pending],
      isPaused: () => paused,
      pauseReason: () => pauseReason,
      stateOf,
      resultOf,
      stats,
      counts,
    });
  }

  globalThis.ACTTranslationQueue = Object.freeze({
    DEFAULT_MAX_CONCURRENT,
    STATE,
    SKIP,
    createTranslationQueue,
  });
})();
