// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import type { CoreSite } from '@classes/sites/site';
import { CoreSites } from '@services/sites';
import { makeSingleton, NgZone } from '@singletons';
import { DokimosPolicy, DokimosSession } from './api';
import { dokimosNative, dokimosStorageKey, DokimosNativeEvent } from './native';
import { DokimosServerClock, dokimosRetryDelay } from '../classes/server-clock';
import { normalizeDokimosEvent } from '../classes/event-normalizer';

export type DokimosPreparedExam = { grant: string; deviceid: string; consentversion: string; policy: DokimosPolicy };
export type DokimosRuntimeStatus = {
    active: boolean; message: string; pending: number; remaining?: number; protectionLost?: boolean;
};

/** Coordinates native protection and Moodle sessions without taking over quiz grading. */
@Injectable({ providedIn: 'root' })
export class DokimosExamRuntimeService {

    readonly status = new BehaviorSubject<DokimosRuntimeStatus>({ active: false, message: '', pending: 0 });
    readonly clock = new DokimosServerClock();
    session?: DokimosSession;
    private site?: CoreSite;
    private siteId?: string;
    private unsubscribe?: () => void;
    private timer?: ReturnType<typeof setTimeout>;
    private ticker?: ReturnType<typeof setInterval>;
    private flushTask?: Promise<void>;
    private failures = 0;
    private nextServerCheck = 0;
    private lifecycle = 0;
    private lastCameraStatus = 0;
    private storageFault = false;
    private clipboardListener = (event: Event): void => event.preventDefault();

    /**
     * A per-installation random identifier lives in Android Keystore-backed storage.
     *
     * @returns Stable random device identifier.
     */
    async deviceId(): Promise<string> {
        const bridge = dokimosNative();
        if (!bridge) { throw new Error('This examination requires the Dokimos Android app.'); }
        const key = 'dokimos:device';
        let id = await bridge.secureGet(key);
        if (!id) {
            id = crypto.randomUUID();
            await bridge.secureSet(key, id);
        }

        return id;
    }

    /**
     * Consent and camera verification precede a server-issued attempt grant.
     *
     * @param quizId Moodle quiz ID.
     * @param policy Authenticated examination policy.
     * @returns Encrypted grant details.
     */
    async prepare(quizId: number, policy: DokimosPolicy): Promise<DokimosPreparedExam> {
        const bridge = dokimosNative();
        if (!bridge) { throw new Error('Native security is unavailable. Install the Android app to continue.'); }
        const site = CoreSites.getRequiredCurrentSite();
        const siteId = site.getId();
        const deviceid = await this.deviceId();
        const existing = await this.prepared(quizId, siteId);
        if (siteId !== CoreSites.getCurrentSiteId()) {
            throw new Error('The signed-in account changed. Verify this examination again.');
        }
        const request = (grant: string): Promise<{ grant: string }> => site.write('local_dokimos_prepare_session', {
            quizid: quizId, deviceid, consentversion: policy.consentversion, grant,
        });
        let data: { grant: string };
        try {
            data = await request(existing?.grant ?? '');
        } catch (error) {
            if (!existing || !this.isInvalidGrant(error)) { throw error; }
            // A rejected grant can still be needed to investigate/recover an unfinished attempt.
            // Never replace it merely because a request failed or the device clock says it expired.
            const response = await site.read<{ attempts: { state: string }[]; warnings?: unknown[] }>(
                site.wsAvailable('mod_quiz_get_user_quiz_attempts') ?
                    'mod_quiz_get_user_quiz_attempts' : 'mod_quiz_get_user_attempts',
                { quizid: quizId, userid: site.getUserId(), status: 'all', includepreviews: false },
                { getFromCache: false, saveToCache: false, emergencyCache: false },
            );
            if (!Array.isArray(response.attempts) || response.warnings?.length ||
                    response.attempts.some(attempt => !['finished', 'abandoned'].includes(attempt.state))) {
                throw new Error('An unfinished attempt may still need this device grant. Resume it or contact your examiner.');
            }
            if (siteId !== CoreSites.getCurrentSiteId()) {
                throw new Error('The signed-in account changed. Verify this examination again.');
            }
            data = await request('');
        }
        const prepared = { grant: data.grant, deviceid, consentversion: policy.consentversion, policy };
        await bridge.secureSet(dokimosStorageKey(siteId, 'grant', quizId), JSON.stringify(prepared));
        if (siteId !== CoreSites.getCurrentSiteId()) {
            throw new Error('The signed-in account changed. Return to this examination account.');
        }

        return prepared;
    }

