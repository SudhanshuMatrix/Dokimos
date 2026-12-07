<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;
defined('MOODLE_INTERNAL') || die();

/** Shared deletion order for privacy requests, module deletion and timed retention. */
final class retention {
    public static function delete_session(int $sessionid): void {
        global $DB;
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid]);
        if (!$session) {
            return;
        }
        $transaction = $DB->start_delegated_transaction();
        $DB->delete_records_select('local_dokimos_review',
            'eventid IN (SELECT id FROM {local_dokimos_event} WHERE sessionid = :sessionid)', ['sessionid' => $sessionid]);
        $DB->delete_records('local_dokimos_unlock', ['sessionid' => $sessionid]);
        $DB->delete_records('local_dokimos_event', ['sessionid' => $sessionid]);
        $DB->delete_records('local_dokimos_session', ['id' => $sessionid]);
        $DB->delete_records('local_dokimos_grant', ['id' => $session->grantid]);
        $transaction->allow_commit();
    }

    public static function purge(int $now): int {
        global $DB;
        // A running attempt is not expired by a metadata clean-up job; Moodle's quiz cron governs its state.
        $expired = $DB->get_records_sql("SELECT s.id FROM {local_dokimos_session} s
            LEFT JOIN {quiz_attempts} qa ON qa.id = s.attemptid
            WHERE s.retainuntil < :now AND (qa.id IS NULL OR qa.state IN ('finished', 'abandoned'))
            ORDER BY s.id", ['now' => $now], 0, 1000);
        foreach ($expired as $session) {
            self::delete_session((int)$session->id);
        }
        // Preserve a grant when core start succeeded but the client disconnected before binding.
        // Its expiry prevents new starts; a live attempt with a server start inside that window can recover.
        $unused = $DB->get_fieldset_sql("SELECT g.id FROM {local_dokimos_grant} g
            WHERE g.attemptid = 0 AND g.expires < :since
              AND NOT EXISTS (SELECT 1 FROM {quiz_attempts} a
                  WHERE a.quiz = g.quizid AND a.userid = g.userid AND a.preview = 0
                    AND a.state IN ('inprogress', 'overdue')
                    AND a.timestart >= g.timecreated - 5 AND a.timestart <= g.expires)
            ORDER BY g.id", ['since' => $now - 900], 0, 1000);
        $DB->delete_records_list('local_dokimos_grant', 'id', $unused);
        $DB->delete_records_select('local_dokimos_exemption', 'expires > 0 AND expires < :now', ['now' => $now]);
        return count($expired);
    }
}
