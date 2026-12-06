<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();

/** Put the actual management dashboard in Moodle navigation, with server-side authorization on each page. */
function local_dokimos_extend_navigation(global_navigation $navigation): void {
    if (isloggedin() && !isguestuser()) {
        $navigation->add('Dokimos examinations', new moodle_url('/local/dokimos/index.php'),
            navigation_node::TYPE_CUSTOM, null, 'local_dokimos', new pix_icon('i/report', ''));
    }
}

function local_dokimos_extend_settings_navigation(settings_navigation $settingsnav, context $context): void {
    global $PAGE;
    if (!$context instanceof context_module || !$PAGE->cm || $PAGE->cm->modname !== 'quiz' ||
            !has_capability('local/dokimos:manage', $context)) {
        return;
    }
    $node = $settingsnav->find('modulesettings', navigation_node::TYPE_SETTING);
    if ($node) {
        $node->add('Dokimos policy and accommodations', new moodle_url('/local/dokimos/policy.php',
            ['quizid' => $PAGE->cm->instance]), navigation_node::TYPE_SETTING);
    }
}
