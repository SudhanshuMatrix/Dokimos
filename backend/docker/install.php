<?php
// SPDX-License-Identifier: GPL-3.0-or-later
if (PHP_SAPI !== 'cli') {
    exit(2);
}
// --check has distinct results: installed (0), empty database (1), failed check (2).
// Never require bootstrap credentials just to inspect an existing installation.
$checkonly = in_array('--check', $argv, true);
foreach (['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'] as $name) {
    if (getenv($name) === false || getenv($name) === '') {
        fwrite(STDERR, "Missing deployment variable: $name\n");
        exit(2);
    }
}
try {
    $pdo = new PDO('pgsql:host=' . (getenv('DB_HOST') ?: 'db') . ';dbname=' . getenv('POSTGRES_DB'),
        getenv('POSTGRES_USER'), getenv('POSTGRES_PASSWORD'), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $table = $pdo->query("SELECT to_regclass('public.mdl_config')")->fetchColumn();
} catch (Throwable $error) {
    fwrite(STDERR, "Could not check the Moodle database. Verify its availability and deployment settings.\n");
    exit(2);
}
if ($table) {
    if (!$checkonly) {
        fwrite(STDOUT, "Moodle database already exists. Run admin/cli/upgrade.php for upgrades.\n");
    }
    exit(0);
}
if ($checkonly) {
    exit(1);
}
foreach (['DOKIMOS_ADMIN_USER', 'DOKIMOS_ADMIN_PASSWORD', 'DOKIMOS_ADMIN_EMAIL'] as $name) {
    if (getenv($name) === false || getenv($name) === '') {
        fwrite(STDERR, "Missing deployment variable for the first installation: $name\n");
        exit(2);
    }
}
// Set CLI arguments in memory so the initial administrator password is not included in the OS command line.
$argv = [
    '/var/www/html/admin/cli/install_database.php', '--agree-license',
    '--lang=en', '--fullname=Dokimos examinations', '--shortname=Dokimos',
    '--adminuser=' . getenv('DOKIMOS_ADMIN_USER'), '--adminpass=' . getenv('DOKIMOS_ADMIN_PASSWORD'),
    '--adminemail=' . getenv('DOKIMOS_ADMIN_EMAIL'),
];
$argc = count($argv);
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = $argc;
require($argv[0]);
