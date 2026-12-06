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
        if (!$configured['enabled'] || $quizobj->is_preview_user() ||
                policy::is_exempt((int)$quizobj->get_quizid(), (int)$USER->id)) {
            return null;
        }
        return new self($quizobj, $timenow);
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
            $errors['dokimosgrant'] = get_string('invalidgrant', 'local_dokimos');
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
        $DB->delete_records('local_dokimos_policy', ['quizid' => $quiz->id]);
        $DB->delete_records('local_dokimos_exemption', ['quizid' => $quiz->id]);
        $DB->delete_records('local_dokimos_grant', ['quizid' => $quiz->id]);
    }
}
