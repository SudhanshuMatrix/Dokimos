// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DokimosBrowserStorage } from '../../src/addons/dokimos/services/browser-storage.ts';

test('browser storage retries a failed database open and key initialization', async () => {
    const original = globalThis.indexedDB;
    let opens = 0;
    globalThis.indexedDB = {
        open() {
            opens++;
            const request = {};
            queueMicrotask(() => request.onerror());
            return request;
        },
    };
    try {
        const storage = new DokimosBrowserStorage();
        await assert.rejects(storage.ready(), /storage is unavailable/);
        await assert.rejects(storage.ready(), /storage is unavailable/);
        assert.equal(opens, 2, 'A failed cached initialization must not disable every later retry');
    } finally {
        if (original === undefined) delete globalThis.indexedDB;
        else globalThis.indexedDB = original;
    }
});

test('browser key creation retries a failed transaction without rotating an existing key', async () => {
    const original = globalThis.indexedDB;
    let transactions = 0;
    let opens = 0;
    globalThis.indexedDB = {
        open() {
            opens++;
            const database = {
                close() {},
                transaction() {
                    transactions++;
                    const transaction = { objectStore: () => ({ get: () => ({}) }) };
                    queueMicrotask(() => transaction.onerror());
                    return transaction;
                },
            };
            const request = { result: database };
            queueMicrotask(() => request.onsuccess());
            return request;
        },
    };
    try {
        const storage = new DokimosBrowserStorage();
        await assert.rejects(storage.ready(), /key is unavailable/);
        await assert.rejects(storage.ready(), /key is unavailable/);
        assert.equal(opens, 1);
        assert.equal(transactions, 2);
    } finally {
        if (original === undefined) delete globalThis.indexedDB;
        else globalThis.indexedDB = original;
    }
});
