<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\privacy;

use core_privacy\local\metadata\collection;
use core_privacy\local\request\approved_contextlist;
use core_privacy\local\request\approved_userlist;
use core_privacy\local\request\contextlist;
use core_privacy\local\request\userlist;
use core_privacy\local\request\writer;
use local_dokimos\retention;

defined('MOODLE_INTERNAL') || die();

/** Exports and erases personal metadata via Moodle's standard institutional privacy workflow. */
final class provider implements
        \core_privacy\local\metadata\provider,
        \core_privacy\local\request\plugin\provider,
        \core_privacy\local\request\core_userlist_provider {
    public static function get_metadata(collection $items): collection {
        $tables = [
            'local_dokimos_grant' => ['userid' => 'userid', 'contextid' => 'contextid', 'tokenhash' => 'tokenhash',
                'devicehash' => 'devicehash', 'consentversion' => 'consentversion', 'timecreated' => 'time',
                'expires' => 'time', 'attemptid' => 'attemptid'],
            'local_dokimos_session' => ['userid' => 'userid', 'contextid' => 'contextid', 'attemptid' => 'attemptid',
                'policyjson' => 'policy', 'deadline' => 'time', 'state' => 'state', 'timecreated' => 'time',
                'lastseen' => 'time', 'retainuntil' => 'time', 'locked' => 'state', 'lockreason' => 'state',
                'lockedat' => 'time', 'warningcount' => 'details', 'warningepoch' => 'time',
                'backgroundsince' => 'time', 'presenceat' => 'time', 'unlockfails' => 'details',
                'unlockwindow' => 'time', 'unlockcount' => 'details'],
            'local_dokimos_owner' => ['userid' => 'userid', 'assignedby' => 'userid', 'contextid' => 'contextid',
                'timecreated' => 'time'],
            'local_dokimos_unlock' => ['userid' => 'userid', 'issuedby' => 'userid', 'usedby' => 'userid',
                'contextid' => 'contextid', 'sessionid' => 'attemptid', 'tokenhash' => 'tokenhash',
                'timecreated' => 'time', 'expires' => 'time', 'usedat' => 'time', 'revoked' => 'state'],
            'local_dokimos_event' => ['userid' => 'userid', 'contextid' => 'contextid', 'type' => 'details',
                'occurredat' => 'time', 'receivedat' => 'time', 'details' => 'details', 'payloadhash' => 'details'],
            'local_dokimos_review' => ['reviewerid' => 'userid', 'disposition' => 'review', 'note' => 'review',
                'timecreated' => 'time'],
            'local_dokimos_exemption' => ['userid' => 'userid', 'contextid' => 'contextid', 'createdby' => 'userid',
                'timecreated' => 'time', 'expires' => 'time'],
        ];
        foreach ($tables as $table => $columns) {
            $items->add_database_table($table, array_map(fn($key) => 'privacy:metadata:' . $key, $columns), 'privacy:metadata');
        }
        return $items;
    }

    public static function get_contexts_for_userid(int $userid): contextlist {
        $list = new contextlist();
        foreach (['local_dokimos_session', 'local_dokimos_grant', 'local_dokimos_exemption', 'local_dokimos_owner', 'local_dokimos_unlock'] as $table) {
            $list->add_from_sql("SELECT contextid FROM {{$table}} WHERE userid = :userid", ['userid' => $userid]);
        }
        $list->add_from_sql('SELECT contextid FROM {local_dokimos_exemption} WHERE createdby = :userid', ['userid' => $userid]);
        $list->add_from_sql('SELECT contextid FROM {local_dokimos_owner} WHERE assignedby = :userid', ['userid' => $userid]);
        $list->add_from_sql('SELECT contextid FROM {local_dokimos_unlock} WHERE issuedby = :issuer OR usedby = :redeemer',
            ['issuer' => $userid, 'redeemer' => $userid]);
        $list->add_from_sql('SELECT e.contextid FROM {local_dokimos_review} r
            JOIN {local_dokimos_event} e ON e.id = r.eventid WHERE r.reviewerid = :userid', ['userid' => $userid]);
        return $list;
    }

    public static function get_users_in_context(userlist $userlist): void {
        $context = $userlist->get_context();
        if (!$context instanceof \context_module) {
            return;
        }
        foreach (['local_dokimos_session', 'local_dokimos_grant', 'local_dokimos_exemption', 'local_dokimos_owner', 'local_dokimos_unlock'] as $table) {
            $userlist->add_from_sql('userid', "SELECT userid FROM {{$table}} WHERE contextid = :contextid AND userid > 0",
                ['contextid' => $context->id]);
        }
        $userlist->add_from_sql('createdby', 'SELECT createdby FROM {local_dokimos_exemption} WHERE contextid = :contextid',
            ['contextid' => $context->id]);
        $userlist->add_from_sql('assignedby', 'SELECT assignedby FROM {local_dokimos_owner} WHERE contextid = :contextid AND assignedby > 0',
            ['contextid' => $context->id]);
        foreach (['issuedby', 'usedby'] as $column) {
            $userlist->add_from_sql($column, "SELECT $column FROM {local_dokimos_unlock} WHERE contextid = :contextid AND $column > 0",
                ['contextid' => $context->id]);
        }
        $userlist->add_from_sql('reviewerid', 'SELECT r.reviewerid FROM {local_dokimos_review} r
            JOIN {local_dokimos_event} e ON e.id = r.eventid WHERE e.contextid = :contextid', ['contextid' => $context->id]);
    }

    public static function export_user_data(approved_contextlist $contextlist): void {
        global $DB;
        $userid = (int)$contextlist->get_user()->id;
        foreach ($contextlist->get_contexts() as $context) {
            if (!$context instanceof \context_module) {
                continue;
            }
            $conditions = ['userid' => $userid, 'contextid' => $context->id];
            $sessions = array_values($DB->get_records('local_dokimos_session', $conditions));
            $events = array_values($DB->get_records('local_dokimos_event', $conditions));
            $grants = array_values($DB->get_records('local_dokimos_grant', $conditions,
                'id', 'id, quizid, devicehash, consentversion, timecreated, expires, attemptid'));
            $reviews = array_values($DB->get_records_sql('SELECT r.* FROM {local_dokimos_review} r
                JOIN {local_dokimos_event} e ON e.id = r.eventid
                WHERE e.contextid = :contextid AND (r.reviewerid = :reviewer OR e.userid = :participant)',
                ['contextid' => $context->id, 'reviewer' => $userid, 'participant' => $userid]));
            $accommodations = array_values($DB->get_records('local_dokimos_exemption', $conditions));
            $ownership = array_values($DB->get_records_select('local_dokimos_owner',
                'contextid = :contextid AND (userid = :owner OR assignedby = :assigner)',
                ['contextid' => $context->id, 'owner' => $userid, 'assigner' => $userid]));
            $unlocks = array_values($DB->get_records_select('local_dokimos_unlock',
                'contextid = :contextid AND (userid = :student OR issuedby = :issuer OR usedby = :redeemer)',
                ['contextid' => $context->id, 'student' => $userid, 'issuer' => $userid, 'redeemer' => $userid],
                'id', 'id, sessionid, userid, issuedby, usedby, timecreated, expires, usedat, revoked'));
            writer::with_context($context)->export_data(['Dokimos'], (object)compact(
                'sessions', 'events', 'grants', 'reviews', 'accommodations', 'ownership', 'unlocks'));
        }
    }

    public static function delete_data_for_all_users_in_context(\context $context): void {
        global $DB;
        if (!$context instanceof \context_module) {
            return;
        }
        foreach ($DB->get_records('local_dokimos_session', ['contextid' => $context->id], '', 'id') as $session) {
            retention::delete_session((int)$session->id);
        }
        $DB->delete_records('local_dokimos_grant', ['contextid' => $context->id]);
        $DB->delete_records('local_dokimos_exemption', ['contextid' => $context->id]);
        $DB->delete_records('local_dokimos_unlock', ['contextid' => $context->id]);
        $DB->delete_records('local_dokimos_owner', ['contextid' => $context->id]);
    }

    public static function delete_data_for_user(approved_contextlist $contextlist): void {
        foreach ($contextlist->get_contexts() as $context) {
            if ($context instanceof \context_module) {
                self::delete_users($context->id, [(int)$contextlist->get_user()->id]);
            }
        }
    }

    public static function delete_data_for_users(approved_userlist $userlist): void {
        $context = $userlist->get_context();
        if ($context instanceof \context_module) {
            self::delete_users($context->id, $userlist->get_userids());
        }
    }

    private static function delete_users(int $contextid, array $userids): void {
        global $DB;
        if (!$userids) {
            return;
        }
        [$insql, $params] = $DB->get_in_or_equal($userids, SQL_PARAMS_NAMED, 'uid');
        $params['contextid'] = $contextid;
        foreach ($DB->get_records_select('local_dokimos_session', "contextid = :contextid AND userid $insql",
                $params, '', 'id') as $session) {
            retention::delete_session((int)$session->id);
        }
        $DB->delete_records_select('local_dokimos_review', "reviewerid $insql AND eventid IN
            (SELECT id FROM {local_dokimos_event} WHERE contextid = :contextid)", $params);
        $DB->delete_records_select('local_dokimos_grant', "contextid = :contextid AND userid $insql", $params);
        $DB->delete_records_select('local_dokimos_exemption', "contextid = :contextid AND userid $insql", $params);
        $DB->set_field_select('local_dokimos_exemption', 'createdby', 0,
            "contextid = :contextid AND createdby $insql", $params);
        $DB->set_field_select('local_dokimos_unlock', 'revoked', 1,
            "contextid = :contextid AND issuedby $insql", $params);
        foreach (['issuedby', 'usedby'] as $column) {
            $DB->set_field_select('local_dokimos_unlock', $column, 0,
                "contextid = :contextid AND $column $insql", $params);
        }
        foreach (['userid', 'assignedby'] as $column) {
            $DB->set_field_select('local_dokimos_owner', $column, 0,
                "contextid = :contextid AND $column $insql", $params);
        }
    }
}
