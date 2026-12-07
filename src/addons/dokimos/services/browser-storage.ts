// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

type CipherRecord = { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };

/** Browser recovery encryption. The browser profile holds both the non-exportable key and ciphertext. */
export class DokimosBrowserStorage {

    private database?: Promise<IDBDatabase>;
    private encryptionKey?: Promise<CryptoKey>;

    /** Open private origin storage; failures must not silently fall back to plaintext. */
    private open(): Promise<IDBDatabase> {
        this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
            let failed = false;
            const request = indexedDB.open('dokimos-browser-protection', 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore('keys');
                request.result.createObjectStore('records');
            };
            request.onerror = () => {
                failed = true;
                reject(new Error('Browser encrypted storage is unavailable.'));
            };
            request.onblocked = () => {
                failed = true;
                reject(new Error('Close other Dokimos tabs before updating local storage.'));
            };
            request.onsuccess = () => {
                if (failed) {
                    request.result.close();

                    return;
                }
                request.result.onversionchange = () => {
                    request.result.close();
                    this.database = undefined;
                    this.encryptionKey = undefined;
                };
                resolve(request.result);
            };
        }).catch(error => {
            this.database = undefined;
            this.encryptionKey = undefined;
            throw error;
        });

        return this.database;
    }

    /** Serialize key creation through an IndexedDB write transaction, including across tabs. */
    ready(): Promise<CryptoKey> {
        this.encryptionKey ??= (async () => {
            const database = await this.open();
            const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

            return new Promise<CryptoKey>((resolve, reject) => {
                const transaction = database.transaction('keys', 'readwrite');
                const store = transaction.objectStore('keys');
                const request = store.get('aes-gcm-v1');
                let selected: CryptoKey | undefined;
                request.onsuccess = () => {
                    selected = request.result ?? candidate;
                    if (!request.result) { store.put(candidate, 'aes-gcm-v1'); }
                };
                transaction.onerror = transaction.onabort = () => reject(new Error('Browser encryption key is unavailable.'));
                transaction.oncomplete = () => {
                    if (selected?.type !== 'secret' || selected.extractable || selected.algorithm.name !== 'AES-GCM') {
                        reject(new Error('Browser encryption key is invalid.'));

                        return;
                    }
                    resolve(selected);
                };
            });
        })().catch(error => {
            this.encryptionKey = undefined;
            throw error;
        });

        return this.encryptionKey;
    }

    /** Read one encrypted recovery record. */
    async get(key: string): Promise<string | null> {
        const database = await this.open();
        const record = await new Promise<CipherRecord | undefined>((resolve, reject) => {
            const request = database.transaction('records').objectStore('records').get(key);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(new Error('Unable to read browser recovery storage.'));
        });
        if (!record) { return null; }
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv,
            additionalData: new TextEncoder().encode(key) }, await this.ready(), record.ciphertext);

        return new TextDecoder().decode(plain);
    }

    /** Encrypt before opening the write transaction; never persist plaintext examination data. */
    async set(key: string, value: string): Promise<void> {
        if (!key || key.length > 1024 || value.length > 8 * 1024 * 1024) {
            throw new Error('Browser recovery record exceeds its supported size.');
        }
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv,
            additionalData: new TextEncoder().encode(key) }, await this.ready(), new TextEncoder().encode(value));
        const database = await this.open();
        await new Promise<void>((resolve, reject) => {
            const transaction = database.transaction('records', 'readwrite');
            transaction.objectStore('records').put({ iv, ciphertext }, key);
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(new Error('Unable to save encrypted browser recovery data.'));
        });
    }

    /** List record identifiers for event acknowledgement and account cleanup. */
    async keys(prefix: string): Promise<string[]> {
        const database = await this.open();

        return new Promise((resolve, reject) => {
            const request = database.transaction('records').objectStore('records')
                .getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
            request.onsuccess = () => resolve(request.result.filter((key): key is string => typeof key === 'string'));
            request.onerror = () => reject(new Error('Unable to read browser recovery index.'));
        });
    }

    /** Delete only explicitly acknowledged or account-scoped records. */
    async remove(keys: string[]): Promise<void> {
        if (!keys.length) { return; }
        const database = await this.open();
        await new Promise<void>((resolve, reject) => {
            const transaction = database.transaction('records', 'readwrite');
            keys.forEach(key => transaction.objectStore('records').delete(key));
            transaction.oncomplete = () => resolve();
            transaction.onerror = transaction.onabort = () => reject(new Error('Unable to erase browser recovery data.'));
        });
    }

}
