<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();
$tasks = [[
    'classname' => '\\local_dokimos\\task\\purge_retained_data', 'blocking' => 0,
    'minute' => '17', 'hour' => '*', 'day' => '*', 'month' => '*', 'dayofweek' => '*',
], [
    'classname' => '\\local_dokimos\\task\\expire_sessions', 'blocking' => 0,
    'minute' => '*', 'hour' => '*', 'day' => '*', 'month' => '*', 'dayofweek' => '*',
]];
