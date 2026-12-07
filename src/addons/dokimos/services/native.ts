// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

import { dokimosBrowser } from './browser';

export type DokimosNativeEvent = {
    id: string;
    type: string;
    sessionId: string;
    timestamp: number;
    elapsedMs: number;
    details: Record<string, unknown>;
};

export type DokimosNativeBridge = {
    capabilities(): Promise<Record<string, unknown>>;
    requestCameraPermission(): Promise<unknown>;
    start(options: Record<string, unknown>): Promise<unknown>;
    stop(): Promise<unknown>;
    pauseCamera(): Promise<void>;
    resumeCamera(): Promise<void>;
    setPreview(rect: { x: number; y: number; width: number; height: number }): Promise<unknown>;
    subscribe(onEvent: (event: DokimosNativeEvent) => void, onError?: (error: unknown) => void): () => void;
    pendingEvents(): Promise<DokimosNativeEvent[]>;
    acknowledgeEvents(ids: string[]): Promise<void>;
    secureGet(key: string): Promise<string | null>;
    secureSet(key: string, value: string): Promise<void>;
    secureRemove(key: string): Promise<void>;
    secureClearPrefix(prefix: string): Promise<void>;
};

/**
 * Prefer Android protections; supported browsers use local inference and encrypted storage
 * with explicitly limited capabilities (no native screenshot or kiosk protection).
 *
 * @returns Android plugin or the supported browser protection bridge.
 */
export function dokimosNative(): DokimosNativeBridge | undefined {
    return (window as unknown as { cordova?: { plugins?: { dokimos?: DokimosNativeBridge } } }).cordova?.plugins?.dokimos ??
        dokimosBrowser();
}

/**
 * Scope every encrypted record to the authenticated Moodle site, user and attempt.
 *
 * @param siteId Authenticated Moodle site and user namespace.
 * @param kind Type of sensitive record.
 * @param id Examination or session identifier.
 * @returns Stable namespaced encrypted-storage key.
 */
export function dokimosStorageKey(siteId: string, kind: string, id: string | number): string {
    return `dokimos:${siteId}:${kind}:${id}`;
}
