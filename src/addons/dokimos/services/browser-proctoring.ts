// Copyright 2026 Dokimos contributors. Licensed under the Apache License, Version 2.0.

export type DokimosBrowserObservation = {
    faceCount: number; rollDegrees: number; noseOffset: number; obstructed: boolean; luminance: number;
};

/** Sustained observations, with the same gap reset and cooldown semantics as Android. */
export class DokimosBrowserProctoring {

    private started = new Map<string, number>();
    private emitted = new Map<string, number>();
    private lastSample?: number;
    private limits: Record<string, number>;
    private cooldown: number;
    private maxRoll: number;
    private maxOffset: number;

    constructor(options: Record<string, unknown> = {}) {
        const threshold = (key: string, fallback: number, minimum: number, maximum: number): number => {
            const value = options[key] ?? fallback;
            if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
                throw new Error('Examination camera thresholds are outside the supported range.');
            }

            return value;
        };
        this.limits = Object.fromEntries([
            ['face_absent', threshold('absenceMs', 5000, 1000, 300000)],
            ['multiple_faces', threshold('multipleFacesMs', 1500, 1000, 300000)],
            ['head_deviation', threshold('headDeviationMs', 5000, 1000, 300000)],
            ['camera_obstructed', threshold('obstructionMs', 3000, 1000, 300000)],
        ]);
        this.cooldown = threshold('cooldownMs', 15000, 1000, 600000);
        this.maxRoll = threshold('maxRollDegrees', 30, 5, 90);
        this.maxOffset = threshold('maxNoseOffset', 0.4, 0.05, 2);
    }

    /** A pause cannot count toward continuous face absence or preserve a preflight pass. */
    pause(): void {
        this.started.clear();
        this.lastSample = undefined;
    }

    /** Return only anomalies sustained by fresh camera samples. */
    observe(now: number, value: DokimosBrowserObservation): { type: string; durationMs: number }[] {
        if (this.lastSample !== undefined && (now < this.lastSample || now - this.lastSample > 2000)) { this.pause(); }
        this.lastSample = now;
        const conditions: [string, boolean][] = [
            ['camera_obstructed', value.obstructed],
            ['face_absent', !value.obstructed && value.faceCount === 0],
            ['multiple_faces', !value.obstructed && value.faceCount > 1],
            ['head_deviation', !value.obstructed && value.faceCount === 1 &&
                (Math.abs(value.rollDegrees) > this.maxRoll || value.noseOffset > this.maxOffset)],
        ];
        const result: { type: string; durationMs: number }[] = [];
        conditions.forEach(([type, condition]) => {
            if (!condition) {
                this.started.delete(type);

                return;
            }
            const started = this.started.get(type) ?? now;
            this.started.set(type, started);
            const durationMs = now - started;
            const previous = this.emitted.get(type);
            if (durationMs >= this.limits[type] && (previous === undefined || now - previous >= this.cooldown)) {
                this.emitted.set(type, now);
                result.push({ type, durationMs });
            }
        });

        return result;
    }

}
