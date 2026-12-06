<?php
// SPDX-License-Identifier: GPL-3.0-or-later
define('CLI_SCRIPT', true);
try {
    require('/var/www/html/config.php');
    $DB->get_field_sql('SELECT 1');
    if (empty($CFG->enablewebservices) || empty($CFG->enablemobilewebservice) ||
            !$DB->get_manager()->table_exists('local_dokimos_policy')) {
        exit(1);
    }
    fwrite(STDOUT, "{\"service\":\"dokimos\",\"status\":\"ok\"}\n");
    exit(0);
} catch (Throwable $error) {
    exit(1);
}