    /**
     * Validate a cached grant before a new core attempt without silently issuing a replacement.
     * A definitive rejection returns to fresh camera/consent verification; resumptions use prepared() directly.
     *
     * @param quizId Moodle quiz ID.
     * @param policy Current authenticated policy for a new attempt.
     * @returns Existing server-validated grant, or undefined when preflight must be repeated.
     */
    async preparedForNewAttempt(quizId: number, policy: DokimosPolicy): Promise<DokimosPreparedExam | undefined> {
        const site = CoreSites.getRequiredCurrentSite();
        const siteId = site.getId();
        const existing = await this.prepared(quizId, siteId);
        if (!existing || existing.consentversion !== policy.consentversion) { return; }
        if (siteId !== CoreSites.getCurrentSiteId()) { throw new Error('The signed-in account changed.'); }
        try {
            await site.write('local_dokimos_prepare_session', {
                quizid: quizId, deviceid: existing.deviceid, consentversion: existing.consentversion, grant: existing.grant,
            });
        } catch (error) {
            if (this.isInvalidGrant(error)) { return; }
            throw error;
        }
        if (siteId !== CoreSites.getCurrentSiteId()) { throw new Error('The signed-in account changed.'); }

        return existing;
    }

    /**
     * Match only the plugin's definitive server rejection, never an HTTP/authentication/network failure.
     *
     * @param error Failed server request.
     * @returns Whether the grant was definitively rejected.
     */
    private isInvalidGrant(error: unknown): boolean {
        return !!error && typeof error === 'object' && 'errorcode' in error && error.errorcode === 'invalidgrant';
    }

    /**
     * Restore the grant from the authenticated site's encrypted namespace after process termination.
     *
     * @param quizId Moodle quiz ID.
     * @param siteId Authenticated site namespace.
     * @returns Existing grant, if one is stored.
     */
    async prepared(quizId: number, siteId = CoreSites.getCurrentSiteId()): Promise<DokimosPreparedExam | undefined> {
        const value = await dokimosNative()?.secureGet(dokimosStorageKey(siteId, 'grant', quizId));
        if (!value) { return; }
        const record: DokimosPreparedExam = JSON.parse(value);
        if (typeof record.grant !== 'string' || typeof record.deviceid !== 'string' || typeof record.consentversion !== 'string') {
            throw new Error('The stored device grant is invalid. Run device verification again.');
        }

        return record;
    }

    /**
     * Bind the native monitor to an authenticated Moodle attempt before loading protected questions.
     *
     * @param attemptId Moodle attempt ID.
     * @param prepared Previously issued encrypted device grant.
     */
    async open(attemptId: number, prepared: DokimosPreparedExam): Promise<void> {
        const bridge = dokimosNative();
        if (!bridge) { throw new Error('Native protection is unavailable.'); }
        const site = CoreSites.getRequiredCurrentSite();
        const siteId = site.getId();
        const openingLifecycle = this.lifecycle;
        const requestStarted = performance.now();
        const session = await site.write<DokimosSession>('local_dokimos_open_session', {
            attemptid: attemptId, deviceid: prepared.deviceid,
            consentversion: prepared.consentversion, grant: prepared.grant,
        });
        const receivedAt = performance.now();
        if (openingLifecycle !== this.lifecycle || siteId !== CoreSites.getCurrentSiteId()) {
            throw new Error('Examination navigation changed. Open this attempt again to restore protection.');
        }
        if (this.session?.id === session.id && this.siteId === siteId) {
            this.clock.synchronize(session.servertime, session.deadline, requestStarted);
            if (this.status.value.protectionLost) { await this.retryProtection(); }

            return;
        }
        await this.stop();
        const run = this.lifecycle;
        if (siteId !== CoreSites.getCurrentSiteId()) { throw new Error('The signed-in account changed.'); }
        this.siteId = siteId;
        this.site = site;
        this.session = session;
        this.storageFault = false;
        this.lastCameraStatus = performance.now();
        this.clock.synchronize(session.servertime, session.deadline, requestStarted);
        const policy = session.policy;
        this.unsubscribe = bridge.subscribe(event => NgZone.run(() => {
            if (run === this.lifecycle && event.sessionId === `${siteId}:${session.id}`) { this.observe(event); }
        }), () => NgZone.run(() => {
            if (run === this.lifecycle) {
                this.update({ protectionLost: true, message: 'Camera unavailable. Retry verification or contact your examiner.' });
            }
        }));
        try {
            await bridge.start({
                sessionId: `${siteId}:${session.id}`,
                serverTimeMs: session.servertime * 1000 + Math.max(0, performance.now() - receivedAt),
                proctoring: policy.requirecamera && !policy.exempt,
                secureScreen: policy.securewindow, blockClipboard: policy.blockclipboard, kiosk: false,
                thresholds: {
                    absenceMs: policy.faceabsenceseconds * 1000, multipleFacesMs: policy.multiplefaceseconds * 1000,
                    headDeviationMs: policy.headposeseconds * 1000, obstructionMs: policy.faceabsenceseconds * 1000,
                    maxRollDegrees: policy.maxroll, maxNoseOffset: policy.maxoffset / 100, cooldownMs: 10000,
                },
                preview: { x: Math.max(0, innerWidth - 112), y: Math.max(0, innerHeight - 236), width: 96, height: 128 },
            });
            if (run !== this.lifecycle) { throw new Error('Examination verification was cancelled.'); }
        } catch (error) {
            if (run === this.lifecycle) { await this.stop(); }
            throw error;
        }
        if (policy.blockclipboard) {
            ['copy', 'cut', 'paste'].forEach(name => document.addEventListener(name, this.clipboardListener, true));
        }
        this.update({ active: true, protectionLost: this.storageFault,
            message: 'Protection active · flags are reviewed by an examiner', pending: 0 });
        this.ticker = setInterval(() => NgZone.run(() => {
            this.update({ remaining: this.clock.remaining() });
            if (policy.requirecamera && !policy.exempt && performance.now() - this.lastCameraStatus > 5000) {
                this.update({ protectionLost: true,
                    message: 'Camera verification interrupted. Retry verification before continuing.' });
            }
        }), 1000);
        this.nextServerCheck = performance.now() + 30000;
        void this.flush();
    }

