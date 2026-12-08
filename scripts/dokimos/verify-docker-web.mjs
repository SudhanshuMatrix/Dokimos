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

// Institution discovery uses Moodle's public AJAX endpoint before credentials exist.
// Its CORS policy is independent of Moodle's token endpoint and permits no cookies.
const publicConfigPath = '/lib/ajax/service-nologin.php?info=tool_mobile_get_public_config&lang=en';
const appOrigin = new URL(app).origin;
const allowedOrigins = new Set(['http://localhost:8100', 'http://127.0.0.1:8100', appOrigin]);
for (const origin of allowedOrigins) {
    const preflight = await fetch(new URL(publicConfigPath, moodle), {
        signal: AbortSignal.timeout(30000),
        method: 'OPTIONS',
        headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type',
        },
    });
    assert.equal(preflight.status, 204, 'Public AJAX preflight must complete without Moodle authentication');
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.deepEqual(preflight.headers.get('access-control-allow-methods')?.split(',').map(value => value.trim()),
        ['POST', 'OPTIONS']);
    assert.equal(preflight.headers.get('access-control-allow-headers')?.toLowerCase(), 'content-type');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
    assert.ok(preflight.headers.get('vary')?.toLowerCase().split(',').map(value => value.trim()).includes('origin'));
    assert.equal(preflight.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(preflight.headers.get('referrer-policy'), 'no-referrer');
}
for (const origin of ['http://localhost:8101', 'http://localhost:8100.evil.invalid', 'https://untrusted.invalid']) {
    const preflight = await fetch(new URL(publicConfigPath, moodle), {
        signal: AbortSignal.timeout(30000),
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), null, `Unexpected origin permission: ${origin}`);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null);
}
// Exercise both JSON's preflight path and the app interceptor's current form-labelled JSON body.
for (const contentType of ['application/json', 'application/x-www-form-urlencoded']) {
    const publicConfig = await response(moodle, publicConfigPath, {
        method: 'POST',
        headers: { Origin: appOrigin, 'Content-Type': contentType },
        body: JSON.stringify([{ index: 0, methodname: 'tool_mobile_get_public_config', args: {} }]),
    });
    assert.equal(publicConfig.headers.get('access-control-allow-origin'), appOrigin);
    assert.equal(publicConfig.headers.get('access-control-allow-credentials'), null);
    assert.equal(publicConfig.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(publicConfig.headers.get('referrer-policy'), 'no-referrer');
    const config = await publicConfig.json();
    assert.equal(config.length, 1);
    assert.equal(config[0].error, false, 'Public config must be a genuine successful Moodle AJAX response');
    assert.equal(new URL(config[0].data.wwwroot).origin, new URL(moodle).origin);
    assert.equal(Number(config[0].data.enablemobilewebservice), 1);
}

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

console.log('Docker HTTP checks passed: browser configuration, routes, WASM, logo, Moodle health, public-config CORS (allowed/denied preflights and real POSTs) and token CORS.');
