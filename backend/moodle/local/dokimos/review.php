<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');

$quizid = required_param('quizid', PARAM_INT);
$page = optional_param('page', 0, PARAM_INT);
$sessionpage = optional_param('sessionpage', 0, PARAM_INT);
$cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
require_login($cm->course, false, $cm);
$context = \local_dokimos\policy::context($quizid, 'local/dokimos:review');
require_capability('mod/quiz:viewreports', $context);

if (data_submitted()) {
    require_sesskey();
    $eventid = required_param('eventid', PARAM_INT);
    // Verify posted row belongs to the page quiz before applying any decision.
    $event = $DB->get_record('local_dokimos_event', ['id' => $eventid], '*', MUST_EXIST);
    $session = $DB->get_record('local_dokimos_session', ['id' => $event->sessionid, 'quizid' => $quizid], '*', MUST_EXIST);
    \local_dokimos\reviews::review($eventid, required_param('disposition', PARAM_ALPHA), optional_param('note', '', PARAM_TEXT));
    redirect(new moodle_url('/local/dokimos/review.php', ['quizid' => $quizid, 'page' => $page]),
        'Human assessment saved. Examination grades were not changed.', null, \core\output\notification::NOTIFY_SUCCESS);
}
$result = \local_dokimos\reviews::get($quizid, $page, 50);
$livesessions = \local_dokimos\reviews::live_sessions($quizid, $sessionpage);
// The authorization helper validates context and can reset Moodle PAGE state.
// Resolve every row's eligibility before final page setup and rendering.
$unlockable = [];
foreach ($livesessions as $session) {
    if (!empty($session['locked'])) {
        $unlockable[(int)$session['id']] = \local_dokimos\sessions::can_issue_unlock((int)$session['id']);
    }
}
$PAGE->set_context($context);
$PAGE->set_url('/local/dokimos/review.php', ['quizid' => $quizid]);
$PAGE->set_title(get_string('reviewtitle', 'local_dokimos'));
$PAGE->set_heading(get_string('reviewtitle', 'local_dokimos'));
$PAGE->set_cacheable(false);
echo $OUTPUT->header();
echo $OUTPUT->notification(get_string('advisory', 'local_dokimos'), \core\output\notification::NOTIFY_INFO);
echo html_writer::tag('p', 'Sessions: ' . $result['summary']['sessions'] . ' · In progress: ' . $result['summary']['active'] .
    ' · Events: ' . $result['total'] . ' · Awaiting review: ' . $result['summary']['unreviewed']);
foreach (['csv' => 'Export CSV', 'pdf' => 'Export PDF'] as $format => $label) {
    echo html_writer::link(new moodle_url('/local/dokimos/export.php', ['quizid' => $quizid, 'format' => $format,
        'sesskey' => sesskey()]), $label, ['class' => 'btn btn-secondary mr-2 mb-3']);
}
echo html_writer::link(new moodle_url('/mod/quiz/report.php', ['id' => $cm->id, 'mode' => 'overview']),
    'Moodle grading and results', ['class' => 'btn btn-secondary mb-3']);
$sessiontable = new html_table();
$sessiontable->head = ['Participant', 'Moodle attempt state',
    get_string('unlockui_sessionstatus', 'local_dokimos'), get_string('unlockui_facecount', 'local_dokimos'),
    'Last synchronization', 'Review threshold', get_string('unlockui_recovery', 'local_dokimos')];
foreach ($livesessions as $session) {
    $locked = !empty($session['locked']);
    $lockstatus = get_string($locked ? 'unlockui_locked' : 'unlockui_unlocked', 'local_dokimos');
    $reasons = ['background_timeout', 'heartbeat_timeout', 'face_anomalies'];
    if ($locked && in_array($session['lockreason'], $reasons, true)) {
        $lockstatus .= '<br>' . get_string('unlockui_reason_' . $session['lockreason'], 'local_dokimos');
    }
    $recovery = $locked ? get_string('unlockui_creatoronly', 'local_dokimos') : '';
    if ($locked && !empty($unlockable[(int)$session['id']])) {
        $recovery = html_writer::link(new moodle_url('/local/dokimos/unlock.php', ['sessionid' => $session['id']]),
            get_string('unlockui_open', 'local_dokimos'), ['class' => 'btn btn-secondary']);
    }
    $sessiontable->data[] = [
        html_writer::link(new moodle_url('/mod/quiz/review.php', ['attempt' => $session['attemptid']]), s($session['fullname'])),
        s($session['state']), $lockstatus, (int)$session['warningcount'] . ' / 3', userdate($session['lastseen']),
        $session['attention'] ? 'Review threshold reached (' . $session['flagcount'] . ' advisory events)' :
            $session['flagcount'] . ' advisory events',
        $recovery,
    ];
}
echo $OUTPUT->heading('Examination sessions', 3);
echo html_writer::tag('p', get_string('unlockui_reviewnotice', 'local_dokimos'));
echo html_writer::tag('p', get_string('unlockui_locknotice', 'local_dokimos'));
echo html_writer::table($sessiontable);
echo $OUTPUT->paging_bar($result['summary']['sessions'], $sessionpage, 100,
    new moodle_url($PAGE->url, ['page' => $page]), 'sessionpage');
echo $OUTPUT->heading('Advisory event review', 3);
$table = new html_table();
$table->head = ['Participant / attempt', 'Client event time', 'Event and metadata', 'Human assessment'];
foreach ($result['events'] as $event) {
    $who = s($event['fullname']) . '<br>' . html_writer::link(new moodle_url('/mod/quiz/review.php',
        ['attempt' => $event['attemptid']]), 'Attempt ' . $event['attemptid']);
    $time = userdate($event['occurredat']) . '<br><small>Received ' . userdate($event['receivedat']) . '</small>';
    $description = s($event['type']) . '<br>' . html_writer::tag('code', s($event['details']));
    $form = html_writer::start_tag('form', ['method' => 'post', 'action' => $PAGE->url->out(false)]);
    foreach (['sesskey' => sesskey(), 'quizid' => $quizid, 'eventid' => $event['id'], 'page' => $page] as $name => $value) {
        $form .= html_writer::empty_tag('input', ['type' => 'hidden', 'name' => $name, 'value' => $value]);
    }
    $form .= html_writer::tag('p', 'Current: ' . s($event['disposition']));
    $form .= html_writer::select(['cleared' => 'Cleared', 'needsfollowup' => 'Needs human follow-up',
        'accommodation' => 'Explained by accommodation'], 'disposition', $event['disposition'], false,
        ['aria-label' => 'Assessment for event ' . $event['id']]);
    $form .= html_writer::tag('textarea', s($event['note']), ['name' => 'note', 'maxlength' => 2000,
        'rows' => 2, 'class' => 'form-control my-2', 'aria-label' => 'Review note']);
    $form .= html_writer::tag('button', 'Save assessment', ['type' => 'submit', 'class' => 'btn btn-primary']);
    $form .= html_writer::end_tag('form');
    $table->data[] = [$who, $time, $description, $form];
}
echo html_writer::table($table);
echo $OUTPUT->paging_bar($result['total'], $page, 50, $PAGE->url);
echo $OUTPUT->footer();
