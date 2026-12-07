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
import { CoreQuestionQuestionForView, CoreQuestionsAnswers } from '@features/question/services/question';
import { CoreQuestionHelper } from '@features/question/services/question-helper';
import { CoreAlerts } from '@services/overlays/alerts';
import { CoreLoadings } from '@services/overlays/loadings';
import { CoreSites } from '@services/sites';
import { CoreDirectivesRegistry } from '@static/directives-registry';
import { CoreWait } from '@static/wait';
import { DokimosApi, DokimosPolicy, DokimosSession } from '../services/api';
import { DokimosAnswers } from '../services/answers';
import { DokimosExamRuntime, DokimosPreparedExam } from '../services/exam-runtime';
import { DokimosEncryptedJournal } from '../classes/encrypted-journal';
import * as Journal from '../classes/encrypted-journal';

/** Exercise the real player lifecycle while replacing question transport and rendering. */
class PlayerHarness extends AddonModQuizPlayerPage {

    recovery?: Promise<void>;
    recoveryStates: { page: number; loaded: boolean }[] = [];
    useRealSubmission = false;

    /**
     * Inspect the mocked autosave boundary while retaining the real player lifecycle.
     *
     * @returns Player autosave dependency.
     */
    get autosaveProbe(): AddonModQuizAutoSave { return this.autoSave; }

