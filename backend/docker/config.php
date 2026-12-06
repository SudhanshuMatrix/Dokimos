<?php
// SPDX-License-Identifier: GPL-3.0-or-later
unset($CFG);
global $CFG;
$CFG = new stdClass();
function dokimos_env(string $name): string {
    $value = getenv($name);
    if ($value === false || $value === '') {
        throw new RuntimeException('A required deployment environment variable is missing: ' . $name);
    }
    return $value;
}
$CFG->dbtype = 'pgsql';
$CFG->dblibrary = 'native';
$CFG->dbhost = getenv('DB_HOST') ?: 'db';
$CFG->dbname = dokimos_env('POSTGRES_DB');
$CFG->dbuser = dokimos_env('POSTGRES_USER');
$CFG->dbpass = dokimos_env('POSTGRES_PASSWORD');
$CFG->prefix = 'mdl_';
$CFG->dboptions = ['dbpersist' => false, 'dbport' => 5432];
$CFG->wwwroot = rtrim(dokimos_env('DOKIMOS_WWWROOT'), '/');
if (!str_starts_with($CFG->wwwroot, 'https://') && getenv('DOKIMOS_ALLOW_HTTP') !== '1') {
    throw new RuntimeException('HTTPS is required. Local development may explicitly set DOKIMOS_ALLOW_HTTP=1.');
}
$CFG->dataroot = '/var/www/moodledata';
$CFG->admin = 'admin';
$CFG->directorypermissions = 02770;
$CFG->reverseproxy = getenv('DOKIMOS_REVERSE_PROXY') === '1';
$CFG->sslproxy = getenv('DOKIMOS_SSL_PROXY') === '1';
$CFG->debugdisplay = false;
$CFG->debug = 0;
$CFG->sessioncookiehttponly = true;
$CFG->cookiesecure = str_starts_with($CFG->wwwroot, 'https://');
$CFG->preventfilelocking = false;
require_once(__DIR__ . '/lib/setup.php');
