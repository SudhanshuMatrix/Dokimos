#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

// CI installs its pinned browser-check dependency separately from the application.
const require = createRequire(import.meta.url);
const output = resolve('dist/docker-run');
const app = process.env.DOKIMOS_TEST_APP_URL || 'http://localhost:8100';
const secrets = [process.env.POSTGRES_PASSWORD, process.env.DOKIMOS_ADMIN_PASSWORD].filter(Boolean);
const diagnostics = {
    startedAt: new Date().toISOString(),
    outcome: 'failed',
    console: [],
    pageErrors: [],
    requestFailures: [],
    httpErrors: [],
    artifactErrors: [],
};

function safeUrl(value) {
    try {
        const url = new URL(value);
        return `${url.origin}${url.pathname}`;
    } catch {
        return '[invalid URL]';
    }
}

function safeText(value) {
    let text = String(value).replace(/https?:\/\/[^\s"'<>]+/g, safeUrl);
    for (const secret of secrets) {
        text = text.replaceAll(secret, '[redacted]').replaceAll(encodeURIComponent(secret), '[redacted]');
    }
    return text.replace(/\b((?:password|wstoken|privatetoken|token|authorization)\s*[:=]\s*)[^\s,;&]+/gi,
        '$1[redacted]').slice(0, 8000);
}

function safeValue(value, depth = 0) {
    if (typeof value === 'string') return safeText(value);
    if (value === null || typeof value !== 'object') return value;
    if (depth > 5) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 30).map(item => safeValue(item, depth + 1));
    return Object.fromEntries(Object.entries(value).slice(0, 40).map(([key, entry]) => [
        key,
        /password|token|secret|authorization|cookie|credential|headers|body|postdata|params|^data$/i.test(key)
            ? '[redacted]'
            : safeValue(entry, depth + 1),
    ]));
}

function errorDetails(error) {
    return safeValue({ name: error?.name, code: error?.code, message: error?.message || String(error), stack: error?.stack });
}

async function consoleValue(argument) {
    // jsonValue() normally reduces Error instances to {}. Expand their useful
    // fields in the page so bootstrapApplication(...).catch(console.log) is visible.
    const error = await argument.evaluate(value => {
        if (value instanceof Error || value instanceof DOMException ||
                /(?:Error|Exception)\]$/.test(Object.prototype.toString.call(value))) {
            return { name: value.name || value.constructor?.name, code: value.code, message: value.message, stack: value.stack };
        }
        return null;
    });
    return safeValue(error || await argument.jsonValue());
}

let browser;
let page;
let failure;
const pendingConsole = new Set();
await mkdir(output, { recursive: true });

