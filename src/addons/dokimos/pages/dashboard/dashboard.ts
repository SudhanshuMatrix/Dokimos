// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Component, OnDestroy, OnInit } from '@angular/core';
import { CoreSharedModule } from '@/core/shared.module';
import { CoreSites } from '@services/sites';
import { CoreNavigator } from '@services/navigator';
import { CoreCourseHelper } from '@features/course/services/course-helper';
import { DokimosApi, DokimosExam } from '../../services/api';
import { DokimosExamRuntime } from '../../services/exam-runtime';

/** Authenticated examination overview populated exclusively from the connected Moodle server. */
@Component({
    selector: 'page-dokimos-dashboard',
    templateUrl: 'dashboard.html',
    styleUrl: 'dashboard.scss',
    imports: [CoreSharedModule],
})
export default class DokimosDashboardPage implements OnInit, OnDestroy {

    exams: DokimosExam[] = [];
    loading = true;
    error = '';
    syncWarning = '';
    filter = 'all';
    search = '';
    hasWorkspace = false;
    private loadRun = 0;
    readonly userName = CoreSites.getCurrentSite()?.getInfo()?.firstname ?? '';
    readonly siteName = CoreSites.getCurrentSite()?.getInfo()?.sitename ?? '';

    ngOnInit(): void {
        void this.load();
    }

    async load(refresh = false): Promise<void> {
        const run = ++this.loadRun;
        const siteId = CoreSites.getCurrentSiteId();
        const current = (): boolean => run === this.loadRun && siteId === CoreSites.getCurrentSiteId();
        this.loading = true;
        this.error = '';
        this.syncWarning = '';
        const site = CoreSites.getCurrentSite();
        this.hasWorkspace = !!site?.wsAvailable('local_dokimos_get_policy') && site.isAdmin();
        void DokimosExamRuntime.synchronizePending().catch(() => {
            if (current()) {
                this.syncWarning = 'Monitoring records are still saved on this device. Reconnect and refresh to synchronize.';
            }
        });
        try {
            const exams = await DokimosApi.exams(refresh);
            if (!current()) { return; }
            this.exams = exams;
            void this.loadWorkspace(exams, current);
        } catch {
            if (current()) {
                this.error = 'We could not load your examinations. Check your connection and try again.';
            }
        } finally {
            if (current()) { this.loading = false; }
        }
    }

    /**
     * Check actual server capabilities without delaying the student examination list.
     *
     * @param exams Examinations visible to the authenticated account.
     * @param current Whether this load still belongs to the active page and account.
     */
    private async loadWorkspace(exams: DokimosExam[], current: () => boolean): Promise<void> {
        if (this.hasWorkspace) { return; }
        if (!CoreSites.getCurrentSite()?.wsAvailable('local_dokimos_get_policy')) { return; }
        for (let offset = 0; offset < exams.length && current(); offset += 4) {
            const policies = await Promise.allSettled(exams.slice(offset, offset + 4).map(exam => DokimosApi.policy(exam.id)));
            if (!current()) { return; }
            if (policies.some(result => result.status === 'fulfilled' &&
                    (result.value?.canreview || result.value?.canmanage))) {
                this.hasWorkspace = true;

                return;
            }
        }
    }

    ngOnDestroy(): void {
        this.loadRun++;
    }

    get upcomingCount(): number {
        return this.exams.filter(exam => this.state(exam) === 'Upcoming').length;
    }

    get availableCount(): number {
        return this.exams.filter(exam => this.state(exam) === 'Available').length;
    }

    get visibleExams(): DokimosExam[] {
        const search = this.search.toLocaleLowerCase().trim();

        return this.exams.filter(exam =>
            (!search || `${exam.name} ${exam.courseName}`.toLocaleLowerCase().includes(search)) &&
            (this.filter !== 'upcoming' || this.state(exam) === 'Upcoming'));
    }

    state(exam: DokimosExam): string {
        const now = Date.now() / 1000;
        if (exam.timeopen && exam.timeopen > now) {
            return 'Upcoming';
        }
        if (exam.timeclose && exam.timeclose <= now) {
            return 'Window closed';
        }

        return 'Available';
    }

    async open(exam: DokimosExam): Promise<void> {
        await CoreNavigator.navigateToSitePath(`dokimos-exam/${exam.course}/${exam.coursemodule}`);
    }

    async results(exam: DokimosExam): Promise<void> {
        await CoreCourseHelper.navigateToModule(exam.coursemodule, { courseId: exam.course, modName: 'quiz' });
    }

    async examinerWorkspace(): Promise<void> {
        const site = CoreSites.getRequiredCurrentSite();
        await site.openInBrowserWithAutoLogin(`${site.getURL()}/local/dokimos/index.php`);
    }

}
