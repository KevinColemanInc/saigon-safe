# Firefox Reviewer Notes

## Version 2026.5.3

This submission is focused on Firefox compatibility and packaging clarity for AMO review.

## What changed

- The extension now uses compatibility helpers around Firefox-exposed browser APIs instead of assuming direct access to side panel, offscreen document, and shadow-root helpers.
- The minimum supported Firefox version was raised to `142.0` because this build depends on APIs available in newer Firefox releases.
- Autofill overlay rendering was tightened to use DOM replacement methods instead of string-based clearing.
- A small browser-side polyfill was added for explicit resource management globals used by the build output:
  - `Symbol.dispose`
  - `Symbol.asyncDispose`
  - `SuppressedError`

## Source package layout

The AMO source archive is intentionally split into two parts:

- The built extension package is placed at the archive root so AMO can inspect a manifest-bearing build directly.
- The rebuildable source tree is included under `source/`.

Key paths:

- Built extension files: archive root
- Source tree: `source/`
- Firefox manifest source: `source/apps/browser/src/manifest.v3.json`
- Browser build scripts: `source/apps/browser/package.json`

## How to rebuild

From the extracted source archive:

```bash
cd source
npm ci
npm --prefix apps/browser run build:prod:firefox
```

To produce the Firefox upload archive again:

```bash
cd source
npm --prefix apps/browser run dist:firefox
```

Expected outputs:

- Compiled extension directory: `source/apps/browser/build/`
- Firefox zip: `source/apps/browser/dist/dist-firefox.zip`

## Notes for review

- The source package includes untranspiled source files under `source/` for rebuild verification.
- The built package at the archive root and the source tree under `source/` are intended to correspond to the same versioned Firefox build.
- The packaging script now synchronizes version values across the browser package and manifest files before creating the AMO artifacts.
