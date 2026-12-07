// SPDX-License-Identifier: Apache-2.0
package org.dokimos.exam;

public class ProctoringStateTest {
    private static void check(boolean condition, String name) {
        if (!condition) { throw new AssertionError(name); }
    }
    private static ProctoringState state() { return new ProctoringState(2000, 1000, 2000, 1000, 5000); }
    public static void main(String[] args) {
        ProctoringState absent = state();
        check(absent.observe(0, 0, false, false).isEmpty(), "No immediate absence flag");
        absent.observe(1000, 0, false, false);
        check(absent.observe(2000, 0, false, false).contains("face_absent"), "Continuous absence crosses threshold");
        check(absent.durationMs("face_absent", 2000) == 2000, "Alert reports its actual continuous duration");
        check(absent.observe(3000, 0, false, false).isEmpty(), "Cooldown suppresses duplicates");
        absent.observe(4000, 1, false, false);
        check(absent.durationMs("face_absent", 4000) == 0, "Clear observation removes the old alert duration");
        check(absent.observe(5000, 0, false, false).isEmpty(), "Presence resets continuous absence");
        ProctoringState multiple = state();
        multiple.observe(0, 2, false, false);
        check(multiple.observe(1000, 2, false, false).contains("multiple_faces"), "Multiple faces are flagged");
        check(multiple.observe(2000, 1, false, false).isEmpty(), "One face is clear");
        ProctoringState obscured = state();
        obscured.observe(0, 0, false, true);
        check(obscured.observe(1000, 0, false, true).equals(java.util.List.of("camera_obstructed")), "Obstruction does not duplicate absence");
        ProctoringState interrupted = state();
        interrupted.observe(0, 0, false, false);
        check(interrupted.observe(60000, 0, false, false).isEmpty(), "Camera outage is not continuous absence");
        interrupted.pause();
        check(interrupted.durationMs("face_absent", 61000) == 0, "Pause clears the continuous duration");
        check(interrupted.observe(61000, 0, false, false).isEmpty(), "Pause resets observations");
        ProctoringState head = state();
        head.observe(0, 1, true, false);
        head.observe(1000, 1, true, false);
        check(head.observe(2000, 1, true, false).contains("head_deviation"), "Sustained head deviation flagged");
        check(head.observe(3000, 2, true, false).isEmpty(), "Ambiguous multiple-face pose does not flag head");
        boolean invalid = false;
        try { new ProctoringState(-1, 1000, 2000, 1000, 5000); } catch (IllegalArgumentException expected) { invalid = true; }
        check(invalid, "Invalid thresholds rejected");
        System.out.println("ProctoringStateTest: 15 checks passed");
    }
}
