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
    const actual = execFileSync(process.execPath, ['platforms/android/cordova/version'], { encoding: 'utf8' }).trim();
    if (actual !== expected) {
        throw new Error(`Android platform ${actual} differs from lockfile version ${expected}. Remove platforms/android and prepare again.`);
    }
}
run('prepare', 'android');
