// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Injectable } from '@angular/core';
import { AddonModQuizAccessRuleHandler } from '@addons/mod/quiz/services/access-rules-delegate';
import { AddonModQuizQuizWSData } from '@addons/mod/quiz/services/quiz';
import { CoreMainMenuHandler, CoreMainMenuPageNavHandlerData } from '@features/mainmenu/services/mainmenu-delegate';
import { makeSingleton } from '@singletons';
import { DokimosExamRuntime } from './exam-runtime';

/** The examination list is the primary destination after Moodle authentication. */
@Injectable({ providedIn: 'root' })
export class DokimosMainMenuHandlerService implements CoreMainMenuHandler {

    name = 'AddonDokimos';
    priority = 2000;

    async isEnabled(): Promise<boolean> {
        return true;
    }

    getDisplayData(): CoreMainMenuPageNavHandlerData {
        return { icon: 'fas-clipboard-check', title: 'addon.dokimos.examinations', page: 'examinations' };
    }

}

/** Explicit support for our backend access rule; grants still require server validation. */
@Injectable({ providedIn: 'root' })
export class DokimosAccessHandlerService implements AddonModQuizAccessRuleHandler {

    name = 'AddonDokimosAccess';
    ruleName = 'quizaccess_dokimos';

    async isEnabled(): Promise<boolean> {
        return true;
    }

    isPreflightCheckRequired(): boolean {
        return false;
    }

    async getFixedPreflightData(quiz: AddonModQuizQuizWSData, preflightData: Record<string, string>): Promise<void> {
        const prepared = await DokimosExamRuntime.prepared(quiz.id);
        if (prepared) {
            preflightData.dokimosgrant = prepared.grant;
        }
    }

}

export const DokimosMainMenuHandler = makeSingleton(DokimosMainMenuHandlerService);
export const DokimosAccessHandler = makeSingleton(DokimosAccessHandlerService);
