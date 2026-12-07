// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Component, OnDestroy, OnInit } from '@angular/core';
import { CoreSharedModule } from '@/core/shared.module';
import { AddonModQuiz } from '@addons/mod/quiz/services/quiz';
import { CoreNavigator } from '@services/navigator';
import { CoreSites } from '@services/sites';
import { CoreCourseHelper } from '@features/course/services/course-helper';
import { NgZone } from '@singletons';
import { DokimosApi, DokimosPolicy } from '../../services/api';
import { dokimosNative } from '../../services/native';
import { DokimosExamRuntime } from '../../services/exam-runtime';
import { DokimosFaceVerification } from '../../classes/event-normalizer';

/** Real permission and frame verification. Missing, stale or interrupted inference cannot pass. */
@Component({
    selector: 'page-dokimos-preflight', templateUrl: 'preflight.html', styleUrl: 'preflight.scss', imports: [CoreSharedModule],
})
export default class DokimosPreflightPage implements OnInit, OnDestroy {

    policy?: DokimosPolicy;
    loading = true;
    working = false;
    error = '';
    consent = false;
    cameraStarted = false;
    faceCount?: number;
    ready = false;
    quizId = 0;
    courseId = 0;
    cmId = 0;
    supported = !!dokimosNative();
    private unsubscribe?: () => void;
    private checkSessionId = '';
    private destroyed = false;
    private leaving = false;
    private ownsCamera = false;
    private checkRun = 0;
    private ticker?: ReturnType<typeof setInterval>;
    private verification = new DokimosFaceVerification();

    ngOnInit(): void { void this.load(); }

    async load(): Promise<void> {
        try {
            this.courseId = CoreNavigator.getRequiredRouteNumberParam('courseId');
            this.cmId = CoreNavigator.getRequiredRouteNumberParam('cmId');
            const quiz = await AddonModQuiz.getQuiz(this.courseId, this.cmId);
            this.quizId = quiz.id;
            this.policy = await DokimosApi.policy(quiz.id);
            if (!this.policy?.enabled && !this.destroyed && !this.leaving) {
                await CoreCourseHelper.navigateToModule(this.cmId, { courseId: this.courseId, modName: 'quiz' });
            }
        } catch {
            this.error = 'Unable to verify the current policy. Check your connection and try again.';
        } finally {
            this.loading = false;
        }
    }

    async check(): Promise<void> {
        const native = dokimosNative();
        if (!native || !this.policy || this.destroyed || this.leaving) {
            this.error = 'Use the Android app or a supported browser over HTTPS with camera and private storage enabled.';

            return;
        }
        if (!this.consent) {
            this.error = 'Read the institution policy and select the consent checkbox before starting the camera check.';

            return;
        }
        this.working = true;
        this.error = '';
        this.ready = false;
        try {
            await this.stopCamera();
            const run = ++this.checkRun;
            const siteId = CoreSites.getCurrentSiteId();
            const current = (): boolean => run === this.checkRun && !this.destroyed &&
                !this.leaving && siteId === CoreSites.getCurrentSiteId();
            const capabilities = await native.capabilities();
            if (!current()) { return; }
            if (!capabilities.encryptedStorage) {
                throw new Error('Encrypted device recovery storage is unavailable.');
            }
            if (this.policy.securewindow && !capabilities.secureScreen) {
                throw new Error('This test requires Android screenshot protection. Use the Android app, or ask your teacher ' +
                    'to disable the Android-only secure-screen requirement before allowing browser attempts.');
            }
            if (this.policy.requirecamera && !this.policy.exempt) {
                if (!capabilities.faceDetection) { throw new Error('The on-device face detector is unavailable.'); }
                const permission = await native.requestCameraPermission() as { granted: boolean };
                if (!current()) { return; }
                if (!permission.granted) {
                    throw new Error('Camera permission is required. Enable it in your browser or Android settings, ' +
                        'or request an accommodation.');
                }
                this.checkSessionId = `preflight:${siteId}:${this.quizId}`;
                this.verification.reset();
                this.unsubscribe = native.subscribe(event => NgZone.run(() => {
                    if (!current() || event.sessionId !== this.checkSessionId) { return; }
                    this.verification.observe(event);
                    this.faceCount = this.verification.count;
                    this.ready = this.verification.ready;
                    if (['camera_error', 'permission_denied', 'storage_error'].includes(event.type)) {
                        this.cameraStarted = false;
                        this.error = 'Device verification stopped. Check camera permission and storage, then try again.';
                    } else if (event.type === 'status') {
                        this.cameraStarted = true;
                        this.error = '';
                    }
                }), () => NgZone.run(() => {
                    if (!current()) { return; }
                    this.verification.reset();
                    this.ready = false;
                    this.cameraStarted = false;
                    this.error = 'Camera verification failed. Run the device check again.';
                }));
                this.ownsCamera = true;
                this.ticker = setInterval(() => NgZone.run(() => {
                    if (current()) { this.ready = this.verification.ready; }
                }), 500);
                await native.start({
                    sessionId: this.checkSessionId, proctoring: true, secureScreen: this.policy.securewindow, kiosk: false,
                    preview: { x: Math.max(12, innerWidth - 116), y: Math.max(72, innerHeight - 228), width: 96, height: 128 },
                });
                if (current()) { this.cameraStarted = true; }
            } else {
                this.ready = true;
            }
        } catch (error) {
            this.ready = false;
            this.cameraStarted = false;
            this.error = error instanceof Error ? error.message : 'Device verification failed.';
        } finally {
            this.working = false;
        }
    }

    async continue(): Promise<void> {
        const cameraRequired = this.policy?.requirecamera && !this.policy?.exempt;
        if (!this.ready || (cameraRequired && !this.verification.ready) || !this.consent || !this.policy || this.working) {
            return;
        }
        this.working = true;
        const run = this.checkRun;
        try {
            await DokimosExamRuntime.prepare(this.quizId, this.policy);
            if (run !== this.checkRun || this.destroyed || this.leaving || (cameraRequired && !this.verification.ready)) {
                throw new Error('The device check was interrupted. Verify your camera before continuing.');
            }
            await this.stopCamera();
            await CoreCourseHelper.navigateToModule(this.cmId, { courseId: this.courseId, modName: 'quiz' });
        } catch (error) {
            this.error = error instanceof Error ? error.message : 'The server could not verify this session. Try again.';
        } finally {
            this.working = false;
        }
    }

    /** Release only this page's camera lease; later destroy callbacks must not stop the quiz player's monitor. */
    async stopCamera(): Promise<void> {
        this.checkRun++;
        clearInterval(this.ticker);
        this.verification.reset();
        this.ready = false;
        this.faceCount = undefined;
        this.cameraStarted = false;
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        const native = dokimosNative();
        if (!native || !this.ownsCamera) { return; }
        this.ownsCamera = false;
        const checkSessionId = this.checkSessionId;
        await native.stop();
        const checks = (await native.pendingEvents()).filter(event => event.sessionId === checkSessionId);
        if (checks.length) { await native.acknowledgeEvents(checks.map(event => event.id)); }
    }

    ionViewWillEnter(): void {
        this.leaving = false;
        this.ready = false;
        this.verification.reset();
    }

    async ionViewWillLeave(): Promise<void> {
        this.leaving = true;
        await this.stopCamera();
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        void this.stopCamera().catch(() => undefined);
    }

}
