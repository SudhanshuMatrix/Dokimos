#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--help')) {
    console.log('Usage: node scripts/dokimos/verify-apk-assets.mjs [APK]\nRequires the unzip utility.');
    process.exit(0);
}
if (process.argv.length > 3) throw new Error('Expected at most one APK path.');

const root = fileURLToPath(new URL('../../', import.meta.url));
const apk = resolve(process.argv[2] ?? 'platforms/android/app/build/outputs/apk/debug/app-debug.apk');
const digest = value => createHash('sha256').update(value).digest('hex');
const readEntry = entry => {
    try {
        return execFileSync('unzip', ['-p', apk, entry], {
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 8 * 1024 * 1024,
        });
    } catch {
        throw new Error(`Cannot read required APK asset ${entry}. Verify the APK and install the unzip utility.`);
    }
};

// Check the built archive, not only the generated source tree: Cordova's resource
// handler prefixes app/src/main, so a wrong plugin target can silently omit assets.
const required = [
    ['assets/blaze_face_short_range.tflite', 'blaze_face_short_range.tflite'],
    ['assets/NOTICE.md', 'NOTICE.md'],
    ['LICENSE', 'LICENSE'],
    ['assets/MODEL_CARD.pdf', 'MODEL_CARD.pdf'],
];
for (const [source, name] of required) {
    const expected = readFileSync(resolve(root, 'cordova-plugin-dokimos', source));
    const entry = `assets/dokimos/${name}`;
    const actual = readEntry(entry);
    if (actual.length === 0 || !actual.equals(expected)) {
        throw new Error(`Packaged asset differs from source: ${entry}`);
    }
    console.log(`${digest(actual)}  ${entry}`);
}

const modelMetadata = execFileSync('unzip', ['-Z', '-v', apk, 'assets/dokimos/blaze_face_short_range.tflite'], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
});
if (!/compression method:\s+none \(stored\)/.test(modelMetadata)) {
    throw new Error('The packaged face model must be stored uncompressed for MediaPipe asset file descriptors.');
}

const bridge = readEntry('assets/www/plugins/cordova-plugin-dokimos/www/dokimos.js').toString('utf8');
const sourceBridge = readFileSync(resolve(root, 'cordova-plugin-dokimos/www/dokimos.js'), 'utf8').trim();
if (!bridge.includes(sourceBridge)) throw new Error('Packaged Dokimos native bridge differs from source.');
console.log('Verified packaged face model, attribution, license, model card and native bridge; model is uncompressed.');
