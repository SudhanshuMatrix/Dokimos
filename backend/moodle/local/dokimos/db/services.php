<?php
// SPDX-License-Identifier: GPL-3.0-or-later
defined('MOODLE_INTERNAL') || die();

$functions = [];
foreach ([
    'get_policy' => ['read', 'mod/quiz:view', 'Read effective proctoring policy and role capabilities.'],
    'prepare_session' => ['write', 'local/dokimos:attempt', 'Record consent and issue a short-lived preflight grant.'],
    'open_session' => ['write', 'local/dokimos:attempt', 'Bind a grant to an owned Moodle quiz attempt idempotently.'],
    'get_session' => ['write', 'local/dokimos:attempt', 'Validate own session and refresh server deadline and Moodle state.'],
    'set_presence' => ['write', 'local/dokimos:attempt', 'Record owned attempt foreground/background presence.'],
    'issue_unlock' => ['write', 'local/dokimos:manage,mod/quiz:manage', 'Exact recorded creator issues an expiring one-use unlock token.'],
    'redeem_unlock' => ['write', '', 'Attempt owner or exact creator redeems an attempt-bound authorization.'],
    'append_events' => ['write', 'local/dokimos:attempt', 'Append advisory metadata events with idempotency and rate limits.'],
    'finish_session' => ['write', 'local/dokimos:attempt', 'Confirm Moodle already submitted the attempt; does not submit answers.'],
    'get_review' => ['read', 'local/dokimos:review,mod/quiz:viewreports', 'Read paginated events allowed by Moodle groups and capabilities.'],
    'review_event' => ['write', 'local/dokimos:review,mod/quiz:viewreports', 'Append a human review decision without changing a grade.'],
] as $method => [$type, $capabilities, $description]) {
    $functions['local_dokimos_' . $method] = [
        'classname' => 'local_dokimos\\external\\api',
        'methodname' => $method, 'type' => $type, 'description' => $description,
        'capabilities' => $capabilities, 'ajax' => false,
        'services' => [MOODLE_OFFICIAL_MOBILE_SERVICE],
    ];
}
