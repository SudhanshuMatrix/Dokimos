// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { ChangeDetectorRef, ElementRef, Injector, runInInjectionContext } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { mock, mockSingleton } from '@/testing/utils';
import { CoreIonLoadingElement } from '@classes/ion-loading';
import AddonModQuizPlayerPage from '@addons/mod/quiz/pages/player/player';
import { AddonModQuizAutoSave } from '@addons/mod/quiz/classes/auto-save';
import { AddonModQuizAttemptStates } from '@addons/mod/quiz/constants';
import {
    AddonModQuiz,
    AddonModQuizAttemptWSData,
    AddonModQuizGetQuizAccessInformationWSResponse,
    AddonModQuizQuizWSData,
} from '@addons/mod/quiz/services/quiz';
import { AddonModQuizHelper } from '@addons/mod/quiz/services/quiz-helper';
import { CoreQuestionQuestionForView } from '@features/question/services/question';
import { CoreAlerts } from '@services/overlays/alerts';
import { CoreLoadings } from '@services/overlays/loadings';
import { CoreDirectivesRegistry } from '@static/directives-registry';
import { CoreWait } from '@static/wait';
import { DokimosApi, DokimosPolicy } from '../services/api';
import { DokimosAnswers } from '../services/answers';
import { DokimosExamRuntime, DokimosPreparedExam } from '../services/exam-runtime';
import { DokimosEncryptedJournal } from '../classes/encrypted-journal';

/** Exercise the real player lifecycle while replacing question transport and rendering. */
class PlayerHarness extends AddonModQuizPlayerPage {

    recovery?: Promise<void>;
    recoveryStates: { page: number; loaded: boolean }[] = [];

    constructor() {
        super();
        this.quiz = mock<AddonModQuizQuizWSData>({ id: 2, coursemodule: 8 });
        this.quizAccessInfo = mock<AddonModQuizGetQuizAccessInformationWSResponse>({
            activerulenames: ['quizaccess_dokimos'],
        });
        this.quizDataLoaded = true;
        this.newAttempt = true;
        this.autoSave = mock<AddonModQuizAutoSave>({ stopCheckChangesProcess: () => undefined });
        Object.defineProperty(this, 'content', { value: () => ({ scrollToTop: jest.fn() }) });
    }

    /** @inheritdoc */
    protected async loadPage(page: number): Promise<void> {
        if (!this.attempt) { throw new Error('A confirmed attempt is required before loading questions.'); }
        this.attempt.currentpage = page;
        this.questions = [mock<CoreQuestionQuestionForView>({ slot: 1 })];
        this.showSummary = false;
    }

    /** @inheritdoc */
    protected async loadAttemptSummary(): Promise<void> { return; }

    /** @inheritdoc */
    protected initTimer(): void { return; }

    /** @inheritdoc */
    protected async processAttempt(): Promise<void> { return; }

    /** @inheritdoc */
    protected restoreLocalDraft(page: number): Promise<void> {
        this.recoveryStates.push({ page, loaded: this.loaded });
        this.recovery = super.restoreLocalDraft(page);

        return this.recovery;
    }

}

