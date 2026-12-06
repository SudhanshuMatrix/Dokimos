// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { CoreSiteWSCacheRecord } from '@services/database/sites';
import { DokimosEncryptedStore } from './encrypted-journal';

/** SQL contains only an opaque pointer for examination content; its payload is held by Android Keystore storage. */
export class DokimosSensitiveCache {

    private static readonly MARKER = 'dokimos-encrypted-cache-v1';

    constructor(private readonly store: DokimosEncryptedStore, private readonly siteId: string) {}

    /**
     * Whether a Moodle cache record can contain examination questions, answers or grades.
     *
     * @param entry
     */
    protects(entry: CoreSiteWSCacheRecord): boolean {
        return entry.component === 'mmaModQuiz' || !!entry.key?.startsWith('mmaModQuiz:') ||
            !!entry.key?.startsWith('dokimos:');
    }

    /**
     * Encrypt before the SQL write. A failed encryption must not write cleartext as a fallback.
     *
     * @param entry
     */
    async seal(entry: CoreSiteWSCacheRecord): Promise<CoreSiteWSCacheRecord> {
        if (!this.protects(entry)) {
            return entry;
        }
        await this.store.set(this.key(entry.id), entry.data);

        return { ...entry, data: DokimosSensitiveCache.MARKER };
    }

    /**
     * Missing/corrupt ciphertext is a cache miss, so the caller must fetch the authenticated server again.
     *
     * @param entry
     */
    async open(entry: CoreSiteWSCacheRecord): Promise<CoreSiteWSCacheRecord> {
        if (entry.data !== DokimosSensitiveCache.MARKER) {
            return entry;
        }
        const data = await this.store.get(this.key(entry.id));
        if (data === null) {
            throw new Error('Encrypted examination cache is unavailable.');
        }

        return { ...entry, data };
    }

    /**
     * Delete ciphertext when Moodle removes a question cache or institution account.
     *
     * @param entry
     */
    async remove(entry: CoreSiteWSCacheRecord): Promise<void> {
        if (entry.data === DokimosSensitiveCache.MARKER || this.protects(entry)) {
            await this.store.remove(this.key(entry.id));
        }
    }

    private key(id: string): string {
        return `dokimos:${this.siteId}:wscache:${id}`;
    }

}
