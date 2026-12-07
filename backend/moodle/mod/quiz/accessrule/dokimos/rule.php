<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 Dokimos contributors.
use local_dokimos\policy;
use local_dokimos\sessions;
use mod_quiz\form\preflight_check_form;
use mod_quiz\local\access_rule_base;
use mod_quiz\quiz_settings;

defined('MOODLE_INTERNAL') || die();

/** Require a consented, attempt-bound grant for protected Moodle quiz API operations. */
class quizaccess_dokimos extends access_rule_base {
    public static function make(quiz_settings $quizobj, $timenow, $canignoretimelimits) {
        global $USER;
        $configured = policy::configured((int)$quizobj->get_quizid());
        global $DB;
        $protected = false;
        foreach ($DB->get_records_sql("SELECT s.* FROM {local_dokimos_session} s JOIN {quiz_attempts} a ON a.id = s.attemptid
                WHERE s.quizid = :quizid AND s.userid = :userid AND a.state IN ('inprogress', 'overdue')",
                ['quizid' => $quizobj->get_quizid(), 'userid' => $USER->id]) as $session) {
            if (\local_dokimos\protection::applies($session)) { $protected = true; break; }
        }
        if (!$protected && ($quizobj->is_preview_user() ||
                !$configured['enabled'] || policy::is_exempt((int)$quizobj->get_quizid(), (int)$USER->id))) {
            return null;
        }
        return new self($quizobj, $timenow);
    }

    public function prevent_access() {
        return sessions::access_error((int)$this->quiz->id) ?: false;
    }

    public function description() {
        return get_string('requiresdokimos', 'quizaccess_dokimos');
    }

    public function is_preflight_check_required($attemptid) {
        // Never cache this in the web PHP session: REST requests and API clients must send a grant every time.
        return true;
    }

    public function add_preflight_check_form_fields(preflight_check_form $quizform,
            MoodleQuickForm $mform, $attemptid) {
        $mform->addElement('static', 'dokimosnotice', '', get_string('requiresdokimos', 'quizaccess_dokimos'));
        // No editable token field: normal browser attempts require an examiner-granted accommodation.
    }

    public function validate_preflight_check($data, $files, $errors, $attemptid) {
        try {
            sessions::validate_grant((int)$this->quiz->id, $attemptid ? (int)$attemptid : null,
                (string)($data['dokimosgrant'] ?? ''));
        } catch (moodle_exception $error) {
            $errors['dokimosgrant'] = get_string($error->errorcode === 'sessionlocked' ? 'sessionlocked' : 'invalidgrant', 'local_dokimos');
        }
        return $errors;
    }

    public function notify_preflight_check_passed($attemptid) {
        // Deliberately do not set a PHP session flag that a different client could inherit.
    }

    public static function delete_settings($quiz) {
        global $DB;
        $sessions = $DB->get_records('local_dokimos_session', ['quizid' => $quiz->id]);
        foreach ($sessions as $session) {
            \local_dokimos\retention::delete_session((int)$session->id);
        }
        $DB->delete_records('local_dokimos_owner', ['quizid' => $quiz->id]);
        $DB->delete_records('local_dokimos_policy', ['quizid' => $quiz->id]);
        $DB->delete_records('local_dokimos_exemption', ['quizid' => $quiz->id]);
        $DB->delete_records('local_dokimos_grant', ['quizid' => $quiz->id]);
    }
}
