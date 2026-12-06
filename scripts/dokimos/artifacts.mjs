#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = 'dist/android';
mkdirSync(directory, { recursive: true });
const debugSource = 'platforms/android/app/build/outputs/apk/debug/app-debug.apk';
if (!existsSync(debugSource)) throw new Error('No debug APK. Run cordova build android --debug first.');
copyFileSync(debugSource, join(directory, 'Dokimos-debug.apk'));
const names = ['Dokimos-debug.apk', 'Dokimos-release.apk', 'Dokimos-release.aab'].filter(name => existsSync(join(directory, name)));
writeFileSync(join(directory, 'SHA256SUMS.txt'), names.map(name => {
    const hash = createHash('sha256').update(readFileSync(join(directory, name))).digest('hex');

    return `${hash}  ${name}\n`;
}).join(''));
console.log(`Build artifacts: ${names.join(', ')}, SHA256SUMS.txt in ${directory}`);
