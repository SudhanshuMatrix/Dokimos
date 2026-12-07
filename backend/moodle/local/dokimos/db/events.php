<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();
$observers = [[
    'eventname' => '\core\event\course_module_created',
    'callback' => '\local_dokimos\observer::course_module_created',
]];
