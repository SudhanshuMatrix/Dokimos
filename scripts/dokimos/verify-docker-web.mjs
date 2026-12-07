#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = process.env.DOKIMOS_TEST_APP_URL || 'http://localhost:8100';
const moodle = process.env.DOKIMOS_TEST_MOODLE_URL || 'http://localhost:8080';

async function response(base, path, options) {
    const result = await fetch(new URL(path, base), { signal: AbortSignal.timeout(30000), ...options });
    assert.equal(result.status, 200, `${path}: unexpected HTTP ${result.status}`);
    return result;
}

const env = await (await response(app, '/assets/env.json')).json();
assert.equal(env.config.appname, 'Dokimos');
assert.equal(env.build.isDevelopment, true, 'Browser storage providers require the development configuration');
assert.equal(env.build.isProduction, false);

const index = await (await response(app, '/')).text();
assert.match(index, /<app-root[\s>]/);
assert.equal(await (await response(app, '/login/site')).text(), index, 'Client-side routes must return the app entry point');
assert.equal((await fetch(new URL('/assets/dokimos-missing-file.wasm', app))).status, 404,
    'Missing assets must not return an HTML success response');

const wasm = await response(app, '/assets/lib/wa-sqlite/wa-sqlite-async.wasm');
assert.match(wasm.headers.get('content-type') || '', /application\/wasm/);
assert.deepEqual([...new Uint8Array(await wasm.arrayBuffer()).slice(0, 4)], [0, 97, 115, 109]);

const visionWasm = await response(app, '/assets/dokimos/browser/wasm/vision_wasm_internal.wasm');
assert.match(visionWasm.headers.get('content-type') || '', /application\/wasm/);
assert.deepEqual([...new Uint8Array(await visionWasm.arrayBuffer()).slice(0, 4)], [0, 97, 115, 109]);
const model = Buffer.from(await (await response(app, '/assets/dokimos/browser/blaze_face_short_range.tflite')).arrayBuffer());
assert.deepEqual(model, readFileSync(new URL('../../cordova-plugin-dokimos/assets/blaze_face_short_range.tflite', import.meta.url)));

const logo = Buffer.from(await (await response(app, '/assets/icon/icon.png')).arrayBuffer());
assert.deepEqual(logo, readFileSync(new URL('../../src/assets/icon/icon.png', import.meta.url)));

const health = await (await response(moodle, '/local/dokimos/health.php')).json();
assert.equal(health.status, 'ok');
assert.equal(health.service, 'dokimos');

// A deliberately invalid user exercises the real browser-facing token endpoint
// and its CORS header without exposing administrator credentials in a test log.
const token = await fetch(new URL('/login/token.php', moodle), {
    signal: AbortSignal.timeout(30000),
    method: 'POST',
    headers: { Origin: app, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: '__dokimos_missing_user__', password: 'invalid-test-password', service: 'moodle_mobile_app' }),
});
assert.ok([200, 400, 401].includes(token.status), `Unexpected token endpoint status ${token.status}`);
assert.ok(['*', new URL(app).origin].includes(token.headers.get('access-control-allow-origin')),
    'Moodle must permit browser web-service requests');
assert.equal((await token.json()).errorcode, 'invalidlogin');

console.log('Docker HTTP checks passed: browser configuration, routes, WASM, logo, Moodle health and token CORS.');
