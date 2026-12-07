<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;
defined('MOODLE_INTERNAL') || die();

/** @coversNothing */
final class upgrade_test extends \advanced_testcase {
    /** Reconstruct the previous release's schema, then run the actual Moodle upgrade. */
    public function test_existing_installation_gets_lock_and_authorization_schema(): void {
        global $DB, $CFG;
        $this->preventResetByRollback();
        $this->resetAfterTest();
        require_once($CFG->libdir . '/upgradelib.php');
        require_once(__DIR__ . '/../db/upgrade.php');
        $dbman = $DB->get_manager();
        $session = new \xmldb_table('local_dokimos_session');
        $fields = ['locked', 'lockreason', 'lockedat', 'warningcount', 'warningepoch',
            'backgroundsince', 'presenceat', 'unlockfails', 'unlockwindow', 'unlockcount'];
        foreach (['local_dokimos_unlock', 'local_dokimos_owner'] as $name) {
            $dbman->drop_table(new \xmldb_table($name));
        }
        foreach ($fields as $name) {
            $dbman->drop_field($session, new \xmldb_field($name));
        }
        set_config('version', 2026120600, 'local_dokimos');
        $this->assertTrue(\xmldb_local_dokimos_upgrade(2026120600));
        foreach ($fields as $name) {
            $this->assertTrue($dbman->field_exists($session, new \xmldb_field($name)), $name);
        }
        $this->assertTrue($dbman->table_exists('local_dokimos_owner'));
        $this->assertTrue($dbman->table_exists('local_dokimos_unlock'));
        $this->assertEquals(2026120701, get_config('local_dokimos', 'version'));
        // An interrupted upgrade may encounter all or some structures already present.
        set_config('version', 2026120600, 'local_dokimos');
        $this->assertTrue(\xmldb_local_dokimos_upgrade(2026120600));
        $this->assertEquals(2026120701, get_config('local_dokimos', 'version'));
    }
}
