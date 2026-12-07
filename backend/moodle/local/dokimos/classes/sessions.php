<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 Dokimos contributors.
namespace local_dokimos;

use mod_quiz\quiz_attempt;
use mod_quiz\access_manager;

defined('MOODLE_INTERNAL') || die();

/** Consent grants, attempt-bound sessions and idempotent advisory event storage. */
final class sessions {
    /** Load quiz libraries without changing Moodle's assessment engine. */
    private static function load_quiz(): void {
        global $CFG;
        require_once($CFG->dirroot . '/mod/quiz/locallib.php');
    }

    /** Serialize plugin mutations across concurrent retries. Always release in finally. */
    public static function lock(string $resource): \core\lock\lock {
        $factory = \core\lock\lock_config::get_lock_factory('local_dokimos');
        $lock = $factory->get_lock($resource, 5);
        if (!$lock) {
            throw new \moodle_exception('locktimeout', 'local_dokimos');
        }
        return $lock;
    }

    /** Check an app-generated UUID/random installation id without collecting hardware identifiers. */
    private static function device_hash(string $deviceid): string {
        if (!preg_match('/\A[a-zA-Z0-9_-]{16,128}\z/D', $deviceid)) {
            throw new \invalid_parameter_exception('deviceid must be a random app-generated identifier of 16–128 characters.');
        }
        return hash('sha256', $deviceid);
    }

    /** Constant-time verification against a secret hash. */
    private static function find_grant(string $token): \stdClass {
        global $DB, $USER;
        if (!preg_match('/\A[a-f0-9]{64}\z/D', $token)) {
            throw new \moodle_exception('invalidgrant', 'local_dokimos');
        }
        $hash = hash('sha256', $token);
        $grant = $DB->get_record('local_dokimos_grant', ['tokenhash' => $hash, 'userid' => $USER->id]);
        if (!$grant || !hash_equals($grant->tokenhash, $hash)) {
            throw new \moodle_exception('invalidgrant', 'local_dokimos');
        }
        return $grant;
    }

    /** Issue a consent grant before Moodle starts its authoritative exam timer. */
    public static function prepare(int $quizid, string $deviceid, string $consentversion, string $token = ''): array {
        global $DB, $USER;
        $context = policy::context($quizid, 'local/dokimos:attempt');
        require_capability('mod/quiz:attempt', $context);
        $devicehash = self::device_hash($deviceid);
        $policy = policy::get($quizid);
        if (!$policy['enabled'] && $token === '') {
            throw new \moodle_exception('proctoringdisabled', 'local_dokimos');
        }
        $lock = self::lock('prepare:' . $USER->id . ':' . $quizid);
        try {
            if ($token !== '') {
                $grant = self::find_grant($token);
                if ((int)$grant->quizid !== $quizid || !hash_equals($grant->devicehash, $devicehash) ||
                        $grant->consentversion !== $consentversion) {
                    throw new \moodle_exception('invalidgrant', 'local_dokimos');
                }
                if ($grant->attemptid) {
                    $bound = $DB->get_record('quiz_attempts', ['id' => $grant->attemptid,
                        'quiz' => $quizid, 'userid' => $USER->id, 'preview' => 0], 'id, state');
                    if (!$bound || !in_array($bound->state, [quiz_attempt::IN_PROGRESS, quiz_attempt::OVERDUE], true)) {
                        // A completed attempt's credential cannot authorize a new attempt.
                        throw new \moodle_exception('invalidgrant', 'local_dokimos');
                    }
                }
                if (!$grant->attemptid && $grant->expires < time() && !$DB->record_exists_sql(
                        "SELECT a.id FROM {quiz_attempts} a
                          WHERE a.quiz = :quizid AND a.userid = :userid AND a.preview = 0
                            AND a.state = :state AND a.timestart >= :earliest AND a.timestart <= :latest
                            AND NOT EXISTS (SELECT 1 FROM {local_dokimos_session} s WHERE s.attemptid = a.id)",
                        ['quizid' => $quizid, 'userid' => $USER->id, 'state' => quiz_attempt::IN_PROGRESS,
                         'earliest' => (int)$grant->timecreated - 5, 'latest' => (int)$grant->expires])) {
                    // An expired grant cannot start another attempt. It can recover a core start
                    // accepted during its validity window if connectivity failed before binding.
                    throw new \moodle_exception('invalidgrant', 'local_dokimos');
                }
                if ($grant->attemptid) {
                    $attemptlock = self::lock('attempt:' . $grant->attemptid);
                    try {
                        $bound = $DB->get_record('local_dokimos_session', ['attemptid' => $grant->attemptid]);
                        if ($bound) { protection::enforce($bound, self::own_attempt((int)$grant->attemptid)); }
                    } finally { $attemptlock->release(); }
                }
                return ['grant' => $token, 'expires' => (int)$grant->expires, 'servertime' => time()];
            }
            if ($policy['consentversion'] !== $consentversion) {
                throw new \moodle_exception('invalidconsent', 'local_dokimos');
            }
            if ($DB->count_records_select('local_dokimos_grant', 'userid = :userid AND timecreated > :since',
                    ['userid' => $USER->id, 'since' => time() - 900]) >= 10) {
                throw new \moodle_exception('ratelimited', 'local_dokimos');
            }
            $token = bin2hex(random_bytes(32));
            $now = time();
            $DB->insert_record('local_dokimos_grant', (object)[
                'quizid' => $quizid, 'userid' => $USER->id, 'contextid' => $context->id,
                'tokenhash' => hash('sha256', $token), 'devicehash' => $devicehash,
                'consentversion' => $consentversion, 'timecreated' => $now,
                'expires' => $now + 300, 'attemptid' => 0,
            ]);
            return ['grant' => $token, 'expires' => $now + 300, 'servertime' => $now];
        } finally {
            $lock->release();
        }
    }

