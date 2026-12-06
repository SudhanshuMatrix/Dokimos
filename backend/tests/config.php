<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// Test-only Moodle configuration. Copy into the isolated Moodle checkout used for PHPUnit.
unset($CFG);
global $CFG;
$CFG = new stdClass();
$CFG->dbtype = 'pgsql';
$CFG->dblibrary = 'native';
$CFG->dbhost = getenv('DOKIMOS_TEST_DB_HOST') ?: '127.0.0.1';
$CFG->dbname = getenv('DOKIMOS_TEST_DB_NAME') ?: 'dokimos_test';
$CFG->dbuser = getenv('DOKIMOS_TEST_DB_USER') ?: 'dokimos_test';
$CFG->dbpass = getenv('DOKIMOS_TEST_DB_PASSWORD') ?: '';
$CFG->prefix = 'mdl_';
$CFG->dboptions = ['dbport' => (int)(getenv('DOKIMOS_TEST_DB_PORT') ?: 5432)];
$CFG->wwwroot = 'http://127.0.0.1';
$CFG->dataroot = sys_get_temp_dir() . '/dokimos-moodledata';
$CFG->admin = 'admin';
$CFG->directorypermissions = 02770;
$CFG->phpunit_prefix = 'phpu_';
$CFG->phpunit_dataroot = sys_get_temp_dir() . '/dokimos-phpunitdata';
require_once(__DIR__ . '/lib/setup.php');
