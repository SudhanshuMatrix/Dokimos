<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;
defined('MOODLE_INTERNAL') || die();
final class observer {
    public static function course_module_created(\core\event\course_module_created $event): void {
        global $DB;
        if (($event->other['modulename'] ?? '') !== 'quiz' || !$event->userid) { return; }
        $cm = $DB->get_record('course_modules', ['id' => $event->objectid]);
        if (!$cm) { return; }
        $lock = sessions::lock('owner:' . $cm->instance);
        try {
            if (!protection::owner((int)$cm->instance)) {
                $DB->insert_record('local_dokimos_owner', (object)[
                    'quizid' => $cm->instance, 'contextid' => $event->contextid,
                    'userid' => $event->userid, 'assignedby' => $event->userid, 'timecreated' => $event->timecreated,
                ]);
            }
        } finally { $lock->release(); }
    }
}
