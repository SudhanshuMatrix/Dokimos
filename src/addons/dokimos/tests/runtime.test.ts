// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { DokimosFaceVerification, normalizeDokimosEvent } from '../classes/event-normalizer';
import { DokimosNativeEvent } from '../services/native';

const event = (type = 'multiple_faces', details: Record<string, unknown> = {}): DokimosNativeEvent => ({
    id: '00000000-0000-4000-8000-000000000001', sessionId: 'site-a:12', type,
    timestamp: 1800000000123, elapsedMs: 2500, details,
});

describe('native events and backend privacy schema', () => {
    it('preserves sustained alert duration so the server can confirm the same threshold', () => {
        const upload = normalizeDokimosEvent(event('face_absent', { faceCount: 0, durationMs: 10350 }), 'site-a:12');
        expect(JSON.parse(upload.details)).toEqual({ source: 'mediapipe', durationms: 10350, facecount: 0 });
        const invalid = normalizeDokimosEvent(event('face_absent', { durationMs: NaN }), 'site-a:12');
        expect(JSON.parse(invalid.details)).not.toHaveProperty('durationms');
    });

    it('converts face metadata and drops frames, tokens, unknown keys and free text', () => {
        const upload = normalizeDokimosEvent(event('multiple_faces', {
            faceCount: 2, rollDegrees: -35, noseOffset: 0.4, luminance: 80, obstructed: false,
            frame: 'data:image/jpeg;private', token: 'secret', message: 'student private data',
        }), 'site-a:12');
        expect(JSON.parse(upload.details)).toEqual({ source: 'mediapipe', facecount: 2, roll: -35, offset: 40, brightness: 80 });
        expect(upload.occurredat).toBe(1800000000);
        expect(upload.details).not.toContain('private');
        expect(upload.details).not.toContain('secret');
    });

    it('keeps retry payloads identical rather than shifting timestamps on each attempt', () => {
        const original = event('camera_error', { code: 'CAMERA_UNAVAILABLE', message: 'private path' });
        const first = normalizeDokimosEvent(original, 'site-a:12');
        const time = jest.spyOn(Date, 'now').mockReturnValue(999999999);
        expect(normalizeDokimosEvent(original, 'site-a:12')).toEqual(first);
        time.mockRestore();
        expect(JSON.parse(first.details)).toEqual({ source: 'native', reason: 'camera_unavailable' });
    });

    it('cannot upload another site, preflight, status or an unsupported event type', () => {
        expect(() => normalizeDokimosEvent(event(), 'site-b:12')).toThrow();
        expect(() => normalizeDokimosEvent({ ...event(), sessionId: 'preflight:site-a:12' }, 'site-a:12')).toThrow();
        expect(() => normalizeDokimosEvent(event('status'), 'site-a:12')).toThrow();
        expect(() => normalizeDokimosEvent(event('face_recognition'), 'site-a:12')).toThrow();
    });

    it('bounds geometry and excludes non-finite values from backend requests', () => {
        const payload = normalizeDokimosEvent(event('head_deviation', {
            faceCount: 1000, noseOffset: 500, rollDegrees: Infinity, luminance: NaN,
        }), 'site-a:12');
        expect(JSON.parse(payload.details)).toEqual({ source: 'mediapipe', facecount: 100, offset: 100 });
    });

    it('keeps approved photo handoff reasons and rejects arbitrary error strings', () => {
        expect(JSON.parse(normalizeDokimosEvent(event('camera_paused', { reason: 'answer_photo' }), 'site-a:12').details))
            .toEqual({ source: 'lifecycle', reason: 'answer_photo' });
        expect(JSON.parse(normalizeDokimosEvent(event('app_backgrounded', { reason: 'private app name' }), 'site-a:12').details))
            .toEqual({ source: 'lifecycle' });
    });
});

describe('camera preflight verification', () => {
    it('requires one unobstructed face for a continuous interval', () => {
        let now = 0;
        const state = new DokimosFaceVerification(() => now);
        state.observe(event('status', { faceCount: 1, obstructed: false }));
        expect(state.ready).toBe(false);
        now = 2000;
        state.observe(event('status', { faceCount: 1, obstructed: false }));
        expect(state.ready).toBe(true);
        state.observe(event('status', { faceCount: 2, obstructed: false }));
        expect(state.ready).toBe(false);
        expect(state.count).toBe(2);
    });

    it('expires a passing camera check if no new frames arrive', () => {
        let now = 0;
        const state = new DokimosFaceVerification(() => now);
        state.observe(event('status', { faceCount: 1, obstructed: false }));
        now = 2000;
        state.observe(event('status', { faceCount: 1, obstructed: false }));
        expect(state.ready).toBe(true);
        now = 5000;
        expect(state.ready).toBe(false);
        state.observe(event('status', { faceCount: 1, obstructed: false }));
        expect(state.ready).toBe(false);
    });

    const interruptions = ['app_backgrounded', 'app_resumed', 'camera_error',
        'permission_denied', 'camera_paused', 'storage_error'];
    it.each(interruptions)('resets readiness on %s', type => {
            let now = 0;
            const state = new DokimosFaceVerification(() => now);
            state.observe(event('status', { faceCount: 1, obstructed: false }));
            now = 2000;
            state.observe(event('status', { faceCount: 1, obstructed: false }));
            state.observe(event(type));
            expect(state.ready).toBe(false);
            expect(state.count).toBeUndefined();
        });

    it('requires explicit obstruction=false and does not accept malformed status', () => {
        let now = 0;
        const state = new DokimosFaceVerification(() => now);
        state.observe(event('status', { faceCount: 1 }));
        now = 2000;
        state.observe(event('status', { faceCount: 1 }));
        expect(state.ready).toBe(false);
    });
});