    /** Called on every Moodle preflight check, including save and final submission APIs. */
    public static function validate_grant(int $quizid, ?int $attemptid, string $token): void {
        global $DB;
        $grant = self::find_grant($token);
        if ((int)$grant->quizid !== $quizid) {
            throw new \moodle_exception('invalidgrant', 'local_dokimos');
        }
        if (!$attemptid) {
            $current = policy::configured($quizid);
            if ($grant->expires < time() || $grant->attemptid || $grant->consentversion !== $current['consentversion']) {
                throw new \moodle_exception('invalidgrant', 'local_dokimos');
            }
            return;
        }
        $lock = self::lock('attempt:' . $attemptid);
        try {
            $session = $DB->get_record('local_dokimos_session', ['attemptid' => $attemptid, 'grantid' => $grant->id]);
            if (!$session || (int)$grant->attemptid !== $attemptid || (int)$session->userid !== (int)$grant->userid) {
                throw new \moodle_exception('invalidgrant', 'local_dokimos');
            }
            self::load_quiz();
            protection::enforce($session, quiz_attempt::create($attemptid));
            if (!empty($session->locked)) {
                throw new \moodle_exception('sessionlocked', 'local_dokimos');
            }
        } finally { $lock->release(); }
    }

    /** Ownership is always verified before reading or mutating an examination session. */
    public static function own_attempt(int $attemptid): quiz_attempt {
        global $USER;
        self::load_quiz();
        $attempt = quiz_attempt::create($attemptid);
        policy::context((int)$attempt->get_quizid(), 'local/dokimos:attempt');
        require_capability('mod/quiz:attempt', $attempt->get_context());
        if ((int)$attempt->get_userid() !== (int)$USER->id || $attempt->is_preview()) {
            throw new \moodle_exception('notyourattempt', 'quiz');
        }
        return $attempt;
    }

    /** Effective time includes Moodle user/group overrides and access-rule deadlines. */
    public static function deadline(quiz_attempt $attempt): int {
        $manager = new access_manager($attempt->get_quizobj(), time(),
            has_capability('mod/quiz:ignoretimelimits', $attempt->get_context(), $attempt->get_userid(), false));
        return (int)$manager->get_end_time($attempt->get_attempt());
    }

