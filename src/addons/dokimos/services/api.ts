// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Injectable } from '@angular/core';
import { AddonModQuizQuizWSData } from '@addons/mod/quiz/services/quiz';
import { CoreCourses } from '@features/courses/services/courses';
import { CoreSites } from '@services/sites';
import { makeSingleton } from '@singletons';

export type DokimosPolicy = {
    quizid: number;
    enabled: boolean;
    requirecamera: boolean;
    securewindow: boolean;
    blockclipboard: boolean;
    faceabsenceseconds: number;
    multiplefaceseconds: number;
    headposeseconds: number;
    maxroll: number;
    maxoffset: number;
    warningsbeforeflag: number;
    retentiondays: number;
    consentversion: string;
    exempt: boolean;
    notice: string;
    reviewurl: string;
    manageurl: string;
    canreview: boolean;
    canmanage: boolean;
};

export type DokimosSession = {
    id: number;
    attemptid: number;
    servertime: number;
    deadline: number;
    state: string;
    policy: DokimosPolicy;
    locked?: boolean;
    lockreason?: string;
    warningcount?: number;
    backgroundsince?: number;
};

export type DokimosExam = AddonModQuizQuizWSData & { courseName: string };

/** Uses the existing authenticated Moodle site client; tokens never enter URLs or component state. */
@Injectable({ providedIn: 'root' })
export class DokimosApiService {

    /**
     * Moodle permissions and visibility rules determine the examination list.
     *
     * @param refresh
     */
    async exams(refresh = false): Promise<DokimosExam[]> {
        const site = CoreSites.getRequiredCurrentSite();
        const courses = await CoreCourses.getUserCourses(!refresh);
        if (!courses.length) {
            return [];
        }
        const result: DokimosExam[] = [];
        for (let offset = 0; offset < courses.length; offset += 25) {
            const batch = courses.slice(offset, offset + 25);
            const response = await site.read<{ quizzes: AddonModQuizQuizWSData[] }>(
                'mod_quiz_get_quizzes_by_courses',
                { courseids: batch.map(course => course.id) },
                { getFromCache: !refresh, cacheKey: `dokimos:exams:${batch.map(course => course.id).join(',')}` },
            );
            response.quizzes.forEach(quiz => result.push({
                ...quiz,
                courseName: batch.find(course => course.id === quiz.course)?.fullname ?? '',
            }));
        }

        return result.sort((a, b) => (a.timeopen || 0) - (b.timeopen || 0));
    }

    /**
     * Absence is explicit; a network failure is never treated as a disabled policy.
     *
     * @param quizId
     */
    async policy(quizId: number): Promise<DokimosPolicy | undefined> {
        const site = CoreSites.getRequiredCurrentSite();
        if (!site.wsAvailable('local_dokimos_get_policy')) {
            return undefined;
        }

        return site.read('local_dokimos_get_policy', { quizid: quizId }, { getFromCache: false, saveToCache: false });
    }

    /**
     * Writes use Moodle's session/token authentication and backend capability checks.
     *
     * @param method
     * @param data
     */
    async write<T>(method: string, data: Record<string, unknown>): Promise<T> {
        return CoreSites.getRequiredCurrentSite().write<T>(method, data);
    }

}

export const DokimosApi = makeSingleton(DokimosApiService);
