// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { BehaviorSubject } from 'rxjs';
import { mock, mockSingleton } from '@/testing/utils';
import { CoreSites } from '@services/sites';
import { AddonModQuizAutoSave } from '@addons/mod/quiz/classes/auto-save';
import { AddonModQuiz, AddonModQuizAttemptWSData, AddonModQuizQuizWSData } from '@addons/mod/quiz/services/quiz';
import { DokimosAnswers } from '../services/answers';
import { DokimosEncryptedJournal } from '../classes/encrypted-journal';

class TestAutoSave extends AddonModQuizAutoSave {

    protected getAnswers(): Record<string, string> { return { answer: 'private response' }; }

    async showAutoSaveError(): Promise<void> { return; }

}

describe('answer autosave lifecycle and authenticated account binding', () => {
    let currentSite: string;
    let autosave: TestAutoSave;
    let save: jest.Mock;
    let stage: jest.Mock;
    let journal: jest.Mock;
    const quiz = mock<AddonModQuizQuizWSData>({ id: 2, autosaveperiod: 1 });
    const attempt = mock<AddonModQuizAttemptWSData>({ id: 3, currentpage: 0 });

    beforeEach(() => {
        jest.useFakeTimers();
        currentSite = 'site-a';
        save = jest.fn().mockResolvedValue(undefined);
        stage = jest.fn().mockResolvedValue({ page: 0, revision: 'revision-1' });
        journal = jest.fn().mockReturnValue(mock<DokimosEncryptedJournal>({ stage, acknowledge: async () => undefined }));
        mockSingleton(CoreSites, { getCurrentSiteId: () => currentSite });
        mockSingleton(AddonModQuiz, { saveAttempt: save, isAttemptTimeNearlyOver: () => false });
        mockSingleton(DokimosAnswers, { journal, status: new BehaviorSubject('') });
        autosave = new TestAutoSave('exam-form', '#connection-error');
        autosave.startCheckChangesProcess(quiz, attempt, {});
    });

    afterEach(() => {
        autosave.stopCheckChangesProcess();
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it('passes the captured site to both the encrypted journal and Moodle save', async () => {
        autosave.setAutoSaveTimer(quiz, attempt, {});
        await jest.advanceTimersByTimeAsync(1000);
        expect(journal).toHaveBeenCalledWith(3, 'site-a');
        expect(save).toHaveBeenCalledWith(quiz, attempt, { answer: 'private response' }, {}, undefined, 'site-a');
    });

    it('does not restart autosave when a stopped request later fails', async () => {
        let rejectSave!: (reason: Error) => void;
        save.mockReturnValue(new Promise((resolve, reject) => { rejectSave = reject; }));
        const schedule = jest.spyOn(autosave, 'setAutoSaveTimer');
        autosave.setAutoSaveTimer(quiz, attempt, {});
        await jest.advanceTimersByTimeAsync(1000);
        expect(save).toHaveBeenCalledTimes(1);
        autosave.stopCheckChangesProcess();
        rejectSave(new Error('Connection interrupted after leaving the exam'));
        await jest.advanceTimersByTimeAsync(0);
        expect(schedule).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('does not send private answers to a newly selected account after a local save await', async () => {
        let finishStage!: (draft: { page: number; revision: string }) => void;
        stage.mockReturnValue(new Promise(resolve => { finishStage = resolve; }));
        autosave.setAutoSaveTimer(quiz, attempt, {});
        await jest.advanceTimersByTimeAsync(1000);
        currentSite = 'site-b';
        finishStage({ page: 0, revision: 'revision-1' });
        await jest.advanceTimersByTimeAsync(0);
        expect(journal).toHaveBeenCalledWith(3, 'site-a');
        expect(save).not.toHaveBeenCalled();
    });
});
