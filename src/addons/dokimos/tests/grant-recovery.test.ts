// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { mock, mockSingleton } from '@/testing/utils';
import { CoreSites } from '@services/sites';
import { CoreSite } from '@classes/sites/site';
import { DokimosExamRuntimeService, DokimosPreparedExam } from '../services/exam-runtime';
import { DokimosPolicy } from '../services/api';
import { DokimosNativeBridge } from '../services/native';
import * as Native from '../services/native';

const policy = mock<DokimosPolicy>({ quizid: 2, enabled: true, consentversion: '1' });
const existing: DokimosPreparedExam = { grant: 'old-grant', deviceid: 'device-identifier', consentversion: '1', policy };
const key = 'dokimos:site-a:grant:2';

describe('grant expiry and interrupted-attempt recovery', () => {
    let runtime: DokimosExamRuntimeService;
    let records: Map<string, string>;
    let write: jest.Mock;
    let read: jest.Mock;
    let remove: jest.Mock;

    beforeEach(() => {
        records = new Map([['dokimos:device', existing.deviceid], [key, JSON.stringify(existing)]]);
        write = jest.fn();
        read = jest.fn().mockResolvedValue({ attempts: [], warnings: [] });
        remove = jest.fn();
        const site = mock<CoreSite>({
            getId: () => 'site-a', getUserId: () => 42, wsAvailable: () => false, write, read,
        });
        mockSingleton(CoreSites, { getRequiredCurrentSite: () => site, getCurrentSiteId: () => 'site-a' });
        jest.spyOn(Native, 'dokimosNative').mockReturnValue(mock<DokimosNativeBridge>({
            secureGet: async name => records.get(name) ?? null,
            secureSet: async (name, value) => { records.set(name, value); },
            secureRemove: remove,
        }));
        runtime = new DokimosExamRuntimeService();
    });

    afterEach(() => jest.restoreAllMocks());

    it('rotates an explicitly rejected unused grant only after a fresh terminal-attempt check', async () => {
        write.mockRejectedValueOnce({ errorcode: 'invalidgrant' }).mockResolvedValueOnce({ grant: 'new-grant' });
        read.mockResolvedValue({ attempts: [{ state: 'finished' }, { state: 'abandoned' }], warnings: [] });
        expect((await runtime.prepare(2, policy)).grant).toBe('new-grant');
        expect(read).toHaveBeenCalledWith('mod_quiz_get_user_attempts', {
            quizid: 2, userid: 42, status: 'all', includepreviews: false,
        }, { getFromCache: false, saveToCache: false, emergencyCache: false });
        expect(write.mock.calls[0][1].grant).toBe('old-grant');
        expect(write.mock.calls[1][1].grant).toBe('');
        expect(JSON.parse(records.get(key) ?? '{}').grant).toBe('new-grant');
        expect(remove).not.toHaveBeenCalled();
    });

    it.each(['inprogress', 'overdue', 'unknown'])('preserves a rejected grant while an attempt is %s', async state => {
        write.mockRejectedValue({ errorcode: 'invalidgrant' });
        read.mockResolvedValue({ attempts: [{ state }], warnings: [] });
        await expect(runtime.prepare(2, policy)).rejects.toThrow('unfinished attempt');
        expect(write).toHaveBeenCalledTimes(1);
        expect(records.get(key)).toBe(JSON.stringify(existing));
        expect(remove).not.toHaveBeenCalled();
    });

    it.each(['invalidtoken', 'nopermission', 'ratelimited', 'networkerror'])('does not rotate a grant on %s', async errorcode => {
        const error = { errorcode };
        write.mockRejectedValue(error);
        await expect(runtime.prepare(2, policy)).rejects.toBe(error);
        expect(read).not.toHaveBeenCalled();
        expect(write).toHaveBeenCalledTimes(1);
        expect(records.get(key)).toBe(JSON.stringify(existing));
    });

    it('preserves the old grant when renewal fails after the terminal-attempt check', async () => {
        const networkError = new Error('Network disconnected');
        write.mockRejectedValueOnce({ errorcode: 'invalidgrant' }).mockRejectedValueOnce(networkError);
        await expect(runtime.prepare(2, policy)).rejects.toBe(networkError);
        expect(records.get(key)).toBe(JSON.stringify(existing));
        expect(remove).not.toHaveBeenCalled();
    });

    it('does not replace a grant when the attempt check fails or reports warnings', async () => {
        write.mockRejectedValue({ errorcode: 'invalidgrant' });
        read.mockResolvedValue({ attempts: [], warnings: [{ warningcode: 'incomplete' }] });
        await expect(runtime.prepare(2, policy)).rejects.toThrow('unfinished attempt');
        expect(write).toHaveBeenCalledTimes(1);
        expect(records.get(key)).toBe(JSON.stringify(existing));
    });

    it('sends a definitively invalid new-attempt grant back to preflight without silent renewal', async () => {
        write.mockRejectedValue({ errorcode: 'invalidgrant' });
        expect(await runtime.preparedForNewAttempt(2, policy)).toBeUndefined();
        expect(write).toHaveBeenCalledTimes(1);
        expect(read).not.toHaveBeenCalled();
        expect(records.get(key)).toBe(JSON.stringify(existing));
    });

    it('fails closed on a network error when validating a new attempt', async () => {
        const error = new Error('Server unreachable');
        write.mockRejectedValue(error);
        await expect(runtime.preparedForNewAttempt(2, policy)).rejects.toBe(error);
        expect(records.get(key)).toBe(JSON.stringify(existing));
    });

    it('restores an existing attempt grant without client-clock expiry or a policy-version rewrite', async () => {
        const clock = jest.spyOn(Date, 'now').mockReturnValue(9999999999999);
        expect(await runtime.prepared(2)).toEqual(existing);
        expect(write).not.toHaveBeenCalled();
        clock.mockRestore();
    });

    it('preserves an existing attempt consent snapshot when a newer policy requires preflight for the next attempt', async () => {
        const updatedPolicy = { ...policy, consentversion: '2' };
        expect(await runtime.preparedForNewAttempt(2, updatedPolicy)).toBeUndefined();
        const resumed = await runtime.prepared(2);
        expect(resumed?.consentversion).toBe('1');
        expect(resumed?.policy.consentversion).toBe('1');
        expect(write).not.toHaveBeenCalled();
        expect(records.get(key)).toBe(JSON.stringify(existing));
    });
});
