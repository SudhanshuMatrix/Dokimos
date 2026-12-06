<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');
require_login();
$context = context_system::instance();
$PAGE->set_context($context);
$PAGE->set_url('/local/dokimos/index.php');
$PAGE->set_title('Dokimos — Examination management');
$PAGE->set_heading('Dokimos · Knowledge put to the test.');
echo $OUTPUT->header();
echo $OUTPUT->heading('Examination management');
echo html_writer::tag('p', 'Manage assessment content and grading with Moodle. Dokimos adds consented device checks, session validation and human review of advisory proctoring events.');
if (has_capability('moodle/user:update', $context)) {
    echo html_writer::link(new moodle_url('/admin/user.php'), 'Manage students and examiners', ['class' => 'btn btn-secondary mr-2 mb-3']);
}
if (has_capability('moodle/site:config', $context)) {
    echo html_writer::link(new moodle_url('/admin/settings.php', ['section' => 'webservicesoverview']),
        'REST and authentication configuration', ['class' => 'btn btn-secondary mr-2 mb-3']);
    echo html_writer::link(new moodle_url('/report/log/index.php'), 'Institution audit logs', ['class' => 'btn btn-secondary mb-3']);
}
$courses = has_capability('moodle/course:viewhiddencourses', $context) ? get_courses() : enrol_get_my_courses();
$visible = false;
foreach ($courses as $course) {
    if ($course->id == SITEID) {
        continue;
    }
    $coursecontext = context_course::instance($course->id);
    if (!has_capability('local/dokimos:review', $coursecontext) && !has_capability('local/dokimos:manage', $coursecontext)) {
        continue;
    }
    $visible = true;
    echo $OUTPUT->heading(format_string($course->fullname), 3);
    foreach ([
        ['mod/quiz:addinstance', '/course/modedit.php', ['add' => 'quiz', 'course' => $course->id, 'section' => 0], 'Create examination'],
        ['moodle/question:viewall', '/question/edit.php', ['courseid' => $course->id], 'Question banks and categories'],
        ['moodle/course:managegroups', '/group/index.php', ['id' => $course->id], 'Examination groups'],
        ['moodle/course:enrolreview', '/user/index.php', ['id' => $course->id], 'Manage participants and roles'],
    ] as [$capability, $path, $params, $label]) {
        if (has_capability($capability, $coursecontext)) {
            echo html_writer::link(new moodle_url($path, $params), $label, ['class' => 'btn btn-secondary mr-2 mb-3']);
        }
    }
    $table = new html_table();
    $table->head = ['Examination', 'Window', 'Monitoring', 'Actions'];
    $modinfo = get_fast_modinfo($course);
    foreach ($modinfo->get_instances_of('quiz') as $cm) {
        $modulecontext = context_module::instance($cm->id);
        if (!$cm->uservisible || !has_capability('mod/quiz:view', $modulecontext)) {
            continue;
        }
        $quiz = $DB->get_record('quiz', ['id' => $cm->instance], 'id,timeopen,timeclose', MUST_EXIST);
        $policy = \local_dokimos\policy::configured((int)$quiz->id);
        $links = [];
        if (has_capability('local/dokimos:review', $modulecontext) && has_capability('mod/quiz:viewreports', $modulecontext)) {
            $links[] = html_writer::link(new moodle_url('/local/dokimos/review.php', ['quizid' => $quiz->id]), 'Live sessions / event review');
            $links[] = html_writer::link(new moodle_url('/mod/quiz/report.php', ['id' => $cm->id, 'mode' => 'overview']), 'Grade and publish results');
            $links[] = html_writer::link(new moodle_url('/mod/quiz/report.php', ['id' => $cm->id, 'mode' => 'grading']), 'Evaluate subjective answers');
            foreach (['csv', 'pdf'] as $format) {
                $links[] = html_writer::link(new moodle_url('/local/dokimos/results.php', [
                    'quizid' => $quiz->id, 'format' => $format, 'sesskey' => sesskey(),
                ]), 'Results ' . strtoupper($format));
            }
        }
        if (has_capability('local/dokimos:manage', $modulecontext)) {
            $links[] = html_writer::link(new moodle_url('/local/dokimos/policy.php', ['quizid' => $quiz->id]), 'Policy / accommodations');
            $links[] = html_writer::link(new moodle_url('/course/modedit.php', ['update' => $cm->id]), 'Schedule and settings');
            $links[] = html_writer::link(new moodle_url('/mod/quiz/edit.php', ['cmid' => $cm->id]), 'Edit examination questions');
        }
        $table->data[] = [
            html_writer::link(new moodle_url('/mod/quiz/view.php', ['id' => $cm->id]), format_string($cm->name)),
            ($quiz->timeopen ? userdate($quiz->timeopen) : 'No opening limit') . '<br>' .
                ($quiz->timeclose ? userdate($quiz->timeclose) : 'No closing limit'),
            $policy['enabled'] ? 'Consent required · advisory only' : 'Not enabled', implode('<br>', $links),
        ];
    }
    echo html_writer::table($table);
}
if (!$visible) {
    echo $OUTPUT->notification('Your Moodle account does not have examination-management permissions in any accessible course. Students can open assigned examinations from the Dokimos app.',
        \core\output\notification::NOTIFY_INFO);
}
echo $OUTPUT->footer();
