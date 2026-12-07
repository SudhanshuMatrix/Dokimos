// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.
import { mock, mockSingleton } from '@/testing/utils';
import { CoreSite } from '@classes/sites/site';
import { CoreSites } from '@services/sites';
import { NgZone } from '@singletons';
import { DokimosPolicy, DokimosSession } from '../services/api';
import { DokimosExamRuntimeService } from '../services/exam-runtime';
import { DokimosNativeBridge, DokimosNativeEvent } from '../services/native';
import * as Native from '../services/native';

describe('examination attention locks', () => {
    let runtime: DokimosExamRuntimeService;
    let receive: (event: DokimosNativeEvent) => void;
    let server: DokimosSession;
    let write: jest.Mock;
    let start: jest.Mock;
    let pause: jest.Mock;
    const policy = mock<DokimosPolicy>({
        quizid: 2, enabled: true, requirecamera: true, exempt: false, securewindow: true, blockclipboard: false,
        faceabsenceseconds: 10, multiplefaceseconds: 3, headposeseconds: 10, maxroll: 30, maxoffset: 40,
    });
    const prepared = { grant: 'grant-a', deviceid: 'device-a', consentversion: '1', policy };
    const event = (id: string, type: string): DokimosNativeEvent => ({
        id: id.padEnd(16, '0'), type, sessionId: 'site-a:11', timestamp: 1000000, elapsedMs: 10000,
        details: { durationMs: 10000 },
    });
    const settle = async (): Promise<void> => {
        for (let i = 0; i < 12; i++) { await Promise.resolve(); }
    };

    beforeEach(async () => {
        jest.useFakeTimers();
        server = { id: 11, attemptid: 31, servertime: 1000, deadline: 4600, state: 'inprogress',
            locked: false, warningcount: 0, lockreason: '', backgroundsince: 0, policy };
        start = jest.fn().mockResolvedValue(undefined);
        pause = jest.fn().mockResolvedValue(undefined);
        write = jest.fn(async () => ({ ...server }));
        const site = mock<CoreSite>({ getId: () => 'site-a', wsAvailable: () => true, write });
        mockSingleton(CoreSites, { getRequiredCurrentSite: () => site, getCurrentSiteId: () => 'site-a' });
        mockSingleton(NgZone, { run: callback => callback() });
        jest.spyOn(Native, 'dokimosNative').mockReturnValue(mock<DokimosNativeBridge>({
            start, pauseCamera: pause, resumeCamera: jest.fn().mockResolvedValue(undefined),
            stop: jest.fn().mockResolvedValue(undefined), pendingEvents: async () => [],
            requestCameraPermission: async () => ({ granted: true }),
            subscribe: callback => {
                receive = callback;

                return () => undefined;
            },
        }));
        runtime = new DokimosExamRuntimeService();
        jest.spyOn(runtime, 'flush').mockResolvedValue(undefined);
    });

    afterEach(async () => {
        await runtime.stop();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('warns for unique face alerts and locks on the third, preserving the attempt', async () => {
        await runtime.open(31, prepared);
        receive(event('one', 'face_absent'));
        expect(runtime.status.value.message).toContain('Warning 1 of 3');
        expect(runtime.status.value.locked).toBe(false);
        receive(event('one', 'face_absent'));
        expect(runtime.status.value.warningcount).toBe(1);
        receive(event('two', 'multiple_faces'));
        expect(runtime.status.value.warningcount).toBe(2);
        receive(event('three', 'head_deviation'));
        expect(runtime.status.value.locked).toBe(true);
        expect(pause).toHaveBeenCalled();
        expect(runtime.session?.attemptid).toBe(31);
        expect(write).not.toHaveBeenCalledWith('mod_quiz_process_attempt', expect.anything());
        await expect(runtime.retryProtection()).rejects.toThrow('one-use code');
        receive(event('status-after-lock', 'status'));
        expect(runtime.status.value.locked).toBe(true);
    });

    it('does not count camera errors or background face observations as face strikes', async () => {
        await runtime.open(31, prepared);
        receive(event('camera', 'camera_error'));
        receive(event('away', 'app_backgrounded'));
        receive(event('hidden-face', 'face_absent'));
        await settle();
        expect(runtime.status.value.warningcount).toBe(0);
        expect(write).toHaveBeenCalledWith('local_dokimos_set_presence', { attemptid: 31, foreground: false });
    });

    it('locks after five minutes without a successful server check, even in the foreground', async () => {
        await runtime.open(31, prepared);
        jest.advanceTimersByTime(299000);
        expect(runtime.status.value.locked).toBe(false);
        jest.advanceTimersByTime(1000);
        expect(runtime.status.value.locked).toBe(true);
        expect(runtime.session?.attemptid).toBe(31);
    });

    it('does not extend an absence when background requests keep succeeding', async () => {
        await runtime.open(31, prepared);
        receive(event('away', 'app_backgrounded'));
        await settle();
        jest.advanceTimersByTime(200000);
        receive(event('still-away', 'app_backgrounded'));
        await settle();
        jest.advanceTimersByTime(100000);
        expect(runtime.status.value.locked).toBe(true);
    });

    it('keeps a server-locked attempt visible without starting its camera', async () => {
        server.locked = true;
        server.lockreason = 'face_anomalies';
        server.warningcount = 3;
        await runtime.open(31, prepared);
        expect(start).not.toHaveBeenCalled();
        expect(runtime.status.value.active).toBe(true);
        expect(runtime.status.value.locked).toBe(true);
        expect(runtime.status.value.message).toContain('three face-detection alerts');
    });

    it('requires a successful server redemption and fresh device protection to resume', async () => {
        server.locked = true;
        server.warningcount = 3;
        await runtime.open(31, prepared);
        server = { ...server, locked: false, warningcount: 0 };
        await runtime.unlock('single-use-code');
        expect(write).toHaveBeenCalledWith('local_dokimos_redeem_unlock', { sessionid: 11, token: 'single-use-code' });
        expect(runtime.status.value.locked).toBe(false);
        expect(runtime.status.value.protectionLost).toBe(true);
        expect(runtime.status.value.warningcount).toBe(0);
        await runtime.retryProtection();
        expect(start).toHaveBeenCalledTimes(1);
        expect(runtime.status.value.protectionLost).toBe(false);
    });

    it('leaves the attempt locked when a code is rejected', async () => {
        server.locked = true;
        await runtime.open(31, prepared);
        write.mockRejectedValueOnce(new Error('Invalid or used code'));
        await expect(runtime.unlock('old-code')).rejects.toThrow('Invalid or used code');
        expect(runtime.status.value.locked).toBe(true);
        expect(start).not.toHaveBeenCalled();
    });

    it('does not let camera status bypass a failed foreground server verification', async () => {
        await runtime.open(31, prepared);
        receive(event('away', 'app_backgrounded'));
        await settle();
        write.mockRejectedValue(new Error('offline'));
        receive(event('back', 'app_resumed'));
        await settle();
        receive(event('camera-back', 'status'));
        expect(runtime.status.value.protectionLost).toBe(true);
        await expect(runtime.retryProtection()).rejects.toThrow('Reconnect');
        expect(runtime.status.value.protectionLost).toBe(true);
    });

    it('honors a server-granted accommodation instead of creating a local-only timeout lock', async () => {
        server.policy = { ...policy, exempt: true };
        await runtime.open(31, prepared);
        receive(event('away', 'app_backgrounded'));
        await settle();
        jest.advanceTimersByTime(360000);
        expect(runtime.status.value.locked).toBe(false);
    });

    it('starts a new absence window after a teacher unlock instead of immediately relocking', async () => {
        await runtime.open(31, prepared);
        receive(event('away', 'app_backgrounded'));
        await settle();
        jest.advanceTimersByTime(301000);
        server.locked = true;
        server.lockreason = 'background_timeout';
        await runtime.open(31, prepared);
        server = { ...server, locked: false, warningcount: 0 };
        await runtime.open(31, prepared);
        jest.advanceTimersByTime(1000);
        expect(runtime.status.value.locked).toBe(false);
    });

    it('pauses the camera once per lock rather than creating a camera-event upload loop', async () => {
        await runtime.open(31, prepared);
        receive(event('one', 'face_absent'));
        receive(event('two', 'multiple_faces'));
        receive(event('three', 'head_deviation'));
        server.locked = true;
        server.warningcount = 3;
        await runtime.open(31, prepared);
        await runtime.open(31, prepared);
        expect(pause).toHaveBeenCalledTimes(1);
    });
});
