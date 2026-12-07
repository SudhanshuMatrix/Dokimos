// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import type { FaceDetector } from '@mediapipe/tasks-vision';
import type { DokimosNativeBridge, DokimosNativeEvent } from './native';
import { DokimosBrowserStorage } from './browser-storage';
import { DokimosBrowserProctoring, DokimosBrowserObservation } from './browser-proctoring';

const eventPrefix = 'dokimos:browser-events:';

/** Local browser checks with explicit capability limits; camera images never leave this object. */
export class DokimosBrowserBridge implements DokimosNativeBridge {

    private storage = new DokimosBrowserStorage();
    private listeners = new Set<(event: DokimosNativeEvent) => void>();
    private errors = new Set<(error: unknown) => void>();
    private memory = new Map<string, DokimosNativeEvent>();
    private writes: Promise<void> = Promise.resolve();
    private detector?: FaceDetector;
    private stream?: MediaStream;
    private video?: HTMLVideoElement;
    private canvas?: HTMLCanvasElement;
    private timer?: ReturnType<typeof setTimeout>;
    private active = false;
    private paused = false;
    private cameraRequired = false;
    private sessionId = '';
    private began = 0;
    private timestamp = 0;
    private generation = 0;
    private cameraGeneration = 0;
    private lastStatus = -Infinity;
    private cameraStarted = 0;
    private lastVideoFrame = 0;
    private videoFrameCallback?: number;
    private state = new DokimosBrowserProctoring();
    private rect = { x: 12, y: 72, width: 96, height: 128 };
    private visibility = (): void => { void this.visibilityChanged(); };
    private pageHide = (): void => {
        if (!this.active) { return; }
        this.closeCamera();
        void this.emit('app_backgrounded', { reason: 'activity_pause' });
    };

    async capabilities(): Promise<Record<string, unknown>> {
        await this.storage.ready();

        return { native: false, platform: 'browser', encryptedStorage: true, secureScreen: false,
            faceDetection: true, managedKiosk: false, identityRecognition: false };
    }

