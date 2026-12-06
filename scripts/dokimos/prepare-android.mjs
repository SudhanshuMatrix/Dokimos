#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

if (process.argv.includes('--help')) {
    console.log('Usage: node scripts/dokimos/prepare-android.mjs\nBuild web assets and the Moodle native bridge first.');
    process.exit(0);
}
if (process.argv.length > 2) {
    throw new Error('Unexpected argument. Use --help for usage.');
}

const cordova = resolve('node_modules/cordova/bin/cordova');
const run = (...args) => execFileSync(process.execPath, [cordova, ...args], { stdio: 'inherit' });

if (!existsSync('www/index.html')) {
    throw new Error('Build the web app first: npm run build:prod');
}
if (!existsSync('cordova-plugin-moodleapp/www/index.js')) {
    throw new Error('Build the upstream native bridge first: npm run prod --prefix cordova-plugin-moodleapp');
}

const expected = JSON.parse(readFileSync('node_modules/cordova-android/package.json', 'utf8')).version;
if (!existsSync('platforms/android')) {
    // Resolve the exact platform from npm ci, without altering package.json or its lockfile.
    run('platform', 'add', `android@${expected}`, '--nosave');
} else {
    // Cordova 15's generated Api.js delegates to node_modules, so `cordova/version`
    // alone reports the new package version even when native templates are stale.
    const nativeVersion = readFileSync('platforms/android/CordovaLib/src/org/apache/cordova/CordovaWebView.java', 'utf8')
        .match(/\bCORDOVA_VERSION\s*=\s*"([^"]+)"/)?.[1];
    const bridgeVersion = readFileSync('platforms/android/platform_www/cordova.js', 'utf8')
        .match(/\bPLATFORM_VERSION_BUILD_LABEL\s*=\s*'([^']+)'/)?.[1];
    if (nativeVersion !== expected || bridgeVersion !== expected) {
        throw new Error(`Generated Android platform differs from lockfile version ${expected}. Recreate platforms/android and plugins.`);
    }
}
run('prepare', 'android');
