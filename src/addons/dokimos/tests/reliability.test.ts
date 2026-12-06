// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { DokimosServerClock, dokimosRetryDelay } from '../classes/server-clock';
import { DokimosEncryptedJournal, DokimosEncryptedStore, restoreDokimosAnswers } from '../classes/encrypted-journal';

/**
 * Create an isolated store boundary for journal and sensitive-cache tests.
 *
 * @returns Store adapter with per-test records.
 */
function encryptedStore(): DokimosEncryptedStore {
    const records = new Map<string, string>();

    return {
        get: async key => records.get(key) ?? null,
        set: async (key, value) => { records.set(key, value); },
        remove: async key => { records.delete(key); },
    };
}

describe('server-authoritative examination timer', () => {
    it('expires using monotonic elapsed time even when the device wall clock is changed', () => {
        let time = 0;
        const clock = new DokimosServerClock(() => time);
        clock.synchronize(1000, 1060);
        const wallClock = jest.spyOn(Date, 'now').mockReturnValue(-999999999);
        time = 61000;
        expect(clock.remaining()).toBe(0);
        wallClock.mockRestore();
    });

    it('accounts for request latency without granting extra time', () => {
        let time = 0;
        const clock = new DokimosServerClock(() => time);
        const started = time;
        time = 3000;
        clock.synchronize(1000, 1060, started);
        expect(clock.remaining()).toBe(57);
    });

    it('does not turn an untimed examination into an expired one', () => {
        const clock = new DokimosServerClock(() => 10000);
        clock.synchronize(1000, 0);
        expect(clock.remaining()).toBeUndefined();
    });

    it('rejects invalid backend deadline values', () => {
        const clock = new DokimosServerClock();
        expect(() => clock.synchronize(NaN, 1)).toThrow();
        expect(() => clock.synchronize(100, -1)).toThrow();
    });

    it('backs off with a bounded randomized delay', () => {
        expect(dokimosRetryDelay(0, () => 1)).toBe(1000);
        expect(dokimosRetryDelay(3, () => 1)).toBe(8000);
        expect(dokimosRetryDelay(100, () => 1)).toBe(60000);
        expect(dokimosRetryDelay(100, () => 0)).toBe(45000);
    });
});