describe('protected quiz player startup and successful-load recovery', () => {
    let player: PlayerHarness;
    let attempt: AddonModQuizAttemptWSData;
    let open: jest.Mock;
    let createAttempt: jest.Mock;
    let recover: jest.Mock;
    let policyRead: jest.Mock;
    let form: HTMLFormElement;
    let answer: HTMLInputElement;
    let sequence: HTMLInputElement;
    const policy = mock<DokimosPolicy>({ quizid: 2, enabled: true, consentversion: '1' });
    const prepared: DokimosPreparedExam = { grant: 'grant-1', deviceid: 'device-1', consentversion: '1', policy };

    beforeEach(() => {
        attempt = mock<AddonModQuizAttemptWSData>({ id: 31, currentpage: 0, state: AddonModQuizAttemptStates.IN_PROGRESS });
        open = jest.fn().mockResolvedValue(undefined);
        createAttempt = jest.fn().mockResolvedValue(attempt);
        recover = jest.fn().mockResolvedValue({
            page: 0, revision: 'recovery-1',
            answers: { 'q123:1_answer': 'unsynchronized response', 'q123:1_:sequencecheck': '1' },
        });
        policyRead = jest.fn().mockResolvedValue(policy);
        mockSingleton(DokimosApi, { policy: policyRead });
        mockSingleton(DokimosExamRuntime, {
            prepared: async () => prepared,
            preparedForNewAttempt: async () => prepared,
            open,
        });
        mockSingleton(AddonModQuizHelper, {
            getAndCheckPreflightData: async (quiz, access, preflight, options) => options?.attempt ?? createAttempt(),
        });
        mockSingleton(AddonModQuiz, {
            getAttemptAccessInformation: async () => ({ isfinished: false, preventnewattemptreasons: [] }),
        });
        mockSingleton(DokimosAnswers, {
            journal: () => mock<DokimosEncryptedJournal>({ recover }),
            status: new BehaviorSubject(''),
        });
        mockSingleton(CoreAlerts, { showError: async () => null, confirm: jest.fn().mockResolvedValue(undefined) });
        mockSingleton(CoreLoadings, {
            show: async () => mock<CoreIonLoadingElement>({
                dismissWithStatus: async () => undefined, dismiss: async () => undefined,
            }),
        });
        jest.spyOn(CoreWait, 'nextTick').mockResolvedValue(undefined);
        jest.spyOn(CoreDirectivesRegistry, 'waitDirectivesReady').mockResolvedValue(undefined);
        form = document.createElement('form');
        form.name = 'addon-mod_quiz-player-form';
        answer = document.createElement('input');
        answer.name = 'q123:1_answer';
        answer.value = 'server response';
        sequence = document.createElement('input');
        sequence.name = 'q123:1_:sequencecheck';
        sequence.type = 'hidden';
        sequence.value = '7';
        form.append(answer, sequence);
        document.body.append(form);
        const injector = Injector.create({
            providers: [
                { provide: ChangeDetectorRef, useValue: mock<ChangeDetectorRef>() },
                { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
            ],
        });
        player = runInInjectionContext(injector, () => new PlayerHarness());
    });

    afterEach(() => form?.remove());

    it('resumes the confirmed core attempt after native startup fails, preserving its original consent snapshot', async () => {
        const cameraError = new Error('Front camera unavailable');
        open.mockRejectedValueOnce(cameraError);
        await player.start();
        expect(createAttempt).toHaveBeenCalledTimes(1);
        expect(player.attempt).toBeUndefined();
        expect(player.questions).toHaveLength(0);
        expect(recover).not.toHaveBeenCalled();
        expect(CoreAlerts.showError).toHaveBeenCalledWith(cameraError, expect.anything());

        policyRead.mockResolvedValue({ ...policy, consentversion: '2' });
        await player.start();
        await player.recovery;

        expect(createAttempt).toHaveBeenCalledTimes(1);
        expect(player.attempt?.id).toBe(31);
        expect(DokimosExamRuntime.preparedForNewAttempt).toHaveBeenCalledTimes(1);
        expect(DokimosExamRuntime.prepared).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenLastCalledWith(31, prepared);
        expect(player.dokimosPrepared?.consentversion).toBe('1');
    });

    it('offers and restores a saved draft after a normal successful start, retaining fresh server sequence checks', async () => {
        await player.start();
        await player.recovery;

        expect(player.recoveryStates).toEqual([{ page: 0, loaded: true }]);
        expect(recover).toHaveBeenCalledWith(0);
        expect(CoreAlerts.confirm).toHaveBeenCalledTimes(1);
        expect(answer.value).toBe('unsynchronized response');
        expect(sequence.value).toBe('7');
        expect(DokimosAnswers.status.value).toBe('Recovered on-device draft · awaiting synchronization');
    });

    it('offers saved answers after a successful page change rather than waiting for a load error', async () => {
        recover.mockResolvedValueOnce(undefined);
        await player.start();
        await player.recovery;
        expect(answer.value).toBe('server response');

        await player.changePage(1);
        await player.recovery;

        expect(player.recoveryStates).toEqual([{ page: 0, loaded: true }, { page: 1, loaded: true }]);
        expect(recover).toHaveBeenLastCalledWith(1);
        expect(CoreAlerts.showError).not.toHaveBeenCalled();
        expect(answer.value).toBe('unsynchronized response');
        expect(sequence.value).toBe('7');
    });
});