    constructor() {
        super();
        this.quiz = mock<AddonModQuizQuizWSData>({ id: 2, coursemodule: 8 });
        this.quizAccessInfo = mock<AddonModQuizGetQuizAccessInformationWSResponse>({
            activerulenames: ['quizaccess_dokimos'],
        });
        this.quizDataLoaded = true;
        this.newAttempt = true;
        this.autoSave = mock<AddonModQuizAutoSave>({
            stopCheckChangesProcess: () => undefined,
            startCheckChangesProcess: () => undefined,
            setAutoSaveTimer: () => undefined,
            cancelAutoSave: () => undefined,
            hideAutoSaveError: () => undefined,
        });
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
    protected async processAttempt(userFinish?: boolean, timeUp?: boolean, retrying?: boolean, siteId?: string): Promise<void> {
        if (this.useRealSubmission) {
            await super.processAttempt(userFinish, timeUp, retrying, siteId);
        }
    }

    /** Submit through the real protected player method while keeping rendering boundaries mocked. */
    async submitCurrentAnswers(): Promise<void> {
        await super.processAttempt(false, false);
    }

    /** @inheritdoc */
    protected restoreLocalDraft(page: number): Promise<void> {
        this.recoveryStates.push({ page, loaded: this.loaded });
        this.recovery = super.restoreLocalDraft(page);

        return this.recovery;
    }

    /** Cancel the real local draft debounce when the test's page is removed. */
    dispose(): void { clearTimeout(this.draftTimer); }

}

describe('protected quiz player startup and successful-load recovery', () => {
    let player: PlayerHarness;
    let attempt: AddonModQuizAttemptWSData;
    let open: jest.Mock;
    let createAttempt: jest.Mock;
    let recover: jest.Mock;
    let stage: jest.Mock;
    let currentSite: string;
    let policyRead: jest.Mock;
    let prepare: jest.Mock;
    let save: jest.Mock;
    let acknowledge: jest.Mock;
    let clearJournalA: jest.Mock;
    let clearJournalB: jest.Mock;
    let journal: jest.Mock;
    let runtimeFinish: jest.Mock;
    let form: HTMLFormElement;
    let answer: HTMLInputElement;
    let sequence: HTMLInputElement;
    const policy = mock<DokimosPolicy>({ quizid: 2, enabled: true, consentversion: '1' });
    const prepared: DokimosPreparedExam = { grant: 'grant-1', deviceid: 'device-1', consentversion: '1', policy };

    beforeEach(() => {
        attempt = mock<AddonModQuizAttemptWSData>({ id: 31, currentpage: 0, state: AddonModQuizAttemptStates.IN_PROGRESS });
        open = jest.fn().mockResolvedValue(undefined);
        createAttempt = jest.fn().mockResolvedValue(attempt);
        stage = jest.fn().mockResolvedValue(undefined);
        currentSite = 'site-a';
        mockSingleton(CoreSites, { getCurrentSiteId: () => currentSite });
        recover = jest.fn().mockResolvedValue({
            page: 0, revision: 'recovery-1',
            answers: { 'q123:1_answer': 'unsynchronized response', 'q123:1_:sequencecheck': '1' },
        });
        policyRead = jest.fn().mockResolvedValue(policy);
        prepare = jest.fn(async (questions: unknown[], answers: CoreQuestionsAnswers) => answers);
        save = jest.fn().mockResolvedValue(undefined);
        acknowledge = jest.fn().mockResolvedValue(undefined);
        clearJournalA = jest.fn().mockResolvedValue(undefined);
        clearJournalB = jest.fn().mockResolvedValue(undefined);
        runtimeFinish = jest.fn().mockResolvedValue(undefined);
        journal = jest.fn((attemptId: number, owner = currentSite) => mock<DokimosEncryptedJournal>({
            recover, stage, acknowledge, clear: owner === 'site-a' ? clearJournalA : clearJournalB,
        }));
        mockSingleton(DokimosApi, { policy: policyRead });
        mockSingleton(DokimosExamRuntime, {
            prepared: async () => prepared,
            preparedForNewAttempt: async () => prepared,
            open,
            finish: runtimeFinish,
            session: undefined,
        });
        mockSingleton(AddonModQuizHelper, {
            getAndCheckPreflightData: async (quiz, access, preflight, options) => options?.attempt ?? createAttempt(),
        });
        mockSingleton(AddonModQuiz, {
            getAttemptAccessInformation: async () => ({ isfinished: false, preventnewattemptreasons: [] }),
            processAttempt: save,
        });
        mockSingleton(CoreQuestionHelper, { prepareAnswers: prepare, clearTmpData: async () => undefined });
        mockSingleton(DokimosAnswers, {
            journal,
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

    afterEach(() => {
        player?.dispose();
        form?.remove();
    });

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

    it('journals the updated hidden choice after Angular settles, rather than its value during ionChange', async () => {
        recover.mockResolvedValue(undefined);
        await player.start();
        await player.recovery;
        jest.useFakeTimers();
        answer.type = 'hidden';
        answer.value = 'previous choice';
        player.saveLocalDraft();
        answer.value = 'new choice';
        await jest.advanceTimersByTimeAsync(250);

        expect(stage).toHaveBeenCalledWith(0, expect.objectContaining({ 'q123:1_answer': 'new choice' }));
        expect(stage).toHaveBeenCalledTimes(1);
    });

    it.each(['site', 'attempt', 'page', 'summary'])('cancels a queued snapshot after its %s scope changes', async scope => {
        recover.mockResolvedValue(undefined);
        await player.start();
        await player.recovery;
        jest.useFakeTimers();
        player.saveLocalDraft();
        if (scope === 'site') {
            currentSite = 'site-b';
        } else if (scope === 'attempt') {
            player.attempt = { ...attempt, id: 32 };
        } else if (scope === 'page') {
            attempt.currentpage = 1;
        } else {
            player.showSummary = true;
        }
        await jest.advanceTimersByTimeAsync(250);

        expect(stage).not.toHaveBeenCalled();
    });

    it('preserves pending answers during asynchronous editor recovery, then schedules synchronization', async () => {
        let finishRestore!: () => void;
        let started!: () => void;
        const restoring = new Promise<void>(resolve => { started = resolve; });
        const finished = new Promise<void>(resolve => { finishRestore = resolve; });
        jest.spyOn(Journal, 'restoreDokimosAnswers').mockImplementation(async () => {
            answer.value = 'partially restored answer';
            started();
            await finished;
            answer.value = 'fully restored answer';
        });
        jest.useFakeTimers();
        await player.start();
        await restoring;
        player.saveLocalDraft();
        await jest.advanceTimersByTimeAsync(250);
        expect(stage).not.toHaveBeenCalled();
        expect(player.autosaveProbe.setAutoSaveTimer).not.toHaveBeenCalled();

        finishRestore();
        await player.recovery;
        await jest.advanceTimersByTimeAsync(250);
        expect(stage).toHaveBeenCalledWith(0, expect.objectContaining({ 'q123:1_answer': 'fully restored answer' }));
        expect(player.autosaveProbe.startCheckChangesProcess).toHaveBeenCalled();
        expect(player.autosaveProbe.setAutoSaveTimer).toHaveBeenCalled();
    });

    it('queues timer expiration during editor recovery and submits the settled form exactly once', async () => {
        let finishRestore!: () => void;
        let started!: () => void;
        const restoring = new Promise<void>(resolve => { started = resolve; });
        const finished = new Promise<void>(resolve => { finishRestore = resolve; });
        const submittedAnswers: string[] = [];
        const finish = jest.spyOn(player, 'finishAttempt').mockImplementation(async () => {
            submittedAnswers.push(answer.value);
        });
        jest.spyOn(Journal, 'restoreDokimosAnswers').mockImplementation(async () => {
            answer.value = 'partially restored answer';
            started();
            await finished;
            answer.value = 'fully restored answer';
        });
        await player.start();
        await restoring;
        player.timeUp();
        player.timeUp();
        expect(finish).not.toHaveBeenCalled();

        finishRestore();
        await player.recovery;
        player.timeUp();

        expect(finish).toHaveBeenCalledTimes(1);
        expect(finish).toHaveBeenCalledWith(false, true);
        expect(submittedAnswers).toEqual(['fully restored answer']);
        expect(player.autosaveProbe.startCheckChangesProcess).not.toHaveBeenCalled();
        expect(player.autosaveProbe.setAutoSaveTimer).not.toHaveBeenCalled();
        expect(stage).not.toHaveBeenCalled();
    });

    it('passes the originating site through manual answer preparation, encrypted staging and server submission', async () => {
        recover.mockResolvedValue(undefined);
        stage.mockResolvedValue({ page: 0, revision: 'submitted-1' });
        await player.start();
        await player.recovery;
        await player.submitCurrentAnswers();

        expect(prepare).toHaveBeenCalledWith(expect.anything(), expect.anything(), false, 'mmaModQuiz', 8, 'site-a');
        expect(journal).toHaveBeenLastCalledWith(31, 'site-a');
        expect(save).toHaveBeenCalledWith(
            player.quiz,
            attempt,
            expect.anything(),
            expect.anything(),
            false,
            false,
            false,
            'site-a',
        );
        expect(acknowledge).toHaveBeenCalledWith(0, 'submitted-1');
    });

    it.each(['camera retry', 'unlock'])('preserves dirty answers without reloading the current page after %s', async action => {
        recover.mockResolvedValue(undefined);
        await player.start();
        await player.recovery;
        const renderedQuestions = player.questions;
        answer.value = 'latest answer before interruption';
        mockSingleton(DokimosExamRuntime, {
            retryProtection: async () => undefined,
            unlock: async () => undefined,
        });
        jest.useFakeTimers();
        if (action === 'unlock') {
            player.dokimosUnlockCode = 'one-use-code';
            await player.unlockDokimosAttempt();
            expect(player.dokimosUnlockCode).toBe('');
        } else {
            await player.retryDokimosProtection();
        }
        await jest.advanceTimersByTimeAsync(250);
        expect(player.questions).toBe(renderedQuestions);
        expect(answer.value).toBe('latest answer before interruption');
        expect(stage).toHaveBeenCalledWith(0, expect.objectContaining({ 'q123:1_answer': 'latest answer before interruption' }));
        expect(createAttempt).toHaveBeenCalledTimes(1);
    });

    it('aborts before local staging or sending when the account changes during attachment preparation', async () => {
        recover.mockResolvedValue(undefined);
        await player.start();
        await player.recovery;
        journal.mockClear();
        let preparedAnswers!: (answers: Record<string, string>) => void;
        prepare.mockReturnValue(new Promise(resolve => { preparedAnswers = resolve; }));
        const submission = player.submitCurrentAnswers();
        currentSite = 'site-b';
        preparedAnswers({ private: 'site-a answer' });

        await expect(submission).rejects.toThrow('account changed');
        expect(prepare.mock.calls[0][5]).toBe('site-a');
        expect(journal).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it('keeps staging in the original namespace and aborts sending if the account changes during encryption', async () => {
        recover.mockResolvedValue(undefined);
        await player.start();
        await player.recovery;
        let stored!: () => void;
        let started!: () => void;
        const staging = new Promise<void>(resolve => { started = resolve; });
        stage.mockImplementation(() => {
            started();

            return new Promise<void>(resolve => { stored = resolve; });
        });
        const submission = player.submitCurrentAnswers();
        await staging;
        currentSite = 'site-b';
        stored();

        await expect(submission).rejects.toThrow('account changed');
        expect(journal).toHaveBeenLastCalledWith(31, 'site-a');
        expect(save).not.toHaveBeenCalled();
    });

    it('cleans only the submitted account after a response and does not finish a newly opened runtime session', async () => {
        recover.mockResolvedValue(undefined);
        stage.mockResolvedValue({ page: 0, revision: 'submitted-1' });
        await player.start();
        await player.recovery;
        player.useRealSubmission = true;
        const oldSession = mock<DokimosSession>({ id: 11, attemptid: 31, policy });
        const newSession = mock<DokimosSession>({ id: 12, attemptid: 31, policy });
        mockSingleton(DokimosExamRuntime, { session: oldSession });
        let accepted!: () => void;
        let started!: () => void;
        const sending = new Promise<void>(resolve => { started = resolve; });
        save.mockImplementation(() => {
            started();

            return new Promise<void>(resolve => { accepted = resolve; });
        });
        const submission = player.finishAttempt(false, true);
        await sending;
        currentSite = 'site-b';
        mockSingleton(DokimosExamRuntime, { session: newSession });
        accepted();
        await submission;

        expect(save.mock.calls[0][7]).toBe('site-a');
        expect(journal).toHaveBeenLastCalledWith(31, 'site-a');
        expect(clearJournalA).toHaveBeenCalledTimes(1);
        expect(clearJournalB).not.toHaveBeenCalled();
        expect(runtimeFinish).not.toHaveBeenCalled();
        expect(DokimosExamRuntime.session).toBe(newSession);
    });
});
