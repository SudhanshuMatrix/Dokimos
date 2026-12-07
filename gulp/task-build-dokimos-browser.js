// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

const { copyFileSync, cpSync, mkdirSync } = require('fs');
const { resolve } = require('path');

/** Bundle the pinned runtime and existing licensed model locally; no runtime CDN requests. */
module.exports = function buildDokimosBrowser() {
    const root = resolve(__dirname, '..');
    const destination = resolve(root, 'src/assets/dokimos/browser');
    mkdirSync(destination, { recursive: true });
    cpSync(resolve(root, 'node_modules/@mediapipe/tasks-vision/wasm'), resolve(destination, 'wasm'), { recursive: true });
    for (const file of ['blaze_face_short_range.tflite', 'NOTICE.md', 'MODEL_CARD.pdf']) {
        copyFileSync(resolve(root, 'cordova-plugin-dokimos/assets', file), resolve(destination, file));
    }
    copyFileSync(resolve(root, 'cordova-plugin-dokimos/LICENSE'), resolve(destination, 'LICENSE'));
};
