<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();
function xmldb_local_dokimos_upgrade(int $oldversion): bool {
    global $DB;
    $dbman = $DB->get_manager();
    if ($oldversion < 2026120701) {
        $session = new xmldb_table('local_dokimos_session');
        $field = new xmldb_field('locked', XMLDB_TYPE_INTEGER, '1', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('lockreason', XMLDB_TYPE_CHAR, '40', null, XMLDB_NOTNULL, null, null);
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('lockedat', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('warningcount', XMLDB_TYPE_INTEGER, '3', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('warningepoch', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('backgroundsince', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('presenceat', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('unlockfails', XMLDB_TYPE_INTEGER, '3', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('unlockwindow', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $field = new xmldb_field('unlockcount', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        if (!$dbman->field_exists($session, $field)) { $dbman->add_field($session, $field); }
        $DB->set_field('local_dokimos_session', 'warningepoch', time(), ['warningepoch' => 0]);
        $table = new xmldb_table('local_dokimos_owner');
        $table->add_field('id', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, XMLDB_SEQUENCE, null);
        $table->add_field('quizid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('contextid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('userid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('assignedby', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('timecreated', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_key('primary', XMLDB_KEY_PRIMARY, ['id']);
        $table->add_key('quizid', XMLDB_KEY_FOREIGN_UNIQUE, ['quizid'], 'quiz', ['id']);
        $table->add_index('context-user', XMLDB_INDEX_NOTUNIQUE, ['contextid', 'userid']);
        if (!$dbman->table_exists($table)) { $dbman->create_table($table); }
        $table = new xmldb_table('local_dokimos_unlock');
        $table->add_field('id', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, XMLDB_SEQUENCE, null);
        $table->add_field('sessionid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('userid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('contextid', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('issuedby', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('usedby', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        $table->add_field('tokenhash', XMLDB_TYPE_CHAR, '64', null, XMLDB_NOTNULL, null, null);
        $table->add_field('timecreated', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('expires', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, null);
        $table->add_field('usedat', XMLDB_TYPE_INTEGER, '10', null, XMLDB_NOTNULL, null, '0');
        $table->add_field('revoked', XMLDB_TYPE_INTEGER, '1', null, XMLDB_NOTNULL, null, '0');
        $table->add_key('primary', XMLDB_KEY_PRIMARY, ['id']);
        $table->add_key('sessionid', XMLDB_KEY_FOREIGN, ['sessionid'], 'local_dokimos_session', ['id']);
        $table->add_index('tokenhash', XMLDB_INDEX_UNIQUE, ['tokenhash']);
        $table->add_index('session-created', XMLDB_INDEX_NOTUNIQUE, ['sessionid', 'timecreated']);
        if (!$dbman->table_exists($table)) { $dbman->create_table($table); }
        upgrade_plugin_savepoint(true, 2026120701, 'local', 'dokimos');
    }
    return true;
}
