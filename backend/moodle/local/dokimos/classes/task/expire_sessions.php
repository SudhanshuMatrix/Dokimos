<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\task;
defined('MOODLE_INTERNAL') || die();
final class expire_sessions extends \core\task\scheduled_task {
    public function get_name(): string { return get_string('unlockcore_expiretask', 'local_dokimos'); }
    public function execute(): void {
        $count = \local_dokimos\protection::expire();
        mtrace(json_encode(['component' => 'local_dokimos', 'operation' => 'expire_sessions', 'locked' => $count]));
    }
}
