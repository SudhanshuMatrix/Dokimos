# Dokimos logo assets

The supplied **Bold Hexagon Checkmark Logo.png** is retained byte for byte at
`resources/branding/dokimos-logo-source.png` (1254 × 1254 pixels).

SHA-256: `3668c7f4caf6413d04f0fab39cd728f01e42c3f4ad26eb312a1efb38be66806f`.

The generated assets use the source artwork's pixels, with its brightness transferred
to white opacity for transparent layers. They preserve the hexagon/checkmark shape
and antialiased edges. No AI redraw or replacement artwork is used.

## Android

`config.xml` includes explicit legacy and adaptive icons for all six Android density
buckets. Legacy icons have opaque black backgrounds. Adaptive icons use transparent
white foregrounds over `@color/dokimos_launcher_background` (black); the same alpha
mask supports Android's themed monochrome icons.

Adaptive foregrounds use 108dp canvases with the artwork inside a centered 64dp
diameter circle. The static splash PNG uses a 288dp-equivalent canvas with the
artwork inside a 192dp diameter circle. These margins protect the mark from
Android launcher and splash masks. The native splash background is black.

The legacy launcher, notification mask and splash have separate resources rather
than reusing an opaque square as a monochrome icon. Cordova generates its native
resources during `node scripts/dokimos/prepare-android.mjs`.

## App and documentation

The dashboard, login, default institution avatar, header fallback and browser
favicon use the new mark. The application keeps its navy/indigo interface palette.
The README displays the current logo. Screenshots under `docs/screenshots/` are
historical functional evidence and are explicitly labeled as using the previous logo.

## Regeneration

From the repository root on macOS with the standard Swift command-line tools:

```sh
SWIFT_MODULECACHE_PATH=/tmp/dokimos-swift-cache CLANG_MODULE_CACHE_PATH=/tmp/dokimos-clang-cache swift scripts/dokimos/generate-branding.swift
```

The script produces all committed PNGs, the SVG entry point with the exact source
PNG embedded, and `artifacts/dokimos-branding-preview.png` for visual inspection.
Android builds and GitHub Actions consume the committed assets and do not need Swift.

Upstream Moodle copyrights, notices and licenses remain in place.