    async requestCameraPermission(): Promise<{ granted: boolean }> {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
            stream.getTracks().forEach(track => track.stop());

            return { granted: true };
        } catch {
            return { granted: false };
        }
    }

    async start(options: Record<string, unknown>): Promise<unknown> {
        await this.stop();
        if (options.secureScreen) {
            throw new Error('Browser exams cannot block screenshots. Ask your teacher to disable ' +
                'the Android-only screen requirement.');
        }
        if (typeof options.sessionId !== 'string' || !options.sessionId || options.sessionId.length > 256) {
            throw new Error('A verified examination session is required.');
        }
        await this.storage.ready();
        this.sessionId = options.sessionId;
        this.began = performance.now();
        this.timestamp = typeof options.serverTimeMs === 'number' && Number.isFinite(options.serverTimeMs) ?
            options.serverTimeMs : Date.now();
        this.state = new DokimosBrowserProctoring(options.thresholds as Record<string, unknown> | undefined);
        this.cameraRequired = options.proctoring !== false;
        this.paused = false;
        this.active = true;
        this.generation++;
        const run = this.generation;
        this.lastStatus = -Infinity;
        if (options.preview) { await this.setPreview(options.preview as typeof this.rect); }
        document.addEventListener('visibilitychange', this.visibility);
        window.addEventListener('pagehide', this.pageHide);
        try {
            if (this.cameraRequired && !document.hidden) { await this.openCamera(); }
        } catch (error) {
            if (run === this.generation) {
                await this.emit('camera_error', { reason: 'camera_unavailable' });
                await this.stop();
            }
            throw error;
        }

        return { active: true, proctoring: this.cameraRequired };
    }

    async stop(): Promise<void> {
        this.active = false;
        this.generation++;
        document.removeEventListener('visibilitychange', this.visibility);
        window.removeEventListener('pagehide', this.pageHide);
        this.closeCamera();
        this.detector?.close();
        this.detector = undefined;
    }

    async pauseCamera(): Promise<void> {
        this.paused = true;
        this.closeCamera();
        if (this.active) { await this.emit('camera_paused', { reason: 'answer_photo' }); }
    }

    async resumeCamera(): Promise<void> {
        if (!this.active) { throw new Error('Open the examination before resuming its camera.'); }
        this.paused = false;
        if (this.cameraRequired && !document.hidden) { await this.openCamera(); }
    }

    async setPreview(rect: { x: number; y: number; width: number; height: number }): Promise<unknown> {
        if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width < 1 || rect.height < 1) {
            throw new Error('Invalid camera preview dimensions.');
        }
        this.rect = { x: Math.max(0, rect.x), y: Math.max(0, rect.y),
            width: Math.min(640, rect.width), height: Math.min(640, rect.height) };
        if (this.video) { this.positionPreview(this.video); }

        return { visible: !!this.video };
    }

    subscribe(onEvent: (event: DokimosNativeEvent) => void, onError?: (error: unknown) => void): () => void {
        this.listeners.add(onEvent);
        if (onError) { this.errors.add(onError); }

        return () => {
            this.listeners.delete(onEvent);
            if (onError) { this.errors.delete(onError); }
        };
    }

    async pendingEvents(): Promise<DokimosNativeEvent[]> {
        await this.writes;
        const result = new Map(this.memory);
        for (const key of await this.storage.keys(eventPrefix)) {
            const value = await this.storage.get(key);
            if (!value) { continue; }
            const event: DokimosNativeEvent = JSON.parse(value);
            if (typeof event.id !== 'string' || typeof event.sessionId !== 'string') {
                throw new Error('An encrypted monitoring record is invalid. Contact your examiner.');
            }
            result.set(event.id, event);
        }

        return [...result.values()].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
    }

    async acknowledgeEvents(ids: string[]): Promise<void> {
        await this.writes;
        await this.storage.remove(ids.map(id => `${eventPrefix}${id}`));
        ids.forEach(id => this.memory.delete(id));
    }

    async secureGet(key: string): Promise<string | null> { return this.storage.get(key); }
    async secureSet(key: string, value: string): Promise<void> { await this.storage.set(key, value); }
    async secureRemove(key: string): Promise<void> { await this.storage.remove([key]); }
    async secureClearPrefix(prefix: string): Promise<void> { await this.storage.remove(await this.storage.keys(prefix)); }

    private async emit(type: string, details: Record<string, unknown>, persist = true): Promise<void> {
        const elapsedMs = Math.max(0, performance.now() - this.began);
        const event: DokimosNativeEvent = { id: crypto.randomUUID(), type, sessionId: this.sessionId,
            timestamp: this.timestamp + elapsedMs, elapsedMs, details };
        if (persist) {
            this.memory.set(event.id, event);
            this.writes = this.writes.then(() => this.storage.set(`${eventPrefix}${event.id}`, JSON.stringify(event)))
                .catch(error => {
                    this.errors.forEach(callback => callback(error));
                    void this.emit('storage_error', { reason: 'interrupted' }, false);
                });
            await this.writes;
        }
        this.listeners.forEach(callback => callback(event));
    }

    private async visibilityChanged(): Promise<void> {
        if (!this.active) { return; }
        const run = this.generation;
        if (document.hidden) {
            this.closeCamera();
            await this.emit('app_backgrounded', { reason: 'activity_pause' });
        } else {
            await this.emit('app_resumed', { reason: 'activity_resume' });
            if (run !== this.generation || this.paused || !this.cameraRequired) { return; }
            try { await this.openCamera(); }
            catch {
                if (run === this.generation) { await this.emit('camera_error', { reason: 'camera_unavailable' }); }
            }
        }
    }

    private closeCamera(): void {
        this.cameraGeneration++;
        clearTimeout(this.timer);
        this.state.pause();
        this.stream?.getTracks().forEach(track => track.stop());
        this.stream = undefined;
        if (this.video) {
            if (this.videoFrameCallback !== undefined) { this.video.cancelVideoFrameCallback?.(this.videoFrameCallback); }
            this.video.srcObject = null;
            this.video.remove();
        }
        this.videoFrameCallback = undefined;
        this.video = undefined;
        this.canvas = undefined;
    }

    private positionPreview(video: HTMLVideoElement): void {
        Object.assign(video.style, { position: 'fixed', left: `${this.rect.x}px`, top: `${this.rect.y}px`,
            width: `${this.rect.width}px`, height: `${this.rect.height}px`, objectFit: 'cover', transform: 'scaleX(-1)',
            borderRadius: '10px', zIndex: '100000', pointerEvents: 'none', background: '#111' });
    }

    private async openCamera(): Promise<void> {
        this.closeCamera();
        const run = this.generation;
        const camera = this.cameraGeneration;
        const current = (): boolean => this.active && run === this.generation && camera === this.cameraGeneration &&
            !document.hidden && !this.paused;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
            video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } });
        if (!current()) {
            stream.getTracks().forEach(track => track.stop());

            return;
        }
        this.stream = stream;
        this.cameraStarted = performance.now();
        this.lastVideoFrame = this.cameraStarted;
        stream.getVideoTracks().forEach(track => {
            const interrupted = (): void => {
                if (!current()) { return; }
                this.closeCamera();
                void this.emit('camera_error', { reason: 'interrupted' });
            };
            track.addEventListener('ended', interrupted, { once: true });
            track.addEventListener('mute', interrupted, { once: true });
        });
        const video = document.createElement('video');
        video.autoplay = true;
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('aria-label', 'Local examination camera preview');
        this.positionPreview(video);
        this.video = video;
        document.body.append(video);
        video.srcObject = stream;
        try {
            await video.play();
            if (!current()) { return; }
            if (!this.detector) {
                const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision');
                const files = await FilesetResolver.forVisionTasks('assets/dokimos/browser/wasm');
                const detector = await FaceDetector.createFromOptions(files, {
                    baseOptions: { modelAssetPath: 'assets/dokimos/browser/blaze_face_short_range.tflite', delegate: 'CPU' },
                    runningMode: 'VIDEO', minDetectionConfidence: 0.6,
                });
                if (!current()) {
                    detector.close();

                    return;
                }
                this.detector = detector;
            }
            this.canvas = document.createElement('canvas');
            this.canvas.width = 32;
            this.canvas.height = 24;
            await this.emit('camera_resumed', { reason: 'activity_resume' });
            if (!current()) { return; }
            if (typeof video.requestVideoFrameCallback === 'function') {
                let first = true;
                const frame = (): void => {
                    if (!current()) { return; }
                    this.lastVideoFrame = performance.now();
                    this.videoFrameCallback = video.requestVideoFrameCallback(frame);
                    if (first) {
                        first = false;
                        clearTimeout(this.timer);
                        this.sample(current);
                    }
                };
                this.videoFrameCallback = video.requestVideoFrameCallback(frame);
                this.timer = setTimeout(() => {
                    if (!current()) { return; }
                    this.closeCamera();
                    void this.emit('camera_error', { reason: 'camera_unavailable' });
                }, 10000);
            } else {
                this.sample(current);
            }
        } catch (error) {
            if (current()) { this.closeCamera(); }
            throw error;
        }
    }

    private sample(current: () => boolean): void {
        if (!current() || !this.video || !this.detector || !this.canvas) { return; }
        if (this.video.readyState < 2 || !this.video.videoWidth) {
            if (performance.now() - this.cameraStarted >= 10000) {
                this.closeCamera();
                void this.emit('camera_error', { reason: 'camera_unavailable' });
            } else {
                this.timer = setTimeout(() => this.sample(current), 100);
            }

            return;
        }
        try {
            const now = performance.now();
            if (typeof this.video.requestVideoFrameCallback === 'function' && now - this.lastVideoFrame > 2500) {
                throw new Error('Camera frames stopped.');
            }
            const result = this.detector.detectForVideo(this.video, now);
            const context = this.canvas.getContext('2d', { willReadFrequently: true });
            if (!context) { throw new Error('Camera analysis is unavailable in this browser.'); }
            context.drawImage(this.video, 0, 0, 32, 24);
            const pixels = context.getImageData(0, 0, 32, 24).data;
            let sum = 0;
            let squares = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                const value = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
                sum += value;
                squares += value * value;
            }
            const luminance = sum / (pixels.length / 4);
            const variance = squares / (pixels.length / 4) - luminance * luminance;
            const observation: DokimosBrowserObservation = { faceCount: result.detections.length, rollDegrees: 0,
                noseOffset: 0, luminance, obstructed: (luminance < 20 && variance < 50) ||
                    (luminance > 245 && variance < 20) || variance < 4 };
            const points = result.detections.length === 1 ? result.detections[0].keypoints : undefined;
            if (points && points.length >= 3) {
                const dx = (points[1].x - points[0].x) * this.video.videoWidth;
                const dy = (points[1].y - points[0].y) * this.video.videoHeight;
                const length = Math.hypot(dx, dy);
                if (length > 1) {
                    let roll = Math.atan2(dy, dx) * 180 / Math.PI;
                    if (roll > 90) { roll -= 180; } else if (roll < -90) { roll += 180; }
                    const nx = (points[2].x - (points[0].x + points[1].x) / 2) * this.video.videoWidth;
                    const ny = (points[2].y - (points[0].y + points[1].y) / 2) * this.video.videoHeight;
                    observation.rollDegrees = roll;
                    observation.noseOffset = Math.abs(nx * dx + ny * dy) / (length * length);
                }
            }
            for (const alert of this.state.observe(now, observation)) {
                void this.emit(alert.type, { ...observation, durationMs: alert.durationMs });
            }
            if (now - this.lastStatus >= 1000) {
                this.lastStatus = now;
                void this.emit('status', { ...observation }, false);
            }
        } catch {
            this.closeCamera();
            void this.emit('camera_error', { reason: 'camera_unavailable' });

            return;
        }
        this.timer = setTimeout(() => this.sample(current), 250);
    }

}

let singleton: DokimosBrowserBridge | undefined;

/** Browser protections require private origin storage and a trusted camera-capable context. */
export function dokimosBrowser(): DokimosNativeBridge | undefined {
    if (typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia ||
            typeof indexedDB === 'undefined' || !crypto.subtle || !crypto.randomUUID) {
        return;
    }
    singleton ??= new DokimosBrowserBridge();

    return singleton;
}
