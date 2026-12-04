/*
 * Light and dark, shared by the popup and the translation feed.
 *
 * The saved preference is "system", "light", or "dark". The one button the user sees
 * flips what is on screen; flipping back to the system's own theme saves "system", so
 * the extension follows the system again without needing a third choice in the UI.
 */
(() => {
  const CHOICES = Object.freeze(["system", "light", "dark"]);
  const DARK_QUERY = "(prefers-color-scheme: dark)";

  function darkMedia(view) {
    try {
      return view?.matchMedia?.(DARK_QUERY) ?? null;
    } catch {
      return null;
    }
  }

  function normalize(preference) {
    return CHOICES.includes(preference) ? preference : "system";
  }

  function systemTheme(view = globalThis) {
    return darkMedia(view)?.matches === true ? "dark" : "light";
  }

  // The theme to draw: always "light" or "dark".
  function resolve(preference, view = globalThis) {
    const choice = normalize(preference);
    return choice === "system" ? systemTheme(view) : choice;
  }

  // The preference to save when the button is pressed.
  function next(preference, view = globalThis) {
    const target = resolve(preference, view) === "dark" ? "light" : "dark";
    return target === systemTheme(view) ? "system" : target;
  }

  // Returns a function that stops listening.
  function onSystemChange(view, handler) {
    const media = darkMedia(view);
    if (typeof media?.addEventListener !== "function") {
      return () => {};
    }
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }

  globalThis.ACTTheme = Object.freeze({
    CHOICES,
    DARK_QUERY,
    normalize,
    systemTheme,
    resolve,
    next,
    onSystemChange,
  });
})();