    /** Bind after core start_attempt. A missing binding blocks all subsequent core quiz calls. */
    public static function open(int $attemptid, string $deviceid, string $consentversion, string $token): array {
        global $DB, $USER;
        $attempt = self::own_attempt($attemptid);
        $grant = self::find_grant($token);
        $devicehash = self::device_hash($deviceid);
        if ((int)$grant->quizid !== (int)$attempt->get_quizid() ||
                !hash_equals($grant->devicehash, $devicehash) || $grant->consentversion !== $consentversion) {
            throw new \moodle_exception('invalidgrant', 'local_dokimos');
        }
        $grantlock = self::lock('grant:' . $grant->id);
        $lock = null;
        try {
            $lock = self::lock('attempt:' . $attemptid);
            $attempt = self::own_attempt($attemptid);
            $transaction = $DB->start_delegated_transaction();
            $grant = $DB->get_record('local_dokimos_grant', ['id' => $grant->id], '*', MUST_EXIST);
            $existing = $DB->get_record('local_dokimos_session', ['attemptid' => $attemptid]);
            if ($existing) {
                if ((int)$existing->grantid !== (int)$grant->id) {
                    throw new \moodle_exception('sessionconflict', 'local_dokimos');
                }
                protection::presence($existing, $attempt, true);
                $transaction->allow_commit();
                return self::snapshot($existing, $attempt);
            }
            $policy = policy::get((int)$attempt->get_quizid());
            $started = (int)$attempt->get_attempt()->timestart;
            if ($grant->attemptid || $grant->consentversion !== $policy['consentversion'] ||
                    $started < (int)$grant->timecreated - 5 || $started > (int)$grant->expires) {
                throw new \moodle_exception('invalidgrant', 'local_dokimos');
            }
            if (!$policy['enabled']) {
                throw new \moodle_exception('proctoringdisabled', 'local_dokimos');
            }
            if ($attempt->get_state() !== quiz_attempt::IN_PROGRESS) {
                throw new \moodle_exception('sessionclosed', 'local_dokimos');
            }
            $deadline = self::deadline($attempt);
            if ($deadline && $deadline <= time()) {
                throw new \moodle_exception('sessionclosed', 'local_dokimos');
            }
            $session = (object)[
                'attemptid' => $attemptid, 'quizid' => $attempt->get_quizid(), 'userid' => $USER->id,
                'contextid' => $attempt->get_context()->id, 'grantid' => $grant->id,
                'policyjson' => json_encode($policy, JSON_THROW_ON_ERROR),
                'deadline' => $deadline, 'state' => $attempt->get_state(),
                'timecreated' => time(), 'lastseen' => $started,
                'locked' => 0, 'lockreason' => '', 'lockedat' => 0, 'warningcount' => 0,
                'warningepoch' => time(), 'backgroundsince' => 0, 'presenceat' => time(),
                'unlockfails' => 0, 'unlockwindow' => 0, 'unlockcount' => 0,
                'retainuntil' => max(time(), $deadline) + $policy['retentiondays'] * DAYSECS,
            ];
            $session->id = $DB->insert_record('local_dokimos_session', $session);
            $grant->attemptid = $attemptid;
            $DB->update_record('local_dokimos_grant', $grant);
            protection::presence($session, $attempt, true);
            $transaction->allow_commit();
            return self::snapshot($session, $attempt);
        } catch (\Throwable $error) {
            if (isset($transaction) && !$transaction->is_disposed()) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            if ($lock) { $lock->release(); }
            $grantlock->release();
        }
    }

    /** Re-read server state and apply Moodle's configured overdue behavior, never client-reported time. */
    public static function get(int $attemptid, bool $foreground = true): array {
        global $DB;
        $attempt = self::own_attempt($attemptid);
        $session = $DB->get_record('local_dokimos_session', ['attemptid' => $attemptid]);
        if (!$session) {
            throw new \moodle_exception('sessionnotfound', 'local_dokimos');
        }
        $lock = self::lock('attempt:' . $attemptid);
        try {
            $attempt = self::own_attempt($attemptid);
            $session = $DB->get_record('local_dokimos_session', ['attemptid' => $attemptid], '*', MUST_EXIST);
            $attempt->handle_if_time_expired(time(), true);
            protection::presence($session, $attempt, $foreground);
            $session->deadline = self::deadline($attempt);
            $session->state = $attempt->get_state();
            $policy = json_decode($session->policyjson, true, 16, JSON_THROW_ON_ERROR);
            $finished = (int)$attempt->get_attempt()->timefinish;
            $session->retainuntil = max($finished ?: time(), (int)$session->deadline) + $policy['retentiondays'] * DAYSECS;
            $DB->update_record('local_dokimos_session', $session);
            return self::snapshot($session, $attempt);
        } finally {
            $lock->release();
        }
    }

    public static function snapshot(\stdClass $session, quiz_attempt $attempt): array {
        return [
            'id' => (int)$session->id, 'attemptid' => (int)$session->attemptid,
            'servertime' => time(), 'deadline' => self::deadline($attempt), 'state' => $attempt->get_state(),
            'policy' => json_decode($session->policyjson, true, 16, JSON_THROW_ON_ERROR),
            'locked' => !empty($session->locked), 'lockreason' => (string)($session->lockreason ?? ''),
            'warningcount' => (int)($session->warningcount ?? 0),
            'backgroundsince' => (int)($session->backgroundsince ?? 0),
        ];
    }

