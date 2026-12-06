/** SPDX-License-Identifier: Apache-2.0 */
export type ProctoringEventType = 'face_absent' | 'multiple_faces' | 'head_deviation' | 'camera_obstructed'
    | 'camera_paused' | 'camera_resumed' | 'storage_error' | 'app_backgrounded' | 'app_resumed' | 'split_screen' | 'camera_error' | 'permission_denied' | 'status';
export interface ProctoringEvent {
    id: string;
    sessionId: string;
    type: ProctoringEventType;
    /** Server-anchored UTC milliseconds when serverTimeMs is provided; backend records receipt time. */
    timestamp: number;
    /** Android monotonic milliseconds since monitoring began. */
    elapsedMs: number;
    details: Record<string, string | number | boolean>;
}
export interface PreviewRect { x: number; y: number; width: number; height: number }
export interface StartOptions {
    /** Namespace by site and server session, e.g. `${siteId}:${session.id}`. */
    sessionId: string;
    /** Authenticated Moodle UTC milliseconds, anchored to the native monotonic clock. */
    serverTimeMs?: number;
    proctoring?: boolean;
    secureScreen?: boolean;
    blockClipboard?: boolean;
    kiosk?: boolean;
    thresholds?: Partial<Record<'absenceMs' | 'multipleFacesMs' | 'headDeviationMs' | 'obstructionMs' | 'cooldownMs'
        | 'maxRollDegrees' | 'maxNoseOffset', number>>;
    preview?: PreviewRect;
}
export interface DokimosNative {
    capabilities(): Promise<{platform: 'android'; faceDetection: boolean; encryptedStorage: boolean;
        secureScreen: boolean; managedKiosk: boolean; cameraPermission: boolean; apiLevel: number;
        gazeDetection: false; identityVerification: false; objectDetection: false}>;
    requestCameraPermission(): Promise<{granted: boolean}>;
    start(options: StartOptions): Promise<{active: boolean; proctoring: boolean}>;
    stop(): Promise<void>;
    /** Release camera while the answer-photo capture UI is open; secure screen stays enabled. */
    pauseCamera(): Promise<void>;
    resumeCamera(): Promise<void>;
    setPreview(rect: PreviewRect): Promise<void>;
    secureGet(key: string): Promise<string | null>;
    secureSet(key: string, value: string): Promise<void>;
    secureRemove(key: string): Promise<void>;
    secureClearPrefix(prefix: string): Promise<void>;
    pendingEvents(): Promise<ProctoringEvent[]>;
    acknowledgeEvents(ids: string[]): Promise<void>;
    subscribe(onEvent: (event: ProctoringEvent) => void, onError?: (error: unknown) => void): () => Promise<void>;
}
declare global {
    interface CordovaPlugins { dokimos: DokimosNative }
}
