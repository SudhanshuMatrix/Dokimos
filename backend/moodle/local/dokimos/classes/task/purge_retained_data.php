<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\task;
defined('MOODLE_INTERNAL') || die();
final class purge_retained_data extends \core\task\scheduled_task {
    public function get_name(): string {
        return get_string('purgeretaineddata', 'local_dokimos');
    }
    public function execute(): void {
        $count = \local_dokimos\retention::purge(time());
        mtrace(json_encode(['component' => 'local_dokimos', 'operation' => 'retention_purge', 'sessions_deleted' => $count]));
    }
}
