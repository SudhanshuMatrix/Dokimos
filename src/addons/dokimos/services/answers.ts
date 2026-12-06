// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { CoreSites } from '@services/sites';
import { makeSingleton } from '@singletons';
import { DokimosEncryptedJournal } from '../classes/encrypted-journal';
import { dokimosNative, dokimosStorageKey } from './native';

/** Keystore-backed pending answer storage. Browsers never silently fall back to localStorage. */
@Injectable({ providedIn: 'root' })
export class DokimosAnswersService {

    readonly status = new BehaviorSubject('Ready to save');
    private journals = new Map<string, DokimosEncryptedJournal>();

    journal(attemptId: number, siteId = CoreSites.getCurrentSiteId()): DokimosEncryptedJournal | undefined {
        const native = dokimosNative();
        if (!native) {
            return undefined;
        }
        const key = dokimosStorageKey(siteId, 'answers', attemptId);
        let journal = this.journals.get(key);
        if (!journal) {
            journal = new DokimosEncryptedJournal({
                get: entry => native.secureGet(entry),
                set: (entry, value) => native.secureSet(entry, value),
                remove: entry => native.secureRemove(entry),
            }, key);
            this.journals.set(key, journal);
        }

        return journal;
    }

}

export const DokimosAnswers = makeSingleton(DokimosAnswersService);
