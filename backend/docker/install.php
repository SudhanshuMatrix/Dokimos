<?php
// SPDX-License-Identifier: GPL-3.0-or-later
if (PHP_SAPI !== 'cli') {
    exit(1);
}
// Set CLI arguments in memory so the initial administrator password is not included in the OS command line.
$required = ['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'DOKIMOS_ADMIN_USER',
    'DOKIMOS_ADMIN_PASSWORD', 'DOKIMOS_ADMIN_EMAIL'];
foreach ($required as $name) {
    if (!getenv($name)) {
        fwrite(STDERR, "Missing deployment variable: $name\n");
        exit(1);
    }
}
$pdo = new PDO('pgsql:host=' . (getenv('DB_HOST') ?: 'db') . ';dbname=' . getenv('POSTGRES_DB'),
    getenv('POSTGRES_USER'), getenv('POSTGRES_PASSWORD'));
$table = $pdo->query("SELECT to_regclass('public.mdl_config')")->fetchColumn();
if ($table) {
    fwrite(STDOUT, "Moodle database already exists. Run admin/cli/upgrade.php for upgrades.\n");
    exit(0);
}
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