describe('encrypted pending-answer journal', () => {
    it('survives a new process using the same encrypted store and attempt namespace', async () => {
        const store = encryptedStore();
        const journal = new DokimosEncryptedJournal(store, 'site-a:attempt-1');
        await journal.stage(0, { answer: 'My unfinished response' });
        const recovered = new DokimosEncryptedJournal(store, 'site-a:attempt-1');
        expect((await recovered.recover(0))?.answers.answer).toBe('My unfinished response');
    });

    it('never mixes sites or attempts during recovery', async () => {
        const store = encryptedStore();
        await new DokimosEncryptedJournal(store, 'site-a:attempt-1').stage(0, { answer: 'private' });
        expect(await new DokimosEncryptedJournal(store, 'site-b:attempt-1').recover(0)).toBeUndefined();
        expect(await new DokimosEncryptedJournal(store, 'site-a:attempt-2').recover(0)).toBeUndefined();
    });

    it('preserves newer typing when an older network request is acknowledged', async () => {
        const journal = new DokimosEncryptedJournal(encryptedStore(), 'attempt');
        const old = await journal.stage(0, { answer: 'first' });
        const latest = await journal.stage(0, { answer: 'second' });
        await journal.acknowledge(0, old.revision);
        expect((await journal.recover(0))?.revision).toBe(latest.revision);
        await journal.acknowledge(0, latest.revision);
        expect(await journal.recover(0)).toBeUndefined();
    });

    it('serializes concurrent page writes so neither draft is lost', async () => {
        const journal = new DokimosEncryptedJournal(encryptedStore(), 'attempt');
        await Promise.all([journal.stage(0, { a: 'one' }), journal.stage(1, { b: 'two' })]);
        expect((await journal.recover(0))?.answers.a).toBe('one');
        expect((await journal.recover(1))?.answers.b).toBe('two');
    });

    it('surfaces encryption/storage failure and permits a later retry', async () => {
        const store = encryptedStore();
        const write = jest.spyOn(store, 'set').mockRejectedValueOnce(new Error('Keystore unavailable'));
        const journal = new DokimosEncryptedJournal(store, 'attempt');
        await expect(journal.stage(0, { a: 'first' })).rejects.toThrow('Keystore unavailable');
        await journal.stage(0, { a: 'retry' });
        expect((await journal.recover(0))?.answers.a).toBe('retry');
        expect(write).toHaveBeenCalledTimes(2);
    });

    it('only removes all pending answers after explicit final confirmation', async () => {
        const journal = new DokimosEncryptedJournal(encryptedStore(), 'attempt');
        await journal.stage(0, { a: 'one' });
        await journal.stage(1, { b: 'two' });
        await journal.clear();
        expect(await journal.recover(0)).toBeUndefined();
        expect(await journal.recover(1)).toBeUndefined();
    });

    it('restores values without replaying stale sequence tokens or local attachment IDs', async () => {
        const form = document.createElement('form');
        form.innerHTML = '<input name="q:answer" value="server"><input type="hidden" name="q:sequencecheck" value="8">' +
            '<input type="file" name="upload"><input type="checkbox" name="check">';
        await restoreDokimosAnswers(form, {
            'q:answer': 'draft', 'q:sequencecheck': '2', 'upload': '/private/file.jpg', 'check': true,
        });
        expect((form.elements.namedItem('q:answer') as HTMLInputElement).value).toBe('draft');
        expect((form.elements.namedItem('q:sequencecheck') as HTMLInputElement).value).toBe('8');
        expect((form.elements.namedItem('upload') as HTMLInputElement).value).toBe('');
        expect((form.elements.namedItem('check') as HTMLInputElement).checked).toBe(true);
    });
});

describe('sensitive Moodle examination cache', () => {
    it('stores only an opaque SQL marker and decrypts for the authenticated site', async () => {
        const store = encryptedStore();
        const { DokimosSensitiveCache } = await import('../classes/sensitive-cache');
        const cache = new DokimosSensitiveCache(store, 'site-a');
        const sealed = await cache.seal({
            id: 'abc', key: 'mmaModQuiz:attemptData:1', data: '{"answer":"private"}', expirationTime: 1,
        });
        expect(sealed.data).not.toContain('private');
        expect((await cache.open(sealed)).data).toContain('private');
        await expect(new DokimosSensitiveCache(store, 'site-b').open(sealed)).rejects.toThrow();
        await cache.remove(sealed);
        await expect(cache.open(sealed)).rejects.toThrow();
    });

    it('never falls back to plaintext when Android encryption fails', async () => {
        const store = encryptedStore();
        jest.spyOn(store, 'set').mockRejectedValue(new Error('Keystore failure'));
        const { DokimosSensitiveCache } = await import('../classes/sensitive-cache');
        const cache = new DokimosSensitiveCache(store, 'site-a');
        await expect(cache.seal({ id: 'abc', key: 'mmaModQuiz:attemptData:1', data: 'private', expirationTime: 1 }))
            .rejects.toThrow('Keystore failure');
    });
});

describe('authentication transport boundary', () => {
    it('accepts HTTPS institutions and explicit local development only', async () => {
        const { assertDokimosSiteUrl } = await import('../classes/site-url');
        expect(() => assertDokimosSiteUrl('https://exams.example.edu')).not.toThrow();
        expect(() => assertDokimosSiteUrl('http://localhost:8080')).not.toThrow();
        expect(() => assertDokimosSiteUrl('http://exams.example.edu')).toThrow('HTTPS');
        expect(() => assertDokimosSiteUrl('http://localhost.example.edu')).toThrow('HTTPS');
        expect(() => assertDokimosSiteUrl('https://name:secret@exams.example.edu')).toThrow('HTTPS');
        expect(() => assertDokimosSiteUrl('file:///private/exam')).toThrow('HTTPS');
    });
});
