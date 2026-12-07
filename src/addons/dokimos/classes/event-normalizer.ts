// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { DokimosNativeEvent } from '../services/native';

export type DokimosUploadEvent = { eventid: string; type: string; occurredat: number; details: string };

const eventTypes = new Set([
    'face_absent', 'multiple_faces', 'head_deviation', 'camera_obstructed', 'camera_error', 'permission_denied',
    'app_backgrounded', 'app_resumed', 'split_screen', 'camera_paused', 'camera_resumed', 'storage_error',
]);
const cameraObservations = new Set(['face_absent', 'multiple_faces', 'head_deviation', 'camera_obstructed']);
const lifecycleObservations = new Set(['app_backgrounded', 'app_resumed', 'split_screen', 'camera_paused', 'camera_resumed']);
const reasons = new Set(['permission_denied', 'camera_unavailable', 'model_unavailable', 'interrupted', 'unknown',
    'answer_photo', 'activity_pause', 'activity_resume']);

/**
 * Convert native diagnostics into the backend's bounded metadata schema; never forward free text or camera data.
 * The result is deterministic so an interrupted upload can retry the same event ID without changing its payload.
 *
 * @param event Native event.
 * @param scope Exact authenticated site and session scope.
 * @returns Metadata conforming to the backend allow-list.
 */
export function normalizeDokimosEvent(event: DokimosNativeEvent, scope: string): DokimosUploadEvent {
    if (event.sessionId !== scope || !eventTypes.has(event.type) || !/^[a-zA-Z0-9_-]{16,64}$/.test(event.id) ||
            !Number.isFinite(event.timestamp) || event.timestamp <= 0) {
        throw new Error('Invalid or incorrectly scoped native examination event.');
    }
    const details: Record<string, number | string> = {
        source: cameraObservations.has(event.type) ? 'mediapipe' : lifecycleObservations.has(event.type) ? 'lifecycle' : 'native',
    };
    const numeric = (key: string, value: unknown, minimum: number, maximum: number): void => {
        if (typeof value === 'number' && Number.isFinite(value)) {
            details[key] = Math.min(maximum, Math.max(minimum, value));
        }
    };
    if (cameraObservations.has(event.type)) {
        numeric('durationms', event.details.durationMs, 0, 86400000);
        numeric('facecount', event.details.faceCount, 0, 100);
        numeric('roll', event.details.rollDegrees, -180, 180);
        numeric('offset', typeof event.details.noseOffset === 'number' ? event.details.noseOffset * 100 : undefined, 0, 100);
        numeric('brightness', event.details.luminance, 0, 255);
    }
    if (typeof event.details.reason === 'string' && reasons.has(event.details.reason)) {
        details.reason = event.details.reason;
    } else if (event.type === 'permission_denied') {
        details.reason = 'permission_denied';
    } else if (event.type === 'camera_error') {
        details.reason = event.details.code === 'PROCTORING_UNAVAILABLE' ? 'model_unavailable' : 'camera_unavailable';
    } else if (event.type === 'storage_error') {
        details.reason = 'interrupted';
    }

    return { eventid: event.id, type: event.type, occurredat: Math.floor(event.timestamp / 1000),
        details: JSON.stringify(details) };
}

/**
 * Face verification requires fresh, continuous successful observations and resets on lifecycle/error events.
 */
export class DokimosFaceVerification {

    private stableSince?: number;
    private lastObservation?: number;
    private faceCount?: number;
    private clear = false;

    constructor(private readonly now: () => number = () => performance.now()) {}

    /**
     * Consume native status; interruption cannot preserve a prior pass.
     *
     * @param event Native camera status or lifecycle observation.
     */
    observe(event: Pick<DokimosNativeEvent, 'type' | 'details'>): void {
        if (event.type !== 'status') {
            if (['app_backgrounded', 'app_resumed', 'camera_paused', 'camera_resumed', 'camera_error',
                'permission_denied', 'storage_error'].includes(event.type)) {
                this.reset();
            }

            return;
        }
        const now = this.now();
        if (this.lastObservation !== undefined && now - this.lastObservation > 2500) {
            this.stableSince = undefined;
        }
        this.lastObservation = now;
        this.faceCount = typeof event.details.faceCount === 'number' ? event.details.faceCount : undefined;
        this.clear = this.faceCount === 1 && event.details.obstructed === false;
        if (this.clear) {
            this.stableSince ??= now;
        } else {
            this.stableSince = undefined;
        }
    }

    /**
     * Readiness expires even when a camera dies without delivering a final callback.
     *
     * @returns Whether a fresh continuous camera check has passed.
     */
    get ready(): boolean {
        const now = this.now();

        return this.clear && this.stableSince !== undefined && this.lastObservation !== undefined &&
            now - this.stableSince >= 1500 && now - this.lastObservation <= 2500;
    }

    /**
     * Last native face count for accessible feedback.
     *
     * @returns Last detected count, or undefined after interruption.
     */
    get count(): number | undefined {
        return this.faceCount;
    }

    /** Clear every prior observation on navigation, permission changes and a new verification. */
    reset(): void {
        this.stableSince = undefined;
        this.lastObservation = undefined;
        this.faceCount = undefined;
        this.clear = false;
    }

}
