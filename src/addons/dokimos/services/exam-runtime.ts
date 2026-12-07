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
    locked?: boolean; warningcount?: number; ended?: boolean;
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
    private monitoring = false;
    private cameraSuspendedForLock = false;
    private foreground = true;
    private awaySince?: number;
    private lastServerContact = 0;
    private confirmedLock = false;
    private presenceRevision = 0;
    private verifiedPresence = true;
    private warningIds = new Set<string>();
    private presenceTask: Promise<void> = Promise.resolve();
    private visibilityListener = (): void => { void this.setPresence(!document.hidden); };
    private pageHideListener = (): void => { void this.setPresence(false); };
    private clipboardListener = (event: Event): void => event.preventDefault();

    /**
     * A per-installation random identifier lives in Android Keystore-backed storage.
     *
     * @returns Stable random device identifier.
     */
    async deviceId(): Promise<string> {
        const bridge = dokimosNative();
        if (!bridge) { throw new Error('This examination requires a supported browser or the Dokimos Android app.'); }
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
        if (!bridge) { throw new Error('Device protection is unavailable. Use HTTPS in a supported browser or the Android app.'); }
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
        if (!bridge) { throw new Error('Device protection is unavailable.'); }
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
            this.applySnapshot(session, requestStarted);
            if (!this.status.value.locked && this.status.value.protectionLost) { await this.retryProtection(); }

            return;
        }
        await this.stop();
        const run = this.lifecycle;
        if (siteId !== CoreSites.getCurrentSiteId()) { throw new Error('The signed-in account changed.'); }
        this.siteId = siteId;
        this.site = site;
        this.session = session;
        this.foreground = !document.hidden;
        this.verifiedPresence = this.foreground;
        this.awaySince = this.foreground ? undefined : performance.now();
        this.lastServerContact = requestStarted;
        this.warningIds.clear();
        this.confirmedLock = !!session.locked;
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
            if (!session.locked) {
                await this.startMonitor(session, session.servertime * 1000 + Math.max(0, performance.now() - receivedAt));
            }
            if (run !== this.lifecycle) { throw new Error('Examination verification was cancelled.'); }
        } catch (error) {
            if (run === this.lifecycle) { await this.stop(); }
            throw error;
        }
        if (policy.blockclipboard) {
            ['copy', 'cut', 'paste'].forEach(name => document.addEventListener(name, this.clipboardListener, true));
        }
        document.addEventListener('visibilitychange', this.visibilityListener);
        window.addEventListener('pagehide', this.pageHideListener);
        this.update({ active: true, protectionLost: this.storageFault,
            message: 'Protection active · three face alerts lock the test', pending: 0,
            locked: !!session.locked, warningcount: session.warningcount ?? 0 });
        this.applySnapshot(session, requestStarted);
        this.ticker = setInterval(() => NgZone.run(() => {
            this.update({ remaining: this.clock.remaining() });
            const now = performance.now();
            if (policy.enabled && !policy.exempt && !this.status.value.locked &&
                    ((this.awaySince !== undefined && now - this.awaySince >= 300000) ||
                    now - this.lastServerContact >= 300000)) {
                this.lockLocally('The test is locked after five minutes away or without a server check. Contact your teacher.');
            }
            if (!this.status.value.locked && this.foreground && policy.requirecamera && !policy.exempt &&
                    now - this.lastCameraStatus > 5000) {
                this.update({ protectionLost: true,
                    message: 'Camera verification interrupted. Retry verification before continuing.' });
            }
        }), 1000);
        this.nextServerCheck = 0;
        void this.flush();
    }

    private async startMonitor(session: DokimosSession, serverTimeMs = session.servertime * 1000): Promise<void> {
        const bridge = dokimosNative();
        if (!bridge || !this.siteId) { throw new Error('Device protection is unavailable.'); }
        const policy = session.policy;
        await bridge.start({
            sessionId: `${this.siteId}:${session.id}`, serverTimeMs,
            proctoring: policy.requirecamera && !policy.exempt,
            secureScreen: policy.securewindow, blockClipboard: policy.blockclipboard, kiosk: false,
            thresholds: {
                absenceMs: policy.faceabsenceseconds * 1000, multipleFacesMs: policy.multiplefaceseconds * 1000,
                headDeviationMs: policy.headposeseconds * 1000, obstructionMs: policy.faceabsenceseconds * 1000,
                maxRollDegrees: policy.maxroll, maxNoseOffset: policy.maxoffset / 100, cooldownMs: 10000,
            },
            preview: { x: Math.max(0, innerWidth - 112), y: Math.max(0, innerHeight - 236), width: 96, height: 128 },
        });
        this.monitoring = true;
        this.cameraSuspendedForLock = false;
        this.lastCameraStatus = performance.now();
    }

    private lockLocally(message: string): void {
        this.update({ locked: true, message });
        if (this.monitoring && !this.cameraSuspendedForLock) {
            this.cameraSuspendedForLock = true;
            void dokimosNative()?.pauseCamera().catch(() => undefined);
        }
    }

    /** Apply server locks before permitting further answer edits. Moodle still owns the examination deadline. */
    private applySnapshot(latest: DokimosSession, started: number): void {
        if (!this.session) { return; }
        const wasLocked = this.status.value.locked;
        Object.assign(this.session, latest);
        this.lastServerContact = started;
        this.clock.synchronize(latest.servertime, latest.deadline, started);
        const ended = ['finished', 'abandoned'].includes(latest.state) ||
            (latest.deadline > 0 && latest.servertime >= latest.deadline);
        this.update({ ended });
        const count = latest.warningcount ?? 0;
        if (latest.locked) {
            this.confirmedLock = true;
            this.update({ warningcount: count });
            this.lockLocally(ended ? 'This attempt has ended. An unlock code cannot extend the examination deadline.' :
                latest.lockreason === 'face_anomalies' ?
                'The test is locked after three face-detection alerts. Ask the test creator for a one-use unlock code.' :
                'The test is locked after five minutes away. Ask the test creator for a one-use unlock code.');
        } else if (wasLocked && this.confirmedLock) {
            this.confirmedLock = false;
            this.warningIds.clear();
            this.awaySince = this.foreground ? undefined : performance.now();
            this.update({ locked: false, warningcount: count, protectionLost: true,
                message: 'Your teacher unlocked this test. Retry protection to continue. The timer has kept running.' });
        } else if (!wasLocked) {
            this.update({ locked: false, warningcount: Math.max(count, this.status.value.warningcount ?? 0) });
        }
    }

    /** Presence requests are ordered so a delayed background request cannot overtake a later foreground request. */
    private setPresence(foreground: boolean): Promise<void> {
        const site = this.site;
        const session = this.session;
        const run = this.lifecycle;
        if (!site || !session) { return Promise.resolve(); }
        this.foreground = foreground;
        const revision = ++this.presenceRevision;
        this.verifiedPresence = false;
        this.awaySince = foreground ? this.awaySince : this.awaySince ?? performance.now();
        if (!foreground && !this.status.value.locked && !session.policy.exempt) {
            this.update({ protectionLost: true,
                message: 'Return within five minutes or this test will lock. The timer continues.' });
        }
        this.nextServerCheck = 0;
        this.presenceTask = this.presenceTask.catch(() => undefined).then(async () => {
            if (run !== this.lifecycle) { return undefined; }
            const started = performance.now();
            const latest = await site.write<DokimosSession>('local_dokimos_set_presence', {
                attemptid: session.attemptid, foreground,
            });
            if (run !== this.lifecycle) { return undefined; }
            this.applySnapshot(latest, started);
            if (revision === this.presenceRevision) {
                this.verifiedPresence = true;
                if (foreground && !this.status.value.locked) {
                    this.awaySince = undefined;
                    if (!this.session?.policy.requirecamera && !this.storageFault) {
                        this.update({ protectionLost: false, message: 'Protection active · three face alerts lock the test' });
                    }
                }
            }

            return undefined;
        }).catch(() => {
            if (run === this.lifecycle && !this.status.value.locked) {
                this.update({ protectionLost: true, message: 'Reconnect to verify this test before continuing.' });
            }
        });

        return this.presenceTask;
    }

    /**
     * Native failures pause editing while the server-authoritative examination timer continues.
     *
     * @param event Native observation for the current session.
     */
    private observe(event: DokimosNativeEvent): void {
        if (event.type === 'app_backgrounded') { void this.setPresence(false); }
        if (event.type === 'app_resumed') { void this.setPresence(true); }
        if (event.type === 'status') {
            this.lastCameraStatus = performance.now();
            if (!this.storageFault && this.foreground && this.verifiedPresence && !this.status.value.locked &&
                    this.status.value.protectionLost) {
                this.update({ protectionLost: false, message: 'Camera verification restored · continue your examination' });
            }

            return;
        }
        if (this.status.value.locked) {
            void this.flush();

            return;
        }
        if (this.foreground && this.session?.policy.requirecamera && !this.session.policy.exempt &&
                ['face_absent', 'multiple_faces', 'head_deviation', 'camera_obstructed'].includes(event.type) &&
                !this.warningIds.has(event.id)) {
            this.warningIds.add(event.id);
            const count = (this.status.value.warningcount ?? 0) + 1;
            this.update({ warningcount: count,
                message: `Warning ${count} of 3: ${event.type.replace(/_/g, ' ')}. Three face alerts lock the test.` });
            if (count >= 3) {
                this.lockLocally('The test is locked after three face alerts. Synchronizing the lock with your teacher.');
            }
            void this.flush();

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
        if (this.status.value.locked) { throw new Error('Only a one-use code from the test creator can unlock this attempt.'); }
        await this.setPresence(!document.hidden);
        if (!this.verifiedPresence) { throw new Error('Reconnect to the server before retrying protection.'); }
        if (this.status.value.locked || !this.foreground) {
            throw new Error('Return to the test and ask your teacher to unlock it.');
        }
        if (this.storageFault) {
            const key = dokimosStorageKey(this.siteId, 'storagecheck', this.session.id);
            await bridge.secureSet(key, 'verified');
            await bridge.secureRemove(key);
            this.storageFault = false;
        }
        if (!this.monitoring) {
            await this.startMonitor(this.session);
        } else if (this.session.policy.requirecamera && !this.session.policy.exempt) {
            const permission = await bridge.requestCameraPermission() as { granted: boolean };
            if (!permission.granted) { throw new Error('Enable camera permission or contact your examiner for an accommodation.'); }
            await bridge.resumeCamera();
            this.cameraSuspendedForLock = false;
        }
        if (run === this.lifecycle) {
            this.lastCameraStatus = performance.now();
            this.update({ protectionLost: false, message: 'Device protection restored' });
            await this.flush();
        }
    }

    /** Redeem only the code issued for this authenticated student's current attempt; never persist the plaintext code. */
    async unlock(token: string): Promise<void> {
        const site = this.site;
        const session = this.session;
        const run = this.lifecycle;
        if (!site || !session || site.getId() !== CoreSites.getCurrentSiteId()) {
            throw new Error('Open your examination before entering its unlock code.');
        }
        const started = performance.now();
        const latest = await site.write<DokimosSession>('local_dokimos_redeem_unlock', { sessionid: session.id, token });
        if (run !== this.lifecycle || site.getId() !== CoreSites.getCurrentSiteId()) { return; }
        this.confirmedLock = true;
        this.applySnapshot(latest, started);
        this.awaySince = undefined;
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
            if (uploaded > 0 || performance.now() >= this.nextServerCheck) {
                await this.presenceTask;
                const started = performance.now();
                const latest = await site.write<DokimosSession>('local_dokimos_get_session', {
                    attemptid: session.attemptid, foreground: this.foreground,
                });
                if (run !== this.lifecycle) { return; }
                this.applySnapshot(latest, started);
                this.nextServerCheck = performance.now() + 30000;
            }
            this.failures = 0;
        } catch {
            if (run === this.lifecycle) {
                this.failures++;
                if (!this.status.value.protectionLost && !this.status.value.locked) {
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
        // Best effort on navigation; a killed app/browser is enforced by the server's missing-heartbeat deadline.
        if (this.site && this.session) {
            void this.site.write('local_dokimos_set_presence', {
                attemptid: this.session.attemptid, foreground: false,
            }).catch(() => undefined);
        }
        const run = ++this.lifecycle;
        clearTimeout(this.timer);
        clearInterval(this.ticker);
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        document.removeEventListener('visibilitychange', this.visibilityListener);
        window.removeEventListener('pagehide', this.pageHideListener);
        ['copy', 'cut', 'paste'].forEach(name => document.removeEventListener(name, this.clipboardListener, true));
        this.session = undefined;
        this.site = undefined;
        this.siteId = undefined;
        this.monitoring = false;
        this.cameraSuspendedForLock = false;
        this.warningIds.clear();
        await dokimosNative()?.stop();
        if (run === this.lifecycle) {
            this.status.next({ active: false, message: '', pending: 0, protectionLost: false, locked: false, warningcount: 0 });
        }
    }

    private update(status: Partial<DokimosRuntimeStatus>): void {
        NgZone.run(() => this.status.next({ ...this.status.value, ...status }));
    }

}

export const DokimosExamRuntime = makeSingleton(DokimosExamRuntimeService);