try {
    const { chromium } = require('playwright');
    browser = await chromium.launch({
        channel: 'chrome',
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage',
            '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    });
    diagnostics.browserVersion = browser.version();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();
    page.on('console', message => {
        if (diagnostics.console.length >= 500) return;
        const record = { type: message.type(), text: safeText(message.text()), arguments: [] };
        diagnostics.console.push(record);
        const capture = Promise.all(message.args().map(argument => consoleValue(argument).catch(errorDetails)))
            .then(values => { record.arguments = values; });
        pendingConsole.add(capture);
        capture.finally(() => pendingConsole.delete(capture));
    });
    page.on('pageerror', error => diagnostics.pageErrors.push(errorDetails(error)));
    page.on('requestfailed', request => diagnostics.requestFailures.push({
        url: safeUrl(request.url()),
        method: request.method(),
        error: safeText(request.failure()?.errorText || 'Unknown request failure'),
    }));
    page.on('response', response => {
        if (response.status() >= 400) {
            diagnostics.httpErrors.push({ url: safeUrl(response.url()), status: response.status() });
        }
    });

    const response = await page.goto(new URL('/login/site', app).href, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
    });
    assert.equal(response?.status(), 200, 'The institution login document must load successfully');
    // Use real elapsed time: virtual-time dumps can finish before IndexedDB and
    // WASM-backed application initializers complete.
    await page.locator('page-core-login-site ion-input[name="url"]').waitFor({
        state: 'visible',
        timeout: 90000,
    });
    // The synthetic CI camera contains no student images. Run the actual pinned
    // detector against the image's bundled model/WASM, rather than mocking inference.
    const source = await readFile(join(dirname(require.resolve('@mediapipe/tasks-vision')), 'vision_bundle.mjs'), 'utf8');
    let inferenceTimeout;
    try {
        diagnostics.inference = await Promise.race([
            page.evaluate(async ({ source, app }) => {
                const moduleUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
                let detector;
                let stream;
                let video;
                try {
                    const vision = await import(moduleUrl);
                    const assets = new URL('/assets/dokimos/browser/', app).href;
                    const files = await vision.FilesetResolver.forVisionTasks(`${assets}wasm`);
                    detector = await vision.FaceDetector.createFromOptions(files, {
                        baseOptions: { modelAssetPath: `${assets}blaze_face_short_range.tflite`, delegate: 'CPU' },
                        runningMode: 'VIDEO', minDetectionConfidence: 0.6,
                    });
                    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
                    video = document.createElement('video');
                    video.muted = true;
                    video.playsInline = true;
                    video.srcObject = stream;
                    document.body.append(video);
                    await video.play();
                    await new Promise(resolve => video.requestVideoFrameCallback(resolve));
                    const result = detector.detectForVideo(video, performance.now());
                    if (!Array.isArray(result.detections)) { throw new Error('The real detector returned no detection array'); }

                    return { passed: true, syntheticFaceCount: result.detections.length };
                } finally {
                    stream?.getTracks().forEach(track => track.stop());
                    video?.remove();
                    detector?.close();
                    URL.revokeObjectURL(moduleUrl);
                }
            }, { source, app }),
            new Promise((_, reject) => {
                inferenceTimeout = setTimeout(() => reject(new Error('Real browser face inference timed out')), 60000);
            }),
        ]);
    } finally {
        clearTimeout(inferenceTimeout);
    }
    diagnostics.outcome = 'passed';
} catch (error) {
    failure = error;
    diagnostics.error = errorDetails(error);
} finally {
    try {
        if (page) {
            diagnostics.url = safeUrl(page.url());
            if (failure) {
                try {
                    diagnostics.storage = safeValue(await page.evaluate(async () => {
                        const state = {
                            secureContext: window.isSecureContext,
                            requestFileSystem: typeof window.requestFileSystem,
                            webkitRequestFileSystem: typeof window.webkitRequestFileSystem,
                            indexedDB: typeof window.indexedDB,
                            storageEstimate: typeof navigator.storage?.estimate,
                        };
                        try { state.estimate = await navigator.storage?.estimate(); }
                        catch (error) { state.estimateError = String(error); }
                        try { state.databases = await window.indexedDB?.databases(); }
                        catch (error) { state.databaseError = String(error); }
                        return state;
                    }));
                } catch (error) {
                    diagnostics.artifactErrors.push({ artifact: 'storage diagnostics', ...errorDetails(error) });
                }
            }
            try { await writeFile(join(output, 'browser.html'), await page.content()); }
            catch (error) { diagnostics.artifactErrors.push({ artifact: 'browser.html', ...errorDetails(error) }); }
            try { await page.screenshot({ path: join(output, 'browser.png'), fullPage: true, timeout: 10000 }); }
            catch (error) { diagnostics.artifactErrors.push({ artifact: 'browser.png', ...errorDetails(error) }); }
        } else {
            await writeFile(join(output, 'browser.html'), '<!-- Browser did not start; see browser-diagnostics.json. -->\n');
            diagnostics.artifactErrors.push({ artifact: 'browser.png', message: 'Browser did not start; screenshot unavailable.' });
        }
        await Promise.allSettled([...pendingConsole]);
        diagnostics.finishedAt = new Date().toISOString();
        await writeFile(join(output, 'browser-diagnostics.json'), `${JSON.stringify(diagnostics, null, 2)}\n`);
    } finally {
        await browser?.close();
    }
}

if (failure) {
    console.error('Browser login startup check failed. See dist/docker-run/browser-diagnostics.json and browser.png.');
    const summary = JSON.stringify({
        error: diagnostics.error,
        pageErrors: diagnostics.pageErrors.slice(-10),
        console: diagnostics.console.slice(-20),
        requestFailures: diagnostics.requestFailures.slice(-20),
        httpErrors: diagnostics.httpErrors.slice(-20),
        storage: diagnostics.storage,
    }, null, 2);
    console.error(summary.length > 24000 ? `${summary.slice(0, 24000)}\n[Summary truncated; see full diagnostics artifact.]` : summary);
    process.exitCode = 1;
} else {
    console.log('Browser startup passed: institution login is visible and real MediaPipe inference ran on the synthetic camera.');
}
