#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const names = ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'];
if (names.some(name => !process.env[name])) {
    throw new Error(`Release signing requires all four secrets: ${names.join(', ')}. Nothing was built or signed.`);
}
const directory = mkdtempSync(join(tmpdir(), 'dokimos-signing-'));
const configPath = join(directory, 'build.json');
const keystore = join(directory, 'release.keystore');
const cordova = resolve('node_modules/cordova/bin/cordova');
const output = resolve('dist/android');

try {
    const encoded = process.env.ANDROID_KEYSTORE_BASE64.replace(/\s/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
        throw new Error('ANDROID_KEYSTORE_BASE64 is not valid base64.');
    }
    writeFileSync(keystore, Buffer.from(encoded, 'base64'), { mode: 0o600 });
    writeFileSync(configPath, JSON.stringify({ android: { release: {
        keystore,
        storePassword: process.env.ANDROID_KEYSTORE_PASSWORD,
        alias: process.env.ANDROID_KEY_ALIAS,
        password: process.env.ANDROID_KEY_PASSWORD,
    } } }), { mode: 0o600 });

    // Keep passwords off process arguments and do not pass secrets into build subprocesses.
    const childEnvironment = { ...process.env };
    names.forEach(name => delete childEnvironment[name]);
    const build = type => execFileSync(process.execPath, [
        cordova, 'build', 'android', '--release', `--buildConfig=${configPath}`, '--', `--packageType=${type}`,
    ], { stdio: 'inherit', env: childEnvironment });
    mkdirSync(output, { recursive: true });
    build('apk');
    copyFileSync('platforms/android/app/build/outputs/apk/release/app-release.apk', join(output, 'Dokimos-release.apk'));
    if (process.env.DOKIMOS_BUILD_AAB !== 'false') {
        build('bundle');
        copyFileSync('platforms/android/app/build/outputs/bundle/release/app-release.aab', join(output, 'Dokimos-release.aab'));
    }
} finally {
    rmSync(directory, { recursive: true, force: true });
    // Cordova writes plaintext signing properties while building. They must not survive the build.
    for (const file of ['platforms/android/release-signing.properties', 'platforms/android/app/release-signing.properties']) {
        if (existsSync(file)) rmSync(file);
    }
}
