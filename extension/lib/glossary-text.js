// The popup's glossary box: one "name as written = English" per line (Phase 4.6).
// The limits are the backend's (docs/API.md, "Glossary").

export const MAX_ENTRIES = 100;
export const MAX_SOURCE_CHARS = 40;
export const MAX_TARGET_CHARS = 60;

const tidy = (value) => value.replace(/\s+/g, " ").trim();
// Control characters would be refused by the backend.
const printable = (value) => !/\p{Cc}|\p{Cf}/u.test(value);

function fits(value, limit) {
  return typeof value === "string" && value.length > 0 && value === tidy(value) &&
    [...value].length <= limit && printable(value);
}

export function isGlossary(entries) {
  return Array.isArray(entries) && entries.length <= MAX_ENTRIES &&
    entries.every((entry) =>
      fits(entry?.source, MAX_SOURCE_CHARS) && fits(entry?.target, MAX_TARGET_CHARS));
}

/** Returns `{ entries }`, or `{ error }` naming the first line that cannot be used. */
export function parseGlossaryText(text) {
  const entries = new Map();
  const lines = String(text).split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    // A full-width equals sign is what a Japanese or Chinese keyboard types.
    const match = /^([^=＝]+)[=＝](.+)$/.exec(lines[index].trim());
    const source = match ? tidy(match[1]) : "";
    const target = match ? tidy(match[2]) : "";
    if (!fits(source, MAX_SOURCE_CHARS) || !fits(target, MAX_TARGET_CHARS)) {
      return {
        error: `Line ${index + 1}: write it as "name = English" (at most ` +
          `${MAX_SOURCE_CHARS} and ${MAX_TARGET_CHARS} characters).`,
      };
    }
    entries.set(source, target);
  }
  if (entries.size > MAX_ENTRIES) {
    return { error: `At most ${MAX_ENTRIES} names fit in the list.` };
  }
  return { entries: [...entries].map(([source, target]) => ({ source, target })) };
}

export function formatGlossary(entries) {
  return entries.map(({ source, target }) => `${source} = ${target}`).join("\n");
}
