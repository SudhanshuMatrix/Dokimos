<?php
// SPDX-License-Identifier: GPL-3.0-or-later
define('NO_MOODLE_COOKIES', true);
define('NO_DEBUG_DISPLAY', true);
define('AJAX_SCRIPT', true);
header('Content-Type: application/json');
header('Cache-Control: no-store');
try {
    require_once(__DIR__ . '/../../config.php');
    $DB->get_field_sql('SELECT 1');
    if (empty($CFG->enablewebservices) || empty($CFG->enablemobilewebservice) ||
            !\core_component::get_plugin_directory('quizaccess', 'dokimos')) {
        throw new RuntimeException('Service configuration incomplete');
    }
    echo json_encode(['status' => 'ok', 'service' => 'dokimos']);
} catch (Throwable $error) {
    http_response_code(503);
    echo json_encode(['status' => 'unavailable', 'service' => 'dokimos']);
}
