<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\event;
defined('MOODLE_INTERNAL') || die();

/** Moodle's log store provides institution-managed structured audit logging. */
final class policy_updated extends \core\event\base {
    protected function init() {
        $this->data['objecttable'] = 'local_dokimos_policy';
        $this->data['crud'] = 'u';
        $this->data['edulevel'] = self::LEVEL_TEACHING;
    }
    public static function get_name() {
        return get_string('policy_updated', 'local_dokimos');
    }
    public function get_description() {
        return "User {$this->userid} updated Dokimos policy {$this->objectid}.";
    }
    public function get_url() {
        return new \moodle_url('/local/dokimos/policy.php', ['quizid' => $this->other['quizid']]);
    }
    public static function get_objectid_mapping() {
        return ['db' => 'local_dokimos_policy', 'restore' => \core\event\base::NOT_MAPPED];
    }
    public static function get_other_mapping() {
        return ['quizid' => ['db' => 'quiz', 'restore' => 'quiz']];
    }
}
