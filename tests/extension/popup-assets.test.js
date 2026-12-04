"use strict";

/*
 * The redesigned popup: everything it loads ships inside the extension, and both of its
 * themes keep text readable.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const EXTENSION = path.join(__dirname, "..", "..", "extension");
const read = (...parts) => fs.readFileSync(path.join(EXTENSION, ...parts), "utf8");
const HTML = read("popup", "popup.html");
const CSS = read("popup", "popup.css");
const DARK_CSS = read("popup", "popup-dark.css");
const MANIFEST = JSON.parse(read("manifest.json"));

test("the popup loads nothing from the network", () => {
  assert.doesNotMatch(HTML, /(src|href)\s*=\s*"(https?:)?\/\//);
  assert.doesNotMatch(CSS, /url\(\s*["']?(https?:)?\/\//);
  assert.doesNotMatch(CSS, /@import/);
  assert.doesNotMatch(DARK_CSS, /@import|url\(/);
});

test("every file the popup points at is in the extension", () => {
  const references = [
    ...[...HTML.matchAll(/(?:src|href)="([^"#]+)"/g)].map((match) => match[1]),
    ...[...CSS.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]),
  ];
  assert.ok(references.some((name) => name.endsWith(".woff2")));
  for (const name of references) {
    assert.ok(fs.existsSync(path.join(EXTENSION, "popup", name)), name);
  }
});

test("the bundled fonts keep their licences", () => {
  for (const name of ["Inter-OFL.txt", "JetBrainsMono-OFL.txt"]) {
    assert.match(read("fonts", name), /SIL Open Font License, Version 1\.1/);
  }
});

test("the manifest names an icon of the right size for every slot", () => {
  for (const icons of [MANIFEST.icons, MANIFEST.action.default_icon]) {
    assert.ok(Object.keys(icons).length > 0);
    for (const [size, file] of Object.entries(icons)) {
      const png = fs.readFileSync(path.join(EXTENSION, file));
      assert.equal(png.readUInt32BE(16), Number(size), file);
      assert.equal(png.readUInt32BE(20), Number(size), file);
    }
  }
});

// --- contrast of both themes ------------------------------------------------------

function variables(block) {
  return Object.fromEntries(
    [...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6})\s*;/g)].map((match) => [match[1], match[2]]),
  );
}

const LIGHT = variables(CSS);
const DARK = { ...LIGHT, ...variables(DARK_CSS) };

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

for (const [theme, colours] of [["light", LIGHT], ["dark", DARK]]) {
  test(`${theme} popup text is readable on the page and on cards (4.5:1)`, () => {
    for (const text of ["text", "text-soft", "subtle", "muted", "footer", "warn-text", "danger-text"]) {
      for (const surface of ["bg", "card"]) {
        const ratio = contrast(colours[text], colours[surface]);
        assert.ok(ratio >= 4.5, `--${text} on --${surface}: ${ratio.toFixed(2)}:1`);
      }
    }
    assert.ok(contrast(colours["primary-text"], colours.primary) >= 4.5);
  });
}
