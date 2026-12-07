<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;

use mod_quiz\quiz_attempt;
defined('MOODLE_INTERNAL') || die();

/** Attempt interruption locks. Call enforce/event only while holding the shared attempt lock. */
final class protection {
    public const ABSENCE_SECONDS = 300;
    public const ANOMALY_LIMIT = 3;
    public const TOKEN_SECONDS = 600;

    public static function applies(\stdClass $session): bool {
        $policy = json_decode($session->policyjson, true, 16, JSON_THROW_ON_ERROR);
        return !empty($policy['enabled']) && empty($policy['exempt']);
    }

    /** Never modify quiz state, answers, grades or Moodle's authoritative deadline. */
    public static function enforce(\stdClass $session, quiz_attempt $attempt, ?int $now = null): void {
        global $DB;
        $now = $now ?? time();
        if (!self::applies($session) || !empty($session->locked) || $attempt->get_state() !== quiz_attempt::IN_PROGRESS) {
            return;
        }
        $backgroundexpired = !empty($session->backgroundsince) &&
            $now - (int)$session->backgroundsince >= self::ABSENCE_SECONDS;
        if ($backgroundexpired || $now - (int)$session->lastseen >= self::ABSENCE_SECONDS) {
            self::set_locked($session, $backgroundexpired ? 'background_timeout' : 'heartbeat_timeout', $now);
            $DB->update_record('local_dokimos_session', $session);
        }
    }

    private static function set_locked(\stdClass $session, string $reason, int $now): void {
        $session->locked = 1;
        $session->lockreason = $reason;
        $session->lockedat = $now;
    }

    /** Presence is server-timed. A returning client cannot erase an elapsed interruption. */
    public static function presence(\stdClass $session, quiz_attempt $attempt, bool $foreground): void {
        global $DB;
        $now = time();
        self::enforce($session, $attempt, $now);
        if (!empty($session->locked)) {
            return;
        }
        if ($foreground) {
            if (!empty($session->backgroundsince)) {
                // Ignore delayed camera flags from the hidden interval, keeping previous warnings.
                $session->warningepoch = max((int)$session->warningepoch, $now + 1);
            }
            $session->lastseen = $now;
            $session->backgroundsince = 0;
        } else if (empty($session->backgroundsince)) {
            $session->backgroundsince = $now;
        }
        $session->presenceat = $now;
        $DB->update_record('local_dokimos_session', $session);
    }

    /** Only newly inserted, duration-confirmed foreground anomalies affect the per-unlock counter. */
    public static function event(\stdClass $session, quiz_attempt $attempt, array $input, string $normalized): void {
        if (!self::applies($session) || !empty($session->locked) || $attempt->get_state() !== quiz_attempt::IN_PROGRESS) {
            return;
        }
        $occurred = (int)$input['occurredat'];
        $now = time();
        if ($occurred < (int)$session->warningepoch) {
            return;
        }
        if (in_array($input['type'], ['app_backgrounded', 'app_resumed'], true)) {
            if ($occurred <= (int)$session->presenceat) {
                return; // Delayed lifecycle telemetry cannot overwrite newer explicit presence.
            }
            if ($input['type'] === 'app_backgrounded') {
                $session->backgroundsince = $session->backgroundsince ?: min($now, max((int)$session->timecreated, $occurred));
            } else {
                self::enforce($session, $attempt, min($now, $occurred));
                if (empty($session->locked)) {
                    if (!empty($session->backgroundsince)) {
                        $session->warningepoch = max((int)$session->warningepoch, $now + 1);
                    }
                    $session->backgroundsince = 0;
                }
            }
            // Lifecycle uploads never refresh lastseen (the foreground heartbeat).
            $session->presenceat = min($now, $occurred);
            return;
        }
        if (!empty($session->backgroundsince)) {
            return;
        }
        $policy = json_decode($session->policyjson, true, 16, JSON_THROW_ON_ERROR);
        if (empty($policy['requirecamera'])) {
            return;
        }
        $durations = ['face_absent' => $policy['faceabsenceseconds'],
            'multiple_faces' => $policy['multiplefaceseconds'], 'head_deviation' => $policy['headposeseconds'],
            'camera_obstructed' => $policy['faceabsenceseconds']];
        if (!isset($durations[$input['type']])) {
            return;
        }
        $details = json_decode($normalized, true, 8, JSON_THROW_ON_ERROR);
        if ((int)($details['durationms'] ?? 0) < (int)$durations[$input['type']] * 1000) {
            return;
        }
        $session->warningcount = min(self::ANOMALY_LIMIT, (int)$session->warningcount + 1);
        if ($session->warningcount >= self::ANOMALY_LIMIT) {
            self::set_locked($session, 'face_anomalies', $now);
        }
    }

