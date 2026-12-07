// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DokimosBrowserProctoring } from '../../src/addons/dokimos/services/browser-proctoring.ts';

const clear = { faceCount: 1, rollDegrees: 0, noseOffset: 0, obstructed: false, luminance: 100 };
const absent = { ...clear, faceCount: 0 };
const thresholds = { absenceMs: 2000, multipleFacesMs: 1000, headDeviationMs: 2000,
    obstructionMs: 1000, cooldownMs: 5000 };

test('browser alerts report continuous duration and cooldown, rather than individual video frames', () => {
    const state = new DokimosBrowserProctoring(thresholds);
    assert.deepEqual(state.observe(0, absent), []);
    assert.deepEqual(state.observe(1000, absent), []);
    assert.deepEqual(state.observe(2000, absent), [{ type: 'face_absent', durationMs: 2000 }]);
    assert.deepEqual(state.observe(3000, absent), []);
    state.observe(4000, absent);
    state.observe(5000, absent);
    state.observe(6000, absent);
    assert.deepEqual(state.observe(7000, absent), [{ type: 'face_absent', durationMs: 7000 }]);
});

test('browser tab or camera suspension cannot count as a continuous face absence', () => {
    const state = new DokimosBrowserProctoring(thresholds);
    state.observe(0, absent);
    state.observe(1000, absent);
    assert.deepEqual(state.observe(60000, absent), []);
    state.pause();
    assert.deepEqual(state.observe(61000, absent), []);
    assert.deepEqual(state.observe(62000, absent), []);
    assert.deepEqual(state.observe(63000, absent), [{ type: 'face_absent', durationMs: 2000 }]);
});

test('a covered-camera interval emits obstruction without also counting face absence', () => {
    const state = new DokimosBrowserProctoring(thresholds);
    const covered = { ...absent, obstructed: true, luminance: 0 };
    state.observe(0, covered);
    assert.deepEqual(state.observe(1000, covered), [{ type: 'camera_obstructed', durationMs: 1000 }]);
});

test('multiple faces do not produce an ambiguous head-direction alert', () => {
    const state = new DokimosBrowserProctoring(thresholds);
    const ambiguous = { ...clear, faceCount: 2, rollDegrees: 60, noseOffset: 1 };
    state.observe(0, ambiguous);
    assert.deepEqual(state.observe(1000, ambiguous), [{ type: 'multiple_faces', durationMs: 1000 }]);
    assert.deepEqual(state.observe(2000, ambiguous), []);
});

test('a clear face resets an absence that has not reached its threshold', () => {
    const state = new DokimosBrowserProctoring(thresholds);
    state.observe(0, absent);
    state.observe(1000, clear);
    state.observe(1500, absent);
    assert.deepEqual(state.observe(2500, absent), []);
    assert.deepEqual(state.observe(3500, absent), [{ type: 'face_absent', durationMs: 2000 }]);
});

test('unsupported browser proctoring thresholds fail closed', () => {
    assert.throws(() => new DokimosBrowserProctoring({ absenceMs: 0 }));
    assert.throws(() => new DokimosBrowserProctoring({ cooldownMs: NaN }));
});
