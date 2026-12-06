<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 Dokimos contributors.
namespace local_dokimos;

defined('MOODLE_INTERNAL') || die();

/** Per-quiz opt-in policy. Moodle itself remains the source of all assessment settings. */
final class policy {
    /** Obtain a module and validate the calling user's enrolment, visibility and capability. */
    public static function context(int $quizid, string $capability = 'mod/quiz:view'): \context_module {
        global $USER;
        $cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
        $context = \context_module::instance($cm->id);
        \core_external\external_api::validate_context($context);
        require_capability($capability, $context);
        if (isguestuser() || !isloggedin()) {
            throw new \require_login_exception();
        }
        return $context;
    }

    /** Non-personal policy defaults. Proctoring must be explicitly enabled by an examiner. */
    public static function defaults(int $quizid): array {
        return [
            'quizid' => $quizid, 'enabled' => false, 'requirecamera' => true,
            'securewindow' => true, 'blockclipboard' => true,
            'faceabsenceseconds' => 10, 'multiplefaceseconds' => 3, 'headposeseconds' => 10,
            'maxroll' => 30, 'maxoffset' => 40, 'warningsbeforeflag' => 3,
            'retentiondays' => 30, 'consentversion' => '1',
        ];
    }

    /** Whether an examiner has recorded a proctoring accommodation for this participant. */
    public static function is_exempt(int $quizid, int $userid): bool {
        global $DB;
        return $DB->record_exists_select('local_dokimos_exemption',
            'quizid = :quizid AND userid = :userid AND (expires = 0 OR expires > :now)',
            ['quizid' => $quizid, 'userid' => $userid, 'now' => time()]);
    }

    /** Raw policy lookup for access rules, which must also run in cron without a logged-in student. */
    public static function configured(int $quizid): array {
        global $DB;
        $defaults = self::defaults($quizid);
        $record = $DB->get_record('local_dokimos_policy', ['quizid' => $quizid]);
        if ($record) {
            foreach ($defaults as $key => $value) {
                $defaults[$key] = is_bool($value) ? (bool)$record->$key :
                    (is_int($value) ? (int)$record->$key : $record->$key);
            }
        }
        return $defaults;
    }

    /** Policy plus server-derived permissions; the client cannot choose its own role. */
    public static function get(int $quizid): array {
        global $USER;
        $context = self::context($quizid);
        $result = self::configured($quizid);
        $result['exempt'] = self::is_exempt($quizid, (int)$USER->id);
        if ($result['exempt']) {
            $result['requirecamera'] = false;
        }
        $result['canreview'] = has_capability('local/dokimos:review', $context) &&
            has_capability('mod/quiz:viewreports', $context);
        $result['canmanage'] = has_capability('local/dokimos:manage', $context);
        $result['notice'] = get_string('notice', 'local_dokimos');
        $result['reviewurl'] = $result['canreview'] ?
            (new \moodle_url('/local/dokimos/review.php', ['quizid' => $quizid]))->out(false) : '';
        $result['manageurl'] = $result['canmanage'] ?
            (new \moodle_url('/local/dokimos/policy.php', ['quizid' => $quizid]))->out(false) : '';
        return $result;
    }

    /** Persist a validated policy with normal Moodle authorization and an audit event. */
    public static function save(int $quizid, array $data): void {
        global $DB;
        $context = self::context($quizid, 'local/dokimos:manage');
        require_capability('mod/quiz:manage', $context);
        $defaults = self::defaults($quizid);
        $record = (object)$defaults;
        foreach ($defaults as $key => $value) {
            if ($key === 'quizid' || !array_key_exists($key, $data)) {
                continue;
            }
            $record->$key = is_bool($value) ? (int)!empty($data[$key]) : $data[$key];
        }
        foreach ([
            'faceabsenceseconds' => [1, 300], 'multiplefaceseconds' => [1, 300],
            'headposeseconds' => [1, 300], 'maxroll' => [10, 90], 'maxoffset' => [5, 100],
            'warningsbeforeflag' => [1, 100], 'retentiondays' => [1, 365],
        ] as $key => [$min, $max]) {
            if (filter_var($record->$key, FILTER_VALIDATE_INT) === false ||
                    $record->$key < $min || $record->$key > $max) {
                throw new \invalid_parameter_exception(get_string('invalidpolicy', 'local_dokimos'));
            }
            $record->$key = (int)$record->$key;
        }
        if (!preg_match('/\A[a-zA-Z0-9._-]{1,40}\z/D', (string)$record->consentversion)) {
            throw new \invalid_parameter_exception(get_string('invalidpolicy', 'local_dokimos'));
        }
        if ($record->enabled && !\core_component::get_plugin_directory('quizaccess', 'dokimos')) {
            throw new \moodle_exception('accessrulemissing', 'local_dokimos');
        }
        $record->timemodified = time();
        $existing = $DB->get_record('local_dokimos_policy', ['quizid' => $quizid]);
        if ($existing) {
            $record->id = $existing->id;
            $DB->update_record('local_dokimos_policy', $record);
        } else {
            $record->id = $DB->insert_record('local_dokimos_policy', $record);
        }
        \local_dokimos\event\policy_updated::create([
            'context' => $context, 'objectid' => $record->id,
            'other' => ['quizid' => $quizid, 'enabled' => (bool)$record->enabled],
        ])->trigger();
    }

    /** Respect Moodle separate-group boundaries as well as the examiner capability. */
    public static function require_review_user(int $quizid, int $userid): \context_module {
        global $USER;
        $context = self::context($quizid, 'local/dokimos:review');
        require_capability('mod/quiz:viewreports', $context);
        $cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
        if ((int)groups_get_activity_groupmode($cm) === SEPARATEGROUPS &&
                !has_capability('moodle/site:accessallgroups', $context)) {
            $reviewergroups = groups_get_all_groups($cm->course, $USER->id, $cm->groupingid, 'g.id');
            $studentgroups = groups_get_all_groups($cm->course, $userid, $cm->groupingid, 'g.id');
            if (!array_intersect_key($reviewergroups, $studentgroups)) {
                throw new \moodle_exception('groupaccessdenied', 'local_dokimos');
            }
        }
        return $context;
    }
}
