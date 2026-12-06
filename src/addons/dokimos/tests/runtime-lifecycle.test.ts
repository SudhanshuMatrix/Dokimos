// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { mock, mockSingleton } from '@/testing/utils';
import { CoreSite } from '@classes/sites/site';
import { CoreSites } from '@services/sites';
import { NgZone } from '@singletons';
import { DokimosPolicy, DokimosSession } from '../services/api';
import { DokimosExamRuntimeService, DokimosPreparedExam } from '../services/exam-runtime';
import { DokimosNativeBridge } from '../services/native';
import * as Native from '../services/native';

describe('runtime finalization ownership across account and session changes', () => {
    let runtime: DokimosExamRuntimeService;
    let currentSite: CoreSite;
    let siteA: CoreSite;
    let siteB: CoreSite;
    let finishA: jest.Mock;
    let stopNative: jest.Mock;
    let remove: jest.Mock;
    const policy = mock<DokimosPolicy>({
        quizid: 2, enabled: true, requirecamera: false, exempt: false, securewindow: true, blockclipboard: false,
        faceabsenceseconds: 10, multiplefaceseconds: 3, headposeseconds: 10, maxroll: 30, maxoffset: 40,
    });
    const prepared: DokimosPreparedExam = { grant: 'grant-a', deviceid: 'device-a', consentversion: '1', policy };
    const sessionA = mock<DokimosSession>({ id: 11, attemptid: 31, servertime: 1000, deadline: 1060, policy });
    const sessionB = mock<DokimosSession>({ id: 12, attemptid: 32, servertime: 1000, deadline: 1060, policy });

    beforeEach(async () => {
        jest.useFakeTimers();
        stopNative = jest.fn().mockResolvedValue(undefined);
        remove = jest.fn().mockResolvedValue(undefined);
        finishA = jest.fn().mockResolvedValue(undefined);
        siteA = mock<CoreSite>({
            getId: () => 'site-a', wsAvailable: () => true,
            write: jest.fn((method: string) => method === 'local_dokimos_finish_session' ? finishA() : Promise.resolve(sessionA)),
        });
        siteB = mock<CoreSite>({
            getId: () => 'site-b', wsAvailable: () => true, write: jest.fn().mockResolvedValue(sessionB),
        });
        currentSite = siteA;
        mockSingleton(CoreSites, {
            getRequiredCurrentSite: () => currentSite,
            getCurrentSiteId: () => currentSite.getId(),
        });
        mockSingleton(NgZone, { run: callback => callback() });
        jest.spyOn(Native, 'dokimosNative').mockReturnValue(mock<DokimosNativeBridge>({
            start: jest.fn().mockResolvedValue(undefined),
            stop: stopNative,
            subscribe: () => () => undefined,
            pendingEvents: async () => [],
            secureRemove: remove,
        }));
        runtime = new DokimosExamRuntimeService();
        jest.spyOn(runtime, 'flush').mockResolvedValue(undefined);
        await runtime.open(31, prepared);
        stopNative.mockClear();
    });

    afterEach(async () => {
        await runtime.stop();
        jest.useRealTimers();
    });

    it.each(['accepted', 'failed'])('preserves a new session when an older finish request is %s', async result => {
        let settle!: () => void;
        let fail!: (reason: Error) => void;
        let started!: () => void;
        const finishing = new Promise<void>(resolve => { started = resolve; });
        finishA.mockImplementation(() => {
            started();

            return new Promise<void>((resolve, reject) => { settle = resolve; fail = reject; });
        });
        const finalized = runtime.finish(2, sessionA).catch(error => error);
        await finishing;
        currentSite = siteB;
        await runtime.open(32, { ...prepared, grant: 'grant-b' });
        const stopsBeforeResponse = stopNative.mock.calls.length;
        if (result === 'accepted') {
            settle();
        } else {
            fail(new Error('Old account response failed'));
        }
        await finalized;

        expect(runtime.session).toBe(sessionB);
        expect(runtime.status.value.active).toBe(true);
        expect(stopNative).toHaveBeenCalledTimes(stopsBeforeResponse);
        expect(remove).not.toHaveBeenCalled();
        expect(siteA.write).toHaveBeenCalledWith('local_dokimos_finish_session', { sessionid: 11 });
        expect(siteB.write).not.toHaveBeenCalledWith('local_dokimos_finish_session', expect.anything());
    });

    it('still removes the grant and stops the camera when finishing the session it owns', async () => {
        await runtime.finish(2, sessionA);

        expect(remove).toHaveBeenCalledWith('dokimos:site-a:grant:2');
        expect(stopNative).toHaveBeenCalledTimes(1);
        expect(runtime.session).toBeUndefined();
        expect(runtime.status.value.active).toBe(false);
    });
});
