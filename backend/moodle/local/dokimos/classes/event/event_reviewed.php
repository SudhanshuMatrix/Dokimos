<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\event;
defined('MOODLE_INTERNAL') || die();

/** Review metadata, excluding free-text notes, is also recorded in Moodle's audit log. */
final class event_reviewed extends \core\event\base {
    protected function init() {
        $this->data['objecttable'] = 'local_dokimos_review';
        $this->data['crud'] = 'c';
        $this->data['edulevel'] = self::LEVEL_TEACHING;
    }
    public static function get_name() {
        return get_string('event_reviewed', 'local_dokimos');
    }
    public function get_description() {
        return "User {$this->userid} recorded Dokimos review {$this->objectid} for participant {$this->relateduserid}.";
    }
    public function get_url() {
        return new \moodle_url('/local/dokimos/review.php', ['quizid' => $this->other['quizid']]);
    }
    public static function get_objectid_mapping() {
        return ['db' => 'local_dokimos_review', 'restore' => \core\event\base::NOT_MAPPED];
    }
    public static function get_other_mapping() {
        return ['quizid' => ['db' => 'quiz', 'restore' => 'quiz']];
    }
}
