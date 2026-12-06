// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Component, OnInit } from '@angular/core';
import { CoreSharedModule } from '@/core/shared.module';
import { AddonModQuiz, AddonModQuizQuizWSData } from '@addons/mod/quiz/services/quiz';
import { CoreNavigator } from '@services/navigator';
import { CoreSites } from '@services/sites';
import { CoreCourseHelper } from '@features/course/services/course-helper';
import { DokimosApi, DokimosPolicy } from '../../services/api';

/** Explains live examination settings and the current institution's proctoring policy. */
@Component({
    selector: 'page-dokimos-instructions',
    templateUrl: 'instructions.html',
    imports: [CoreSharedModule],
})
export default class DokimosInstructionsPage implements OnInit {

    quiz?: AddonModQuizQuizWSData;
    policy?: DokimosPolicy;
    error = '';
    loading = true;
    courseId = 0;
    cmId = 0;

    ngOnInit(): void {
        void this.load();
    }

    async load(): Promise<void> {
        try {
            this.courseId = CoreNavigator.getRequiredRouteNumberParam('courseId');
            this.cmId = CoreNavigator.getRequiredRouteNumberParam('cmId');
            this.quiz = await AddonModQuiz.getQuiz(this.courseId, this.cmId);
            this.policy = await DokimosApi.policy(this.quiz.id);
        } catch {
            this.error = 'Examination settings could not be verified. Reconnect and try again.';
        } finally {
            this.loading = false;
        }
    }

    async continue(): Promise<void> {
        if (this.policy?.enabled) {
            await CoreNavigator.navigateToSitePath(`dokimos-preflight/${this.courseId}/${this.cmId}`);
        } else {
            await CoreCourseHelper.navigateToModule(this.cmId, { courseId: this.courseId, modName: 'quiz' });
        }
    }

    async openWorkspace(url: string): Promise<void> {
        const site = CoreSites.getRequiredCurrentSite();
        if (new URL(url).origin !== new URL(site.getURL()).origin) {
            throw new Error('Invalid institution workspace address.');
        }
        await site.openInBrowserWithAutoLogin(url);
    }

    /** The server grants and enforces this explicit accessibility accommodation. */
    async openAccommodatedExam(): Promise<void> {
        if (!this.policy?.exempt) { return; }
        const site = CoreSites.getRequiredCurrentSite();
        await this.openWorkspace(`${site.getURL()}/mod/quiz/view.php?id=${this.cmId}`);
    }

}
