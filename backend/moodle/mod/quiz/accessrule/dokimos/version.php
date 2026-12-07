<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();
$plugin->component = 'quizaccess_dokimos';
$plugin->version = 2026120701;
$plugin->requires = 2024100700;
$plugin->supported = [405, 405];
$plugin->maturity = MATURITY_ALPHA;
$plugin->release = '0.2.0';
$plugin->dependencies = ['local_dokimos' => 2026120701];