    /** Consent and ownership are authenticated; event contents remain untrusted client assertions. */
    public static function append(int $sessionid, array $events): array {
        global $DB;
        if (count($events) > 50 || !$events) {
            throw new \invalid_parameter_exception('Submit between 1 and 50 events in one batch.');
        }
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
        $attempt = self::own_attempt((int)$session->attemptid);
        if ($session->retainuntil < time()) {
            throw new \moodle_exception('sessionclosed', 'local_dokimos');
        }
        $lock = self::lock('attempt:' . $session->attemptid);
        try {
            $transaction = $DB->start_delegated_transaction();
            $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
            $attempt = self::own_attempt((int)$session->attemptid);
            protection::enforce($session, $attempt);
            $accepted = [];
            $recent = $DB->count_records_select('local_dokimos_event', 'sessionid = :sessionid AND receivedat > :since',
                ['sessionid' => $sessionid, 'since' => time() - 60]);
            foreach ($events as $input) {
                if (!preg_match('/\A[a-zA-Z0-9_-]{16,64}\z/D', $input['eventid'])) {
                    throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
                }
                $details = metadata::normalize($input['type'], (int)$input['occurredat'], $input['details'],
                    (int)$session->timecreated, time());
                $finished = (int)$attempt->get_attempt()->timefinish;
                if ($finished && $input['occurredat'] > $finished + 300) {
                    throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
                }
                $hash = metadata::hash($input['type'], (int)$input['occurredat'], $details);
                $existing = $DB->get_record('local_dokimos_event', ['sessionid' => $sessionid, 'eventid' => $input['eventid']]);
                if ($existing) {
                    if (!hash_equals($existing->payloadhash, $hash)) {
                        throw new \moodle_exception('idempotencyconflict', 'local_dokimos');
                    }
                    $accepted[] = $input['eventid'];
                    continue;
                }
                if (++$recent > 300) {
                    throw new \moodle_exception('ratelimited', 'local_dokimos');
                }
                $DB->insert_record('local_dokimos_event', (object)[
                    'sessionid' => $sessionid, 'eventid' => $input['eventid'], 'userid' => $session->userid,
                    'contextid' => $session->contextid, 'type' => $input['type'], 'occurredat' => $input['occurredat'],
                    'receivedat' => time(), 'details' => $details, 'payloadhash' => $hash,
                ]);
                protection::event($session, $attempt, $input, $details);
                $accepted[] = $input['eventid'];
            }
            protection::enforce($session, $attempt);
            $DB->update_record('local_dokimos_session', $session);
            $transaction->allow_commit();
            return ['accepted' => $accepted, 'servertime' => time()];
        } catch (\Throwable $error) {
            if (isset($transaction) && !$transaction->is_disposed()) {
                $transaction->rollback($error);
            }
            throw $error;
        } finally {
            $lock->release();
        }
    }

    /** Closing proctoring never submits, discards, or marks examination answers. */
    public static function finish(int $sessionid): array {
        global $DB;
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
        $snapshot = self::get((int)$session->attemptid);
        if (!in_array($snapshot['state'], [quiz_attempt::FINISHED, quiz_attempt::ABANDONED], true)) {
            throw new \moodle_exception('notfinished', 'local_dokimos');
        }
        return $snapshot;
    }
    public static function get_owner(int $quizid): ?\stdClass { return protection::owner($quizid); }
    public static function assign_owner(int $quizid, int $teacherid): void { protection::assign_owner($quizid, $teacherid); }
    public static function can_unlock_quiz(int $quizid, int $userid = 0): bool { return protection::can_unlock($quizid, $userid); }
    public static function can_issue_unlock(int $sessionid): bool {
        global $DB;
        $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid]);
        if (!$session || !self::can_unlock_quiz((int)$session->quizid)) { return false; }
        try {
            policy::require_review_user((int)$session->quizid, (int)$session->userid);
            self::load_quiz();
            $lock = self::lock('attempt:' . $session->attemptid);
            try {
                $session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
                $attempt = quiz_attempt::create((int)$session->attemptid);
                protection::enforce($session, $attempt);
                $deadline = self::deadline($attempt);
                return !empty($session->locked) && $attempt->get_state() === quiz_attempt::IN_PROGRESS &&
                    (!$deadline || $deadline > time());
            } finally { $lock->release(); }
        } catch (\moodle_exception $error) { return false; }
    }
    public static function issue_unlock(int $sessionid): array { return protection::issue($sessionid); }
    public static function redeem_unlock(int $sessionid, string $token): array { return protection::redeem($sessionid, $token); }
    public static function set_presence(int $attemptid, bool $foreground): array { return self::get($attemptid, $foreground); }

    public static function access_error(int $quizid): ?string {
        global $DB, $USER;
        $records = $DB->get_records('local_dokimos_session', ['quizid' => $quizid, 'userid' => $USER->id]);
        self::load_quiz();
        foreach ($records as $record) {
            if (!protection::applies($record)) { continue; }
            $attempt = quiz_attempt::create((int)$record->attemptid);
            if (!in_array($attempt->get_state(), [quiz_attempt::IN_PROGRESS, quiz_attempt::OVERDUE], true)) { continue; }
            $lock = self::lock('attempt:' . $record->attemptid);
            try {
                $record = $DB->get_record('local_dokimos_session', ['id' => $record->id], '*', MUST_EXIST);
                $attempt = quiz_attempt::create((int)$record->attemptid);
                protection::enforce($record, $attempt);
                if (!empty($record->locked)) { return get_string('sessionlocked', 'local_dokimos'); }
            } finally { $lock->release(); }
        }
        return null;
    }

}
