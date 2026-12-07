<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;
defined('MOODLE_INTERNAL') || die();

/** Capability- and group-scoped review queries and append-only examiner assessments. */
final class reviews {
    /** Live Moodle states and last-contact times; camera events are advisory client assertions. */
    public static function live_sessions(int $quizid, int $page = 0): array {
        global $DB, $CFG;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        if ($page < 0) {
            throw new \invalid_parameter_exception('Invalid pagination.');
        }
        [$where, $params] = self::scope($quizid);
        $records = $DB->get_records_sql("SELECT s.*, qa.state AS attemptstate, u.firstname, u.lastname,
                u.middlename, u.alternatename, u.firstnamephonetic, u.lastnamephonetic,
                (SELECT COUNT(1) FROM {local_dokimos_event} e WHERE e.sessionid = s.id AND
                    e.type IN ('face_absent', 'multiple_faces', 'head_deviation', 'camera_obstructed', 'app_backgrounded')) AS flagcount
            FROM {local_dokimos_session} s JOIN {quiz_attempts} qa ON qa.id = s.attemptid
            JOIN {user} u ON u.id = s.userid WHERE $where ORDER BY s.lastseen DESC, s.id DESC",
            $params, $page * 100, 100);
        $result = [];
        foreach ($records as $record) {
            $lock = sessions::lock('attempt:' . $record->attemptid);
            try {
                $current = $DB->get_record('local_dokimos_session', ['id' => $record->id], '*', MUST_EXIST);
                protection::enforce($current, \mod_quiz\quiz_attempt::create((int)$record->attemptid));
                foreach (['locked', 'lockreason', 'warningcount', 'backgroundsince', 'lockedat', 'unlockcount', 'lastseen'] as $field) {
                    $record->$field = $current->$field;
                }
            } finally { $lock->release(); }
            $policy = json_decode($record->policyjson, true, 16, JSON_THROW_ON_ERROR);
            $result[] = [
                'id' => (int)$record->id, 'userid' => (int)$record->userid,
                'locked' => !empty($record->locked), 'lockreason' => (string)$record->lockreason,
                'warningcount' => (int)$record->warningcount, 'backgroundsince' => (int)$record->backgroundsince,
                'lockedat' => (int)$record->lockedat, 'unlockcount' => (int)$record->unlockcount,
                'attemptid' => (int)$record->attemptid,
                'fullname' => fullname($record), 'state' => $record->attemptstate,
                'lastseen' => (int)$record->lastseen, 'flagcount' => (int)$record->flagcount,
                'attention' => $record->flagcount >= $policy['warningsbeforeflag'],
            ];
        }
        return $result;
    }

    /** SQL predicate applied before pagination and counts, so group membership cannot leak. */
    private static function scope(int $quizid): array {
        global $USER, $DB;
        $context = policy::context($quizid, 'local/dokimos:review');
        require_capability('mod/quiz:viewreports', $context);
        $cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
        $sql = 's.quizid = :quizid';
        $params = ['quizid' => $quizid];
        if ((int)groups_get_activity_groupmode($cm) === SEPARATEGROUPS &&
                !has_capability('moodle/site:accessallgroups', $context)) {
            $groups = groups_get_all_groups($cm->course, $USER->id, $cm->groupingid, 'g.id');
            if (!$groups) {
                $sql .= ' AND 1 = 0';
            } else {
                [$insql, $inparams] = $DB->get_in_or_equal(array_keys($groups), SQL_PARAMS_NAMED, 'group');
                $sql .= " AND EXISTS (SELECT 1 FROM {groups_members} gm WHERE gm.userid = s.userid AND gm.groupid $insql)";
                $params += $inparams;
            }
        }
        return [$sql, $params];
    }

    /** No event means no inference: an active session with no reported flags is not certified honest. */
    public static function get(int $quizid, int $page = 0, int $pagesize = 50): array {
        global $DB;
        if ($page < 0 || $pagesize < 1 || $pagesize > 100) {
            throw new \invalid_parameter_exception('Invalid pagination.');
        }
        [$where, $params] = self::scope($quizid);
        $from = '{local_dokimos_event} e JOIN {local_dokimos_session} s ON s.id = e.sessionid';
        $total = $DB->count_records_sql("SELECT COUNT(1) FROM $from WHERE $where", $params);
        $records = $DB->get_records_sql("SELECT e.*, s.attemptid, u.firstname, u.lastname, u.middlename,
                u.alternatename, u.firstnamephonetic, u.lastnamephonetic
            FROM $from JOIN {user} u ON u.id = e.userid
            WHERE $where ORDER BY e.receivedat DESC, e.id DESC", $params, $page * $pagesize, $pagesize);
        $events = [];
        foreach ($records as $record) {
            $latest = $DB->get_records('local_dokimos_review', ['eventid' => $record->id], 'id DESC', '*', 0, 1);
            $review = $latest ? reset($latest) : null;
            $events[] = [
                'id' => (int)$record->id, 'eventid' => $record->eventid, 'sessionid' => (int)$record->sessionid,
                'attemptid' => (int)$record->attemptid, 'userid' => (int)$record->userid,
                'fullname' => fullname($record), 'type' => $record->type,
                'occurredat' => (int)$record->occurredat, 'receivedat' => (int)$record->receivedat,
                'details' => $record->details, 'disposition' => $review ? $review->disposition : 'unreviewed',
                'note' => $review ? $review->note : '', 'reviewedat' => $review ? (int)$review->timecreated : 0,
            ];
        }
        $summary = [
            'sessions' => $DB->count_records_sql("SELECT COUNT(1) FROM {local_dokimos_session} s WHERE $where", $params),
            'active' => $DB->count_records_sql("SELECT COUNT(1) FROM {local_dokimos_session} s
                JOIN {quiz_attempts} qa ON qa.id = s.attemptid WHERE $where AND qa.state = 'inprogress'", $params),
            'events' => $total,
            'unreviewed' => $DB->count_records_sql("SELECT COUNT(1) FROM $from WHERE $where
                AND NOT EXISTS (SELECT 1 FROM {local_dokimos_review} r WHERE r.eventid = e.id)", $params),
        ];
        return ['total' => $total, 'page' => $page, 'events' => $events, 'summary' => $summary];
    }

    /** Human decisions are immutable rows; Moodle grades are untouched. */
    public static function review(int $eventid, string $disposition, string $note): array {
        global $DB, $USER;
        if (!in_array($disposition, ['cleared', 'needsfollowup', 'accommodation'], true) ||
                \core_text::strlen($note) > 2000) {
            throw new \invalid_parameter_exception('Invalid review decision or note.');
        }
        $event = $DB->get_record('local_dokimos_event', ['id' => $eventid], '*', MUST_EXIST);
        $session = $DB->get_record('local_dokimos_session', ['id' => $event->sessionid], '*', MUST_EXIST);
        $context = policy::require_review_user((int)$session->quizid, (int)$event->userid);
        $review = (object)[
            'eventid' => $eventid, 'reviewerid' => $USER->id, 'disposition' => $disposition,
            'note' => $note, 'timecreated' => time(),
        ];
        $review->id = $DB->insert_record('local_dokimos_review', $review);
        \local_dokimos\event\event_reviewed::create([
            'context' => $context, 'objectid' => $review->id, 'relateduserid' => $event->userid,
            'other' => ['quizid' => (int)$session->quizid, 'disposition' => $disposition],
        ])->trigger();
        return ['id' => (int)$review->id, 'disposition' => $disposition, 'timecreated' => (int)$review->timecreated];
    }
}