    /**
     * Native failures pause editing while the server-authoritative examination timer continues.
     *
     * @param event Native observation for the current session.
     */
    private observe(event: DokimosNativeEvent): void {
        if (event.type === 'status') {
            this.lastCameraStatus = performance.now();
            if (!this.storageFault && this.status.value.protectionLost) {
                this.update({ protectionLost: false, message: 'Camera verification restored · continue your examination' });
            }

            return;
        }
        if (['camera_error', 'permission_denied', 'storage_error', 'app_backgrounded', 'camera_paused'].includes(event.type)) {
            this.storageFault ||= event.type === 'storage_error';
            this.update({ protectionLost: true,
                message: event.type === 'camera_paused' ? 'Camera paused for your answer photograph' :
                    'Device protection interrupted. Retry verification or contact your examiner. The timer continues.' });
        } else if (!this.status.value.protectionLost) {
            this.update({ message: event.type.replace(/_/g, ' ') });
        }
        void this.flush();
    }

    /** Explicitly retry failed camera/storage verification without granting extra examination time. */
    async retryProtection(): Promise<void> {
        const bridge = dokimosNative();
        if (!bridge || !this.session || this.siteId !== CoreSites.getCurrentSiteId()) {
            throw new Error('Open the authenticated examination before retrying device protection.');
        }
        const run = this.lifecycle;
        if (this.storageFault) {
            const key = dokimosStorageKey(this.siteId, 'storagecheck', this.session.id);
            await bridge.secureSet(key, 'verified');
            await bridge.secureRemove(key);
            this.storageFault = false;
        }
        if (this.session.policy.requirecamera && !this.session.policy.exempt) {
            const permission = await bridge.requestCameraPermission() as { granted: boolean };
            if (!permission.granted) { throw new Error('Enable camera permission or contact your examiner for an accommodation.'); }
            await bridge.resumeCamera();
        }
        if (run === this.lifecycle) {
            this.lastCameraStatus = performance.now();
            this.update({ protectionLost: false, message: 'Device protection restored' });
            await this.flush();
        }
    }

    /**
     * Send one batch with stable IDs, acknowledging only the IDs explicitly accepted by this server.
     *
     * @param site Captured authenticated site; never the current-site singleton.
     * @param events Pending events scoped to the server session.
     * @param sessionId Dokimos server session ID.
     * @returns Number of explicitly acknowledged events.
     */
    private async uploadBatch(site: CoreSite, events: DokimosNativeEvent[], sessionId: number): Promise<number> {
        const bridge = dokimosNative();
        if (!bridge || !events.length) { return 0; }
        const scope = `${site.getId()}:${sessionId}`;
        const batch = events.slice(0, 50);
        const response = await site.write<{ accepted: string[] }>('local_dokimos_append_events', {
            sessionid: sessionId, events: batch.map(event => normalizeDokimosEvent(event, scope)),
        });
        const accepted = new Set(response.accepted ?? []);
        const ids = batch.filter(event => accepted.has(event.id)).map(event => event.id);
        if (ids.length) { await bridge.acknowledgeEvents(ids); }
        if (ids.length !== batch.length) { throw new Error('The server did not acknowledge every monitoring event.'); }

        return ids.length;
    }

