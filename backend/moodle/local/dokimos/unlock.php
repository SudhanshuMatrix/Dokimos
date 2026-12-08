<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');

$sessionid = required_param('sessionid', PARAM_INT);
$session = $DB->get_record('local_dokimos_session', ['id' => $sessionid], '*', MUST_EXIST);
$quizid = (int)$session->quizid;
$cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
require_login($cm->course, false, $cm);
$context = \local_dokimos\policy::require_review_user($quizid, (int)$session->userid);
if (!\local_dokimos\sessions::can_unlock_quiz($quizid)) {
    throw new moodle_exception('unlockui_creatoronly', 'local_dokimos');
}
header('Cache-Control: no-store, private, max-age=0');
header('Pragma: no-cache');
header('Referrer-Policy: no-referrer');

$issued = null;
$failure = false;
if (data_submitted()) {
    require_sesskey();
    $action = required_param('action', PARAM_ALPHA);
    try {
        if ($action === 'issue') {
            $issued = \local_dokimos\sessions::issue_unlock($sessionid);
        } else if ($action === 'redeem') {
            $token = required_param('unlocktoken', PARAM_ALPHANUMEXT);
            \local_dokimos\sessions::redeem_unlock($sessionid, $token);
            redirect(new moodle_url('/local/dokimos/review.php', ['quizid' => $quizid]),
                get_string('unlockui_success', 'local_dokimos'), null, \core\output\notification::NOTIFY_SUCCESS);
        } else {
            throw new invalid_parameter_exception('Invalid unlock action.');
        }
    } catch (moodle_exception $error) {
        // Never put a submitted token into an exception, URL, log or notification.
        $failure = true;
    }
}

$participant = \core_user::get_user((int)$session->userid, '*', MUST_EXIST);
// Context validation inside the helper resets PAGE state. Finish authorization before
// page setup/output, then render the stored decision without re-entering that helper.
$canissue = \local_dokimos\sessions::can_issue_unlock($sessionid);
$PAGE->set_context($context);
$PAGE->set_url('/local/dokimos/unlock.php', ['sessionid' => $sessionid]);
$PAGE->set_title(get_string('unlockui_title', 'local_dokimos'));
$PAGE->set_heading(get_string('unlockui_title', 'local_dokimos'));
$PAGE->set_cacheable(false);
echo $OUTPUT->header();
echo html_writer::link(new moodle_url('/local/dokimos/review.php', ['quizid' => $quizid]),
    get_string('unlockui_back', 'local_dokimos'), ['class' => 'btn btn-secondary mb-3']);
echo html_writer::tag('p', get_string('unlockui_participant', 'local_dokimos', (object)[
    'name' => s(fullname($participant)), 'attempt' => (int)$session->attemptid,
]));
echo $OUTPUT->notification(get_string('unlockui_locknotice', 'local_dokimos'), \core\output\notification::NOTIFY_INFO);
if ($failure) {
    echo $OUTPUT->notification(get_string('unlockui_failed', 'local_dokimos'), \core\output\notification::NOTIFY_ERROR);
}
if ($issued !== null) {
    echo $OUTPUT->heading(get_string('unlockui_code', 'local_dokimos'), 3);
    echo html_writer::tag('p', html_writer::tag('code', s($issued['token']), ['class' => 'text-break']));
    echo html_writer::tag('p', get_string('unlockui_expires', 'local_dokimos', userdate($issued['expires'])));
    echo html_writer::tag('p', get_string('unlockui_codehelp', 'local_dokimos'));
}
if ($canissue) {
    echo html_writer::start_tag('form', ['method' => 'post', 'action' => $PAGE->url->out(false),
        'autocomplete' => 'off', 'class' => 'mb-4']);
    foreach (['sessionid' => $sessionid, 'sesskey' => sesskey(), 'action' => 'issue'] as $name => $value) {
        echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => $name, 'value' => $value]);
    }
    echo html_writer::tag('p', get_string('unlockui_regeneratehelp', 'local_dokimos'));
    echo html_writer::tag('button', get_string('unlockui_generate', 'local_dokimos'),
        ['type' => 'submit', 'class' => 'btn btn-primary']);
    echo html_writer::end_tag('form');

    echo $OUTPUT->heading(get_string('unlockui_redeemtitle', 'local_dokimos'), 3);
    echo html_writer::tag('p', get_string('unlockui_redeemhelp', 'local_dokimos'));
    echo html_writer::start_tag('form', ['method' => 'post', 'action' => $PAGE->url->out(false), 'autocomplete' => 'off']);
    foreach (['sessionid' => $sessionid, 'sesskey' => sesskey(), 'action' => 'redeem'] as $name => $value) {
        echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => $name, 'value' => $value]);
    }
    echo html_writer::tag('label', get_string('unlockui_code', 'local_dokimos'), ['for' => 'dokimos-unlock-token']);
    echo html_writer::empty_tag('input', ['type' => 'password', 'name' => 'unlocktoken', 'id' => 'dokimos-unlock-token',
        'maxlength' => 64, 'required' => 'required', 'autocomplete' => 'off', 'class' => 'form-control mb-3']);
    echo html_writer::tag('button', get_string('unlockui_redeem', 'local_dokimos'),
        ['type' => 'submit', 'class' => 'btn btn-primary']);
    echo html_writer::end_tag('form');
} else {
    echo $OUTPUT->notification(get_string('unlockui_notlocked', 'local_dokimos'), \core\output\notification::NOTIFY_INFO);
}
echo $OUTPUT->footer();
