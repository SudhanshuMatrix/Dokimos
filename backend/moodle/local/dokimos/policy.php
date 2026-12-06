<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');

$quizid = required_param('quizid', PARAM_INT);
$cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
require_login($cm->course, false, $cm);
$context = \local_dokimos\policy::context($quizid, 'local/dokimos:manage');
require_capability('mod/quiz:manage', $context);
$PAGE->set_context($context);
$PAGE->set_url('/local/dokimos/policy.php', ['quizid' => $quizid]);
$PAGE->set_title('Dokimos — Examination policy');
$PAGE->set_heading('Dokimos examination policy');
$form = new \local_dokimos\form\policy_form(null, ['quizid' => $quizid]);
if ($form->is_cancelled()) {
    redirect(new moodle_url('/mod/quiz/view.php', ['id' => $cm->id]));
}
if ($data = $form->get_data()) {
    \local_dokimos\policy::save($quizid, (array)$data);
    redirect($PAGE->url, 'Policy saved. Existing sessions keep their accepted policy.', null,
        \core\output\notification::NOTIFY_SUCCESS);
}
$form->set_data((object)\local_dokimos\policy::configured($quizid));
echo $OUTPUT->header();
echo $OUTPUT->heading('Knowledge put to the test.');
echo html_writer::link(new moodle_url('/local/dokimos/accommodation.php', ['quizid' => $quizid]),
    'Manage accessibility accommodations', ['class' => 'btn btn-secondary mb-3']);
$form->display();
echo $OUTPUT->footer();
