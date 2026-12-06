// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

/** A server-time anchor advanced by a monotonic clock, never by the device wall clock. */
export class DokimosServerClock {

    private anchor = 0;
    private serverSeconds = 0;
    private deadline = 0;

    constructor(private readonly monotonicNow: () => number = () => performance.now()) {}

    /**
     * Refresh from an authenticated server response. Network latency cannot extend a deadline.
     *
     * @param serverSeconds
     * @param deadline
     * @param requestStarted
     */
    synchronize(serverSeconds: number, deadline: number, requestStarted = this.monotonicNow()): void {
        if (!Number.isFinite(serverSeconds) || !Number.isFinite(deadline) || serverSeconds <= 0 || deadline < 0) {
            throw new Error('Invalid server clock response.');
        }
        this.serverSeconds = serverSeconds;
        this.deadline = deadline;
        this.anchor = requestStarted;
    }

    /** Unset deadlines are untimed; only the backend determines acceptance of an answer. */
    remaining(): number | undefined {
        if (!this.deadline) {
            return undefined;
        }
        const elapsed = Math.max(0, this.monotonicNow() - this.anchor) / 1000;

        return Math.max(0, Math.ceil(this.deadline - this.serverSeconds - elapsed));
    }

}

/**
 * A bounded exponential retry delay with jitter avoids synchronized reconnect bursts.
 *
 * @param failures
 * @param random
 */
export function dokimosRetryDelay(failures: number, random: () => number = Math.random): number {
    const base = Math.min(60000, 1000 * 2 ** Math.min(Math.max(failures, 0), 6));

    return Math.round(base * (0.75 + Math.min(1, Math.max(0, random())) * 0.25));
}