    /** No implicit owner for legacy quizzes. Creation attribution is recorded by the observer. */
    public static function owner(int $quizid): ?\stdClass {
        global $DB;
        return $DB->get_record('local_dokimos_owner', ['quizid' => $quizid]) ?: null;
    }

    public static function can_unlock(int $quizid, int $userid = 0): bool {
        global $USER;
        $userid = $userid ?: (int)$USER->id;
        $owner = self::owner($quizid);
        if (!$owner || (int)$owner->userid !== $userid) {
            return false;
        }
        $cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
        $context = \context_module::instance($cm->id);
        return has_capability('mod/quiz:manage', $context, $userid) &&
            has_capability('local/dokimos:manage', $context, $userid);
    }

    /** Only a site administrator may explicitly assign or change creator attribution. */
    public static function assign_owner(int $quizid, int $teacherid): void {
        global $DB, $USER;
        $context = policy::context($quizid);
        if (!is_siteadmin()) {
            throw new \required_capability_exception($context, 'moodle/site:config', 'nopermissions', '');
        }
        $teacher = $DB->get_record('user', ['id' => $teacherid, 'deleted' => 0, 'suspended' => 0]);
        if (!$teacher || !is_enrolled($context, $teacherid, '', true) ||
                !has_capability('mod/quiz:manage', $context, $teacherid) ||
                !has_capability('local/dokimos:manage', $context, $teacherid)) {
            throw new \invalid_parameter_exception('The assigned creator must be an active enrolled examination teacher.');
        }
        $lock = sessions::lock('owner:' . $quizid);
        try {
            $record = self::owner($quizid) ?: (object)['quizid' => $quizid, 'contextid' => $context->id];
            $record->userid = $teacherid;
            $record->assignedby = (int)$USER->id;
            $record->timecreated = time();
            if (empty($record->id)) {
                $DB->insert_record('local_dokimos_owner', $record);
            } else {
                $DB->update_record('local_dokimos_owner', $record);
            }
            // A previous creator's unredeemed authorization must not survive reassignment.
            $DB->set_field_select('local_dokimos_unlock', 'revoked', 1,
                'sessionid IN (SELECT id FROM {local_dokimos_session} WHERE quizid = :quizid)', ['quizid' => $quizid]);
        } finally {
            $lock->release();
        }
    }

    private static function authorize_teacher(\stdClass $session): quiz_attempt {
        policy::require_review_user((int)$session->quizid, (int)$session->userid);
        if (!self::can_unlock((int)$session->quizid)) {
            throw new \moodle_exception('unlockcore_notcreator', 'local_dokimos');
        }
        return quiz_attempt::create((int)$session->attemptid);
    }

    private static function require_live(quiz_attempt $attempt): void {
        $deadline = sessions::deadline($attempt);
        if ($attempt->get_state() !== quiz_attempt::IN_PROGRESS || ($deadline && $deadline <= time())) {
            throw new \moodle_exception('sessionclosed', 'local_dokimos');
        }
    }

    public static function issue(int $sessionid): array {
        global $DB, $USER, $CFG;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
        $attempt = self::authorize_teacher($session);
        $ownerlock = sessions::lock('owner:' . $session->quizid);
        $lock = null;
        try {
            $lock = sessions::lock('attempt:' . $session->attemptid);
            $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
            $attempt = self::authorize_teacher($session);
            self::require_live($attempt);
            self::enforce($session, $attempt);
            if (empty($session->locked)) {
                throw new \moodle_exception('unlockcore_notlocked', 'local_dokimos');
            }
            if ($DB->count_records_select('local_dokimos_unlock', 'sessionid = :sessionid AND issuedby = :issuer AND timecreated > :since',
                    ['sessionid' => $sessionid, 'issuer' => $USER->id, 'since' => time() - 900]) >= 10) {
                throw new \moodle_exception('ratelimited', 'local_dokimos');
            }
            $transaction = $DB->start_delegated_transaction();
            $DB->set_field('local_dokimos_unlock', 'revoked', 1, ['sessionid' => $sessionid, 'usedat' => 0]);
            $token = bin2hex(random_bytes(32));
            $expires = time() + self::TOKEN_SECONDS;
            $DB->insert_record('local_dokimos_unlock', (object)[
                'sessionid' => $sessionid, 'userid' => $session->userid, 'contextid' => $session->contextid,
                'issuedby' => $USER->id, 'tokenhash' => hash('sha256', $token), 'timecreated' => time(),
                'expires' => $expires, 'usedat' => 0, 'usedby' => 0, 'revoked' => 0,
            ]);
            $transaction->allow_commit();
            return ['token' => $token, 'expires' => $expires];
        } catch (\Throwable $error) {
            if (isset($transaction) && !$transaction->is_disposed()) { $transaction->rollback($error); }
            throw $error;
        } finally {
            if ($lock) { $lock->release(); }
            $ownerlock->release();
        }
    }

