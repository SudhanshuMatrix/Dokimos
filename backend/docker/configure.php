<?php
// SPDX-License-Identifier: GPL-3.0-or-later
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->libdir . '/adminlib.php');
// Use Moodle's setting handler: it enables the service/protocol AND grants REST usage to authenticated users.
$mobilesetting = new admin_setting_enablemobileservice('enablemobilewebservice', 'Mobile services', '', 0);
$mobilesetting->write_setting(1);
set_config('passwordpolicy', 1);
set_config('forcelogin', 1);
set_config('allowthemechangeonurl', 0);
set_config('debugdisplay', 0);
set_config('fullname', 'Dokimos examinations');
set_config('shortname', 'Dokimos');
purge_all_caches();
fwrite(STDOUT, "Dokimos Moodle REST and mobile service enabled. Configure courses, roles, quiz policies and scheduled cron before use.\n");
