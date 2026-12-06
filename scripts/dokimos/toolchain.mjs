#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { appendFileSync, readFileSync } from 'node:fs';

const defaults = JSON.parse(readFileSync('node_modules/cordova-android/framework/cdv-gradle-config-defaults.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const config = readFileSync('config.xml', 'utf8');
const preference = (name, fallback) => config.match(new RegExp(`<preference name="${name}" value="([^"]+)"`))?.[1] ?? fallback;
const toolchain = {
    'cordova-android': pkg.dependencies['cordova-android'],
    'java-version': '17',
    'gradle-version': defaults.GRADLE_VERSION,
    'android-api': String(preference('android-compileSdkVersion', defaults.SDK_VERSION)),
    'android-build-tools': String(preference('android-buildToolsVersion', defaults.MIN_BUILD_TOOLS_VERSION)),
};

if (Number(toolchain['android-api']) > defaults.SDK_VERSION) {
    throw new Error('The configured Android API exceeds the supported Cordova platform. Upgrade Cordova first.');
}

for (const [key, value] of Object.entries(toolchain)) {
    console.log(`${key}=${value}`);
    if (process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
    }
}
