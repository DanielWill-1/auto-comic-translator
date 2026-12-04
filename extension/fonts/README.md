# Bundled fonts

Used by the popup only. They are here because the popup design is built on them and the
project is local-first: loading them from a font service would send a request off the
machine every time the popup opens.

| Font | Files | Version of the package they came from | Licence |
|---|---|---|---|
| Inter | `inter-latin*.woff2` | `@fontsource-variable/inter` 5.3.0 | SIL OFL 1.1 (`Inter-OFL.txt`) |
| JetBrains Mono | `jetbrains-mono-latin*.woff2` | `@fontsource-variable/jetbrains-mono` 5.3.0 | SIL OFL 1.1 (`JetBrainsMono-OFL.txt`) |

Both licences allow free use and redistribution with the licence file kept alongside.
Only the Latin and Latin Extended ranges are included; other scripts use system fonts.
