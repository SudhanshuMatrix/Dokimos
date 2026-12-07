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
$PAGE->set_cacheable(false);
if (data_submitted() && optional_param('action', '', PARAM_ALPHA) === 'assignowner') {
    require_sesskey();
    if (!is_siteadmin()) {
        throw new moodle_exception('unlockui_adminonly', 'local_dokimos');
    }
    if (\local_dokimos\sessions::get_owner($quizid) !== null) {
        throw new moodle_exception('unlockui_ownerexists', 'local_dokimos');
    }
    if (!required_param('confirmowner', PARAM_BOOL)) {
        throw new moodle_exception('unlockui_confirmrequired', 'local_dokimos');
    }
    \local_dokimos\sessions::assign_owner($quizid, required_param('teacherid', PARAM_INT));
    redirect($PAGE->url, get_string('unlockui_ownersaved', 'local_dokimos'), null,
        \core\output\notification::NOTIFY_SUCCESS);
}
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
echo $OUTPUT->heading(get_string('unlockui_ownerheading', 'local_dokimos'), 3);
$owner = \local_dokimos\sessions::get_owner($quizid);
if ($owner !== null) {
    $teacher = \core_user::get_user((int)$owner->userid, '*', MUST_EXIST);
    echo html_writer::tag('p', get_string('unlockui_ownername', 'local_dokimos', s(fullname($teacher))));
    echo html_writer::tag('p', get_string('unlockui_ownerhelp', 'local_dokimos'));
} else {
    echo $OUTPUT->notification(get_string('unlockui_noowner', 'local_dokimos'), \core\output\notification::NOTIFY_WARNING);
    if (is_siteadmin()) {
        $teachers = get_enrolled_users($context, 'mod/quiz:manage', 0, 'u.*', 'u.lastname, u.firstname', 0, 0, true);
        $options = [];
        foreach ($teachers as $teacher) {
            if (empty($teacher->deleted) && empty($teacher->suspended) &&
                    has_capability('local/dokimos:manage', $context, $teacher->id)) {
                $options[$teacher->id] = fullname($teacher) . ' (ID ' . $teacher->id . ')';
            }
        }
        if ($options) {
            echo html_writer::start_tag('form', ['method' => 'post', 'action' => $PAGE->url->out(false), 'class' => 'mb-4']);
            foreach (['quizid' => $quizid, 'sesskey' => sesskey(), 'action' => 'assignowner'] as $name => $value) {
                echo html_writer::empty_tag('input', ['type' => 'hidden', 'name' => $name, 'value' => $value]);
            }
            echo html_writer::tag('label', get_string('unlockui_selectteacher', 'local_dokimos'),
                ['for' => 'dokimos-owner-teacher']);
            echo html_writer::select($options, 'teacherid', '', ['' => get_string('choose')],
                ['id' => 'dokimos-owner-teacher', 'required' => 'required', 'class' => 'mb-3']);
            echo html_writer::tag('p', html_writer::empty_tag('input', ['type' => 'checkbox',
                'name' => 'confirmowner', 'id' => 'dokimos-confirm-owner', 'value' => 1, 'required' => 'required']) .
                ' ' . html_writer::tag('label', get_string('unlockui_confirmowner', 'local_dokimos'),
                    ['for' => 'dokimos-confirm-owner']));
            echo html_writer::tag('button', get_string('unlockui_assignowner', 'local_dokimos'),
                ['type' => 'submit', 'class' => 'btn btn-secondary']);
            echo html_writer::end_tag('form');
        } else {
            echo html_writer::tag('p', get_string('unlockui_noteachers', 'local_dokimos'));
        }
    }
}
echo html_writer::link(new moodle_url('/local/dokimos/accommodation.php', ['quizid' => $quizid]),
    'Manage accessibility accommodations', ['class' => 'btn btn-secondary mb-3']);
$form->display();
echo $OUTPUT->footer();
