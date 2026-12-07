<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos\external;

use core_external\external_api;
use core_external\external_function_parameters as parameters;
use core_external\external_single_structure as structure;
use core_external\external_multiple_structure as items;
use core_external\external_value as value;
use local_dokimos\policy;
use local_dokimos\sessions;
use local_dokimos\reviews;

defined('MOODLE_INTERNAL') || die();

/** REST functions join Moodle's existing mobile service and authentication, not a parallel identity system. */
final class api extends external_api {
    public static function get_policy_parameters(): parameters {
        return new parameters(['quizid' => new value(PARAM_INT, 'Moodle quiz instance id')]);
    }
    public static function get_policy(int $quizid): array {
        $p = self::validate_parameters(self::get_policy_parameters(), ['quizid' => $quizid]);
        return policy::get($p['quizid']);
    }
    public static function get_policy_returns(): structure {
        $fields = [];
        foreach (['quizid', 'faceabsenceseconds', 'multiplefaceseconds', 'headposeseconds',
            'maxroll', 'maxoffset', 'warningsbeforeflag', 'retentiondays'] as $key) {
            $fields[$key] = new value(PARAM_INT, $key);
        }
        foreach (['enabled', 'requirecamera', 'securewindow', 'blockclipboard', 'exempt', 'canreview', 'canmanage'] as $key) {
            $fields[$key] = new value(PARAM_BOOL, $key);
        }
        foreach (['consentversion', 'notice', 'reviewurl', 'manageurl'] as $key) {
            $fields[$key] = new value(PARAM_RAW, $key);
        }
        return new structure($fields);
    }
    public static function prepare_session_parameters(): parameters {
        return new parameters([
            'quizid' => new value(PARAM_INT, 'Moodle quiz instance id'),
            'deviceid' => new value(PARAM_RAW_TRIMMED, 'Random installation id; never a hardware identifier'),
            'consentversion' => new value(PARAM_ALPHANUMEXT, 'Accepted policy notice version'),
            'grant' => new value(PARAM_ALPHANUMEXT, 'Existing grant for idempotent retries', VALUE_DEFAULT, ''),
        ]);
    }
    public static function prepare_session(int $quizid, string $deviceid, string $consentversion, string $grant = ''): array {
        $p = self::validate_parameters(self::prepare_session_parameters(), compact('quizid', 'deviceid', 'consentversion', 'grant'));
        return sessions::prepare($p['quizid'], $p['deviceid'], $p['consentversion'], $p['grant']);
    }
    public static function prepare_session_returns(): structure {
        return new structure([
            'grant' => new value(PARAM_ALPHANUMEXT, 'Secret preflight grant; store only in encrypted native storage'),
            'expires' => new value(PARAM_INT, 'Unix seconds; expiry applies until grant is bound'),
            'servertime' => new value(PARAM_INT, 'Current server Unix time'),
        ]);
    }
    public static function open_session_parameters(): parameters {
        return new parameters([
            'attemptid' => new value(PARAM_INT, 'Existing owned core Moodle attempt'),
            'deviceid' => new value(PARAM_RAW_TRIMMED, 'Random installation id used at preparation'),
            'consentversion' => new value(PARAM_ALPHANUMEXT, 'Accepted notice version'),
            'grant' => new value(PARAM_ALPHANUMEXT, 'Grant passed in core start_attempt preflightdata'),
        ]);
    }
    public static function open_session(int $attemptid, string $deviceid, string $consentversion, string $grant): array {
        $p = self::validate_parameters(self::open_session_parameters(), compact('attemptid', 'deviceid', 'consentversion', 'grant'));
        return sessions::open($p['attemptid'], $p['deviceid'], $p['consentversion'], $p['grant']);
    }
    public static function open_session_returns(): structure {
        return new structure([
            'id' => new value(PARAM_INT, 'Dokimos session id'),
            'attemptid' => new value(PARAM_INT, 'Moodle attempt id'),
            'servertime' => new value(PARAM_INT, 'Current server Unix time'),
            'deadline' => new value(PARAM_INT, 'Effective server deadline; zero means untimed'),
            'state' => new value(PARAM_ALPHANUMEXT, 'Moodle state: inprogress, overdue, finished or abandoned'),
            'policy' => self::get_policy_returns(),
            'locked' => new value(PARAM_BOOL, 'Attempt requires creator authorization before continuation'),
            'lockreason' => new value(PARAM_ALPHANUMEXT, 'background_timeout, heartbeat_timeout or face_anomalies'),
            'warningcount' => new value(PARAM_INT, 'Confirmed foreground face anomalies in this unlock cycle'),
            'backgroundsince' => new value(PARAM_INT, 'Server Unix seconds, or zero when foreground'),
        ]);
    }
    public static function get_session_parameters(): parameters {
        return new parameters(['attemptid' => new value(PARAM_INT, 'Owned Moodle attempt'),
            'foreground' => new value(PARAM_BOOL, 'Visible foreground heartbeat', VALUE_DEFAULT, true)]);
    }
    public static function get_session(int $attemptid, bool $foreground = true): array {
        $p = self::validate_parameters(self::get_session_parameters(), compact('attemptid', 'foreground'));
        return sessions::get($p['attemptid'], $p['foreground']);
    }
    public static function get_session_returns(): structure {
        return self::open_session_returns();
    }
    public static function append_events_parameters(): parameters {
        return new parameters([
            'sessionid' => new value(PARAM_INT, 'Owned Dokimos session'),
            'events' => new items(new structure([
                'eventid' => new value(PARAM_ALPHANUMEXT, 'Stable random event id, 16–64 chars'),
                'type' => new value(PARAM_ALPHANUMEXT, 'Allow-listed event type'),
                'occurredat' => new value(PARAM_INT, 'Client timestamp in Unix seconds, approximate'),
                'details' => new value(PARAM_RAW, 'JSON object with allow-listed numeric/enumerated metadata only'),
            ])),
        ]);
    }
    public static function append_events(int $sessionid, array $events): array {
        $p = self::validate_parameters(self::append_events_parameters(), compact('sessionid', 'events'));
        return sessions::append($p['sessionid'], $p['events']);
    }
    public static function append_events_returns(): structure {
        return new structure([
            'accepted' => new items(new value(PARAM_ALPHANUMEXT, 'Acknowledged client event id')),
            'servertime' => new value(PARAM_INT, 'Current server Unix time'),
        ]);
    }
    public static function finish_session_parameters(): parameters {
        return new parameters(['sessionid' => new value(PARAM_INT, 'Owned Dokimos session')]);
    }
    public static function finish_session(int $sessionid): array {
        $p = self::validate_parameters(self::finish_session_parameters(), ['sessionid' => $sessionid]);
        return sessions::finish($p['sessionid']);
    }
    public static function finish_session_returns(): structure {
        return self::open_session_returns();
    }
    public static function get_review_parameters(): parameters {
        return new parameters([
            'quizid' => new value(PARAM_INT, 'Moodle quiz id'),
            'page' => new value(PARAM_INT, 'Zero-based page', VALUE_DEFAULT, 0),
            'pagesize' => new value(PARAM_INT, 'Events per page, maximum 100', VALUE_DEFAULT, 50),
        ]);
    }
    public static function get_review(int $quizid, int $page = 0, int $pagesize = 50): array {
        $p = self::validate_parameters(self::get_review_parameters(), compact('quizid', 'page', 'pagesize'));
        return reviews::get($p['quizid'], $p['page'], $p['pagesize']);
    }
    public static function get_review_returns(): structure {
        $fields = [];
        foreach (['id', 'sessionid', 'attemptid', 'userid', 'occurredat', 'receivedat', 'reviewedat'] as $key) {
            $fields[$key] = new value(PARAM_INT, $key);
        }
        foreach (['eventid', 'fullname', 'type', 'details', 'disposition', 'note'] as $key) {
            $fields[$key] = new value(PARAM_RAW, $key);
        }
        return new structure([
            'total' => new value(PARAM_INT, 'Authorized event count'),
            'page' => new value(PARAM_INT, 'Current page'),
            'events' => new items(new structure($fields)),
            'summary' => new structure([
                'sessions' => new value(PARAM_INT, 'Total authorized sessions'),
                'active' => new value(PARAM_INT, 'Attempts currently in progress in Moodle'),
                'events' => new value(PARAM_INT, 'Total advisory events'),
                'unreviewed' => new value(PARAM_INT, 'Events with no human assessment'),
            ]),
        ]);
    }
    public static function review_event_parameters(): parameters {
        return new parameters([
            'eventid' => new value(PARAM_INT, 'Server event id'),
            'disposition' => new value(PARAM_ALPHA, 'cleared, needsfollowup or accommodation'),
            'note' => new value(PARAM_TEXT, 'Human assessment, maximum 2000 characters', VALUE_DEFAULT, ''),
        ]);
    }
    public static function review_event(int $eventid, string $disposition, string $note = ''): array {
        $p = self::validate_parameters(self::review_event_parameters(), compact('eventid', 'disposition', 'note'));
        return reviews::review($p['eventid'], $p['disposition'], $p['note']);
    }
    public static function review_event_returns(): structure {
        return new structure([
            'id' => new value(PARAM_INT, 'Review audit row id'),
            'disposition' => new value(PARAM_ALPHA, 'Human assessment'),
            'timecreated' => new value(PARAM_INT, 'Review server timestamp'),
        ]);
    }
    public static function set_presence_parameters(): parameters {
        return new parameters(['attemptid' => new value(PARAM_INT, 'Owned Moodle attempt'),
            'foreground' => new value(PARAM_BOOL, 'Whether the examination is visible in the foreground')]);
    }
    public static function set_presence(int $attemptid, bool $foreground): array {
        $p = self::validate_parameters(self::set_presence_parameters(), compact('attemptid', 'foreground'));
        return sessions::set_presence($p['attemptid'], $p['foreground']);
    }
    public static function set_presence_returns(): structure { return self::open_session_returns(); }
    public static function issue_unlock_parameters(): parameters {
        return new parameters(['sessionid' => new value(PARAM_INT, 'Locked student attempt session')]);
    }
    public static function issue_unlock(int $sessionid): array {
        $p = self::validate_parameters(self::issue_unlock_parameters(), compact('sessionid'));
        return sessions::issue_unlock($p['sessionid']);
    }
    public static function issue_unlock_returns(): structure {
        return new structure(['token' => new value(PARAM_ALPHANUMEXT, 'One-use secret; display only to its intended student'),
            'expires' => new value(PARAM_INT, 'Server Unix seconds; expires after ten minutes')]);
    }
    public static function redeem_unlock_parameters(): parameters {
        return new parameters(['sessionid' => new value(PARAM_INT, 'Locked student attempt session'),
            'token' => new value(PARAM_ALPHANUMEXT, 'Creator-issued one-use secret')]);
    }
    public static function redeem_unlock(int $sessionid, string $token): array {
        $p = self::validate_parameters(self::redeem_unlock_parameters(), compact('sessionid', 'token'));
        return sessions::redeem_unlock($p['sessionid'], $p['token']);
    }
    public static function redeem_unlock_returns(): structure { return self::open_session_returns(); }

}