    public static function redeem(int $sessionid, string $token): array {
        global $DB, $USER, $CFG;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
        if ((int)$session->userid === (int)$USER->id) {
            $attempt = sessions::own_attempt((int)$session->attemptid);
        } else {
            $attempt = self::authorize_teacher($session);
        }
        $ownerlock = sessions::lock('owner:' . $session->quizid);
        $lock = null;
        try {
            $lock = sessions::lock('attempt:' . $session->attemptid);
            $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
            $attempt = (int)$session->userid === (int)$USER->id ?
                sessions::own_attempt((int)$session->attemptid) : self::authorize_teacher($session);
            self::require_live($attempt);
            if (empty($session->locked)) {
                throw new \moodle_exception('unlockcore_notlocked', 'local_dokimos');
            }
            $now = time();
            if ($now - (int)$session->unlockwindow >= 300) {
                $session->unlockwindow = $now;
                $session->unlockfails = 0;
            }
            if ((int)$session->unlockfails >= 10) {
                throw new \moodle_exception('ratelimited', 'local_dokimos');
            }
            $hash = hash('sha256', $token);
            $authorization = preg_match('/\A[a-f0-9]{64}\z/D', $token) ? $DB->get_record('local_dokimos_unlock', [
                'sessionid' => $sessionid, 'userid' => $session->userid, 'tokenhash' => $hash, 'usedat' => 0, 'revoked' => 0,
            ]) : false;
            if (!$authorization || $authorization->expires <= $now || !hash_equals($authorization->tokenhash, $hash) ||
                    !self::can_unlock((int)$session->quizid, (int)$authorization->issuedby)) {
                $session->unlockfails++;
                $DB->update_record('local_dokimos_session', $session);
                throw new \moodle_exception('unlockcore_invalidtoken', 'local_dokimos');
            }
            $transaction = $DB->start_delegated_transaction();
            $authorization->usedat = $now;
            $authorization->usedby = (int)$USER->id;
            $DB->update_record('local_dokimos_unlock', $authorization);
            $session->locked = 0;
            $session->lockreason = '';
            $session->lockedat = 0;
            $session->warningcount = 0;
            // Second precision cannot distinguish delayed pre-unlock events within this second.
            $session->warningepoch = $now + 1;
            $session->backgroundsince = 0;
            $session->lastseen = $now;
            $session->presenceat = $now;
            $session->unlockfails = 0;
            $session->unlockcount++;
            $DB->update_record('local_dokimos_session', $session);
            $transaction->allow_commit();
            return sessions::snapshot($session, $attempt);
        } catch (\Throwable $error) {
            if (isset($transaction) && !$transaction->is_disposed()) { $transaction->rollback($error); }
            throw $error;
        } finally {
            if ($lock) { $lock->release(); }
            $ownerlock->release();
        }
    }

    /** Cron detects missing heartbeats even when a client never comes back. */
    public static function expire(?int $now = null): int {
        global $DB, $CFG;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
        $now = $now ?? time();
        $records = $DB->get_recordset_sql("SELECT s.* FROM {local_dokimos_session} s
            JOIN {quiz_attempts} a ON a.id = s.attemptid
            WHERE s.locked = 0 AND a.state = :state AND
                (s.lastseen <= :seen OR (s.backgroundsince > 0 AND s.backgroundsince <= :background))
            ORDER BY s.id", ['state' => quiz_attempt::IN_PROGRESS, 'seen' => $now - self::ABSENCE_SECONDS,
                'background' => $now - self::ABSENCE_SECONDS]);
        $count = 0;
        try {
            foreach ($records as $record) {
                // Optional/exempt sessions must not occupy the first batch and starve protected ones.
                if (!self::applies($record)) { continue; }
                $lock = sessions::lock('attempt:' . $record->attemptid);
                try {
                    $session = $DB->get_record('local_dokimos_session', ['id' => $record->id], '*', MUST_EXIST);
                    $attempt = quiz_attempt::create((int)$record->attemptid);
                    self::enforce($session, $attempt, $now);
                    $count += !empty($session->locked) ? 1 : 0;
                } finally { $lock->release(); }
                if ($count >= 1000) { break; }
            }
        } finally { $records->close(); }
        return $count;
    }
}