    /**
     * An account switch cannot redirect a pending request to another Moodle site's token or endpoint.
     *
     * @returns Current synchronization task.
     */
    flush(): Promise<void> {
        if (this.flushTask) { return this.flushTask; }
        const session = this.session;
        const site = this.site;
        const run = this.lifecycle;
        if (!session || !site || site.getId() !== CoreSites.getCurrentSiteId()) { return Promise.resolve(); }
        clearTimeout(this.timer);
        this.flushTask = this.flushCurrent(site, session, run).finally(() => {
            this.flushTask = undefined;
            if (this.session && this.siteId === CoreSites.getCurrentSiteId()) {
                const delay = run !== this.lifecycle ? 0 : this.failures ? dokimosRetryDelay(this.failures) : 5000;
                this.timer = setTimeout(() => void this.flush(), delay);
            }
        });

        return this.flushTask;
    }

    private async flushCurrent(site: CoreSite, session: DokimosSession, run: number): Promise<void> {
        try {
            const own = (await dokimosNative()?.pendingEvents() ?? [])
                .filter(event => event.sessionId === `${site.getId()}:${session.id}`);
            if (run !== this.lifecycle || site.getId() !== CoreSites.getCurrentSiteId()) { return; }
            this.update({ pending: own.length });
            const uploaded = await this.uploadBatch(site, own, session.id);
            if (run !== this.lifecycle) { return; }
            this.update({ pending: own.length - uploaded });
            if (performance.now() >= this.nextServerCheck) {
                const started = performance.now();
                const latest = await site.write<DokimosSession>('local_dokimos_get_session', { attemptid: session.attemptid });
                if (run !== this.lifecycle) { return; }
                this.clock.synchronize(latest.servertime, latest.deadline, started);
                this.nextServerCheck = performance.now() + 30000;
            }
            this.failures = 0;
        } catch {
            if (run === this.lifecycle) {
                this.failures++;
                if (!this.status.value.protectionLost) {
                    this.update({ message: 'Monitoring sync interrupted · events remain encrypted on this device' });
                }
            }
        }
    }

    /** Retry previous completed sessions after a restart, only against this authenticated account's server. */
    async synchronizePending(): Promise<void> {
        const site = CoreSites.getRequiredCurrentSite();
        const bridge = dokimosNative();
        if (!bridge || !site.wsAvailable('local_dokimos_append_events')) { return; }
        for (let count = 0; count < 10; count++) {
            const events = await bridge.pendingEvents();
            const prefix = `${site.getId()}:`;
            const first = events.find(event => event.sessionId.startsWith(prefix) &&
                /^[1-9][0-9]*$/.test(event.sessionId.slice(prefix.length)));
            if (!first || site.getId() !== CoreSites.getCurrentSiteId()) { return; }
            const sessionId = Number(first.sessionId.slice(prefix.length));
            await this.uploadBatch(site, events.filter(event => event.sessionId === first.sessionId), sessionId);
        }
    }

    /**
     * Only call after Moodle has acknowledged final submission; failed evidence remains recoverable.
     *
     * @param quizId Moodle quiz ID.
     * @param expectedSession Session captured by the player before final submission.
     */
    async finish(quizId: number, expectedSession = this.session): Promise<void> {
        const site = this.site;
        const session = this.session;
        const run = this.lifecycle;
        if (!site || !session || session !== expectedSession) {
            return;
        }
        const ownsRuntime = (): boolean => run === this.lifecycle && this.session === session;
        try {
            await this.flush();
            await site.write('local_dokimos_finish_session', { sessionid: session.id });
            if (ownsRuntime()) {
                await dokimosNative()?.secureRemove(dokimosStorageKey(site.getId(), 'grant', quizId));
            }
            if (ownsRuntime() && site.getId() === CoreSites.getCurrentSiteId()) {
                await this.synchronizePending();
            }
        } finally {
            if (ownsRuntime()) {
                await this.stop();
            }
        }
    }

    /** Leaving the player releases hardware without declaring the attempt submitted. */
    async stop(): Promise<void> {
        const run = ++this.lifecycle;
        clearTimeout(this.timer);
        clearInterval(this.ticker);
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        ['copy', 'cut', 'paste'].forEach(name => document.removeEventListener(name, this.clipboardListener, true));
        this.session = undefined;
        this.site = undefined;
        this.siteId = undefined;
        await dokimosNative()?.stop();
        if (run === this.lifecycle) { this.status.next({ active: false, message: '', pending: 0, protectionLost: false }); }
    }

    private update(status: Partial<DokimosRuntimeStatus>): void {
        NgZone.run(() => this.status.next({ ...this.status.value, ...status }));
    }

}

export const DokimosExamRuntime = makeSingleton(DokimosExamRuntimeService);
