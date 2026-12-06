// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { mock, mockSingleton } from '@/testing/utils';
import { CoreFileUploaderProvider } from '@features/fileuploader/services/fileuploader';
import { Camera, NgZone } from '@singletons';
import { BehaviorSubject } from 'rxjs';
import { DokimosExamRuntime, DokimosRuntimeStatus } from '../services/exam-runtime';
import { DokimosPolicy, DokimosSession } from '../services/api';
import { DokimosNativeBridge } from '../services/native';
import * as Native from '../services/native';

describe('answer photograph camera handoff', () => {
    let capture: jest.Mock;
    let pause: jest.Mock;
    let resume: jest.Mock;
    let status: BehaviorSubject<DokimosRuntimeStatus>;

    beforeEach(() => {
        capture = jest.fn().mockResolvedValue('file:///private/answer.jpg');
        pause = jest.fn().mockResolvedValue(undefined);
        resume = jest.fn().mockResolvedValue(undefined);
        status = new BehaviorSubject<DokimosRuntimeStatus>({ active: true, message: 'Active', pending: 0 });
        const session = mock<DokimosSession>({
            id: 1, policy: mock<DokimosPolicy>({ requirecamera: true, exempt: false }),
        });
        mockSingleton(Camera, { getPicture: capture });
        mockSingleton(NgZone, { run: callback => callback() });
        mockSingleton(DokimosExamRuntime, { session, status });
        jest.spyOn(Native, 'dokimosNative').mockReturnValue(mock<DokimosNativeBridge>({
            pauseCamera: pause, resumeCamera: resume,
        }));
    });

    afterEach(() => jest.restoreAllMocks());

    it('releases monitoring before capturing and resumes it after a photograph', async () => {
        await expect(new CoreFileUploaderProvider().getPicture({})).resolves.toBe('file:///private/answer.jpg');
        expect(pause.mock.invocationCallOrder[0]).toBeLessThan(capture.mock.invocationCallOrder[0]);
        expect(capture.mock.invocationCallOrder[0]).toBeLessThan(resume.mock.invocationCallOrder[0]);
    });

    it('keeps the captured answer when monitoring cannot resume and blocks further editing', async () => {
        resume.mockRejectedValue(new Error('Camera unavailable'));
        await expect(new CoreFileUploaderProvider().getPicture({})).resolves.toBe('file:///private/answer.jpg');
        expect(status.value.protectionLost).toBe(true);
        expect(status.value.message).toContain('Retry protection');
    });

    it('preserves cancellation while still attempting to resume monitoring', async () => {
        const cancelled = new Error('User cancelled capture');
        capture.mockRejectedValue(cancelled);
        resume.mockRejectedValue(new Error('Camera unavailable'));
        await expect(new CoreFileUploaderProvider().getPicture({})).rejects.toBe(cancelled);
        expect(resume).toHaveBeenCalledTimes(1);
        expect(status.value.protectionLost).toBe(true);
    });
});
