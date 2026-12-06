// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

const signing = resolve('scripts/dokimos/sign-release.mjs');
const artifacts = resolve('scripts/dokimos/artifacts.mjs');
const prepare = resolve('scripts/dokimos/prepare-android.mjs');
const verifyAssets = resolve('scripts/dokimos/verify-apk-assets.mjs');
const nativeSource = resolve('cordova-plugin-dokimos');
const secretNames = ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'];

test('release signing refuses a missing secret before invoking Cordova', () => {
    const env = { ...process.env };
    secretNames.forEach(name => delete env[name]);
    const result = spawnSync(process.execPath, [signing], { env, encoding: 'utf8' });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires all four secrets/);
});

test('invalid signing data is rejected without exposing secrets or leaving temporary files', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-signing-test-'));
    const marker = 'synthetic-password-do-not-print';
    try {
        const result = spawnSync(process.execPath, [signing], {
            env: {
                ...process.env,
                TMPDIR: directory,
                ANDROID_KEYSTORE_BASE64: '<invalid-base64>',
                ANDROID_KEYSTORE_PASSWORD: marker,
                ANDROID_KEY_ALIAS: 'synthetic-test-key',
                ANDROID_KEY_PASSWORD: marker,
            },
            encoding: 'utf8',
        });

        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /not valid base64/);
        assert.ok(!(result.stdout + result.stderr).includes(marker));
        assert.deepEqual(readdirSync(directory), []);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('artifact collection fails when an APK has not been built', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-artifacts-test-'));
    try {
        const result = spawnSync(process.execPath, [artifacts], { cwd: directory, encoding: 'utf8' });

        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /No debug APK/);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('artifact checksums cover the copied bytes and omit absent release artifacts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-checksums-test-'));
    try {
        // Bytes are an explicit unit-test fixture, not an Android application.
        const fixture = Buffer.from('artifact collector unit-test fixture');
        const source = join(directory, 'platforms/android/app/build/outputs/apk/debug/app-debug.apk');
        mkdirSync(dirname(source), { recursive: true });
        writeFileSync(source, fixture);
        const result = spawnSync(process.execPath, [artifacts], { cwd: directory, encoding: 'utf8' });

        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(readFileSync(join(directory, 'dist/android/Dokimos-debug.apk')), fixture);
        const checksum = createHash('sha256').update(fixture).digest('hex');
        assert.equal(readFileSync(join(directory, 'dist/android/SHA256SUMS.txt'), 'utf8'), `${checksum}  Dokimos-debug.apk\n`);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('preparation rejects stale generated native files before executing Cordova', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-platform-version-test-'));
    try {
        const fixtures = {
            'www/index.html': '<html></html>',
            'cordova-plugin-moodleapp/www/index.js': '',
            'node_modules/cordova-android/package.json': JSON.stringify({ version: '15.0.0' }),
            'platforms/android/CordovaLib/src/org/apache/cordova/CordovaWebView.java': 'String CORDOVA_VERSION = "14.0.0";',
            'platforms/android/platform_www/cordova.js': "var PLATFORM_VERSION_BUILD_LABEL = '14.0.0';",
        };
        for (const [file, contents] of Object.entries(fixtures)) {
            const path = join(directory, file);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, contents);
        }
        const result = spawnSync(process.execPath, [prepare], { cwd: directory, encoding: 'utf8' });

        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Generated Android platform differs from lockfile version 15\.0\.0/);
        assert.doesNotMatch(result.stderr, /MODULE_NOT_FOUND/);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

function checkArchiveFixture(alter = () => {}, compression = '-0') {
    const directory = mkdtempSync(join(tmpdir(), 'dokimos-apk-assets-test-'));
    try {
        // This ZIP fixture tests packaged assets only; it is not an installable APK.
        const fixtures = [
            ['assets/blaze_face_short_range.tflite', 'assets/dokimos/blaze_face_short_range.tflite'],
            ['assets/NOTICE.md', 'assets/dokimos/NOTICE.md'],
            ['LICENSE', 'assets/dokimos/LICENSE'],
            ['assets/MODEL_CARD.pdf', 'assets/dokimos/MODEL_CARD.pdf'],
            ['www/dokimos.js', 'assets/www/plugins/cordova-plugin-dokimos/www/dokimos.js'],
        ];
        for (const [source, target] of fixtures) {
            const output = join(directory, target);
            mkdirSync(dirname(output), { recursive: true });
            copyFileSync(join(nativeSource, source), output);
        }
        alter(directory);
        const archive = join(directory, 'fixture.zip');
        execFileSync('zip', ['-q', compression, '-r', archive, 'assets'], { cwd: directory });

        return spawnSync(process.execPath, [verifyAssets, archive], { encoding: 'utf8' });
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

test('APK asset gate rejects a missing native face model', () => {
    const result = checkArchiveFixture(directory => rmSync(join(directory, 'assets/dokimos/blaze_face_short_range.tflite')));

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Cannot read required APK asset assets\/dokimos\/blaze_face_short_range\.tflite/);
});

test('APK asset gate rejects altered face model bytes', () => {
    const result = checkArchiveFixture(directory => {
        const file = join(directory, 'assets/dokimos/blaze_face_short_range.tflite');
        const bytes = readFileSync(file);
        bytes[bytes.length - 1] ^= 1;
        writeFileSync(file, bytes);
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Packaged asset differs from source: assets\/dokimos\/blaze_face_short_range\.tflite/);
});

test('APK asset gate requires the bundled license', () => {
    const result = checkArchiveFixture(directory => rmSync(join(directory, 'assets/dokimos/LICENSE')));

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Cannot read required APK asset assets\/dokimos\/LICENSE/);
});

test('APK asset gate rejects a compressed model despite correct model bytes', () => {
    const result = checkArchiveFixture(undefined, '-9');

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /face model must be stored uncompressed/);
});

test('APK asset gate accepts the exact source assets and bridge', () => {
    const result = checkArchiveFixture();

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Verified packaged face model, attribution, license, model card and native bridge/);
});
