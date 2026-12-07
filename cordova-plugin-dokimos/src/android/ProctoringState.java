// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Pure state machine: flags are observations for review, never grading decisions. */
public final class ProctoringState {
    private final Map<String, Long> thresholds = new HashMap<>();
    private final Map<String, Long> started = new HashMap<>();
    private final Map<String, Long> emitted = new HashMap<>();
    private final long cooldown;
    private long lastSample = -1;

    public ProctoringState(long absence, long multiple, long head, long obstruction, long cooldown) {
        thresholds.put("face_absent", valid(absence, 1000, 300000));
        thresholds.put("multiple_faces", valid(multiple, 1000, 300000));
        thresholds.put("head_deviation", valid(head, 1000, 300000));
        thresholds.put("camera_obstructed", valid(obstruction, 1000, 300000));
        this.cooldown = valid(cooldown, 1000, 600000);
    }

    private static long valid(long value, long minimum, long maximum) {
        if (value < minimum || value > maximum) {
            throw new IllegalArgumentException("Proctoring threshold outside supported range");
        }
        return value;
    }

    public synchronized List<String> observe(long now, int faceCount, boolean headDeviation, boolean obstructed) {
        if (now < 0 || faceCount < 0) { throw new IllegalArgumentException("Invalid observation"); }
        // Camera pauses and old/out-of-order samples cannot imply continuous suspicious activity.
        if (lastSample >= 0 && (now < lastSample || now - lastSample > 2000)) {
            started.clear();
        }
        lastSample = now;
        List<String> result = new ArrayList<>();
        check("camera_obstructed", obstructed, now, result);
        check("face_absent", !obstructed && faceCount == 0, now, result);
        check("multiple_faces", !obstructed && faceCount > 1, now, result);
        check("head_deviation", !obstructed && faceCount == 1 && headDeviation, now, result);
        return result;
    }

    private void check(String type, boolean condition, long now, List<String> result) {
        if (!condition) { started.remove(type); return; }
        if (!started.containsKey(type)) { started.put(type, now); }
        Long previous = emitted.get(type);
        if (now - started.get(type) >= thresholds.get(type) && (previous == null || now - previous >= cooldown)) {
            emitted.put(type, now);
            result.add(type);
        }
    }

    /** Only the current uninterrupted observation interval contributes to a server-confirmed alert. */
    public synchronized long durationMs(String type, long now) {
        Long beginning = started.get(type);
        return beginning == null || now < beginning ? 0 : Math.min(86400000L, now - beginning);
    }

    public synchronized void pause() { started.clear(); lastSample = -1; }
}
