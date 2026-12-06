<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');

$quizid = required_param('quizid', PARAM_INT);
$cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
require_login($cm->course, false, $cm);
$context = \local_dokimos\policy::context($quizid, 'local/dokimos:manage');
require_capability('mod/quiz:manage', $context);
$PAGE->set_context($context);
$PAGE->set_url('/local/dokimos/accommodation.php', ['quizid' => $quizid]);
$PAGE->set_title('Dokimos — Accommodations');
$PAGE->set_heading('Examination accommodations');
$form = new \local_dokimos\form\accommodation_form(null, ['quizid' => $quizid]);
if ($form->is_cancelled()) {
    redirect(new moodle_url('/local/dokimos/policy.php', ['quizid' => $quizid]));
}
if ($data = $form->get_data()) {
    $participant = \core_user::get_user($data->userid, '*', MUST_EXIST);
    \core_user::require_active_user($participant);
    if (!is_enrolled($context, $participant, '', true)) {
        throw new moodle_exception('notenrolled', 'quiz');
    }
    \local_dokimos\policy::require_review_user($quizid, (int)$participant->id);
    if (!empty($data->expires) && $data->expires <= time()) {
        throw new invalid_parameter_exception('The accommodation expiry must be in the future.');
    }
    $conditions = ['quizid' => $quizid, 'userid' => $participant->id];
    $transaction = $DB->start_delegated_transaction();
    $DB->delete_records('local_dokimos_exemption', $conditions);
    if (empty($data->remove)) {
        $DB->insert_record('local_dokimos_exemption', (object)($conditions + [
            'contextid' => $context->id, 'expires' => (int)$data->expires,
            'createdby' => $USER->id, 'timecreated' => time(),
        ]));
    }
    $transaction->allow_commit();
    // Reuse Moodle's privacy-preserving event without recording health reasons.
    \local_dokimos\event\policy_updated::create([
        'context' => $context, 'objectid' => 0, 'relateduserid' => $participant->id,
        'other' => ['quizid' => $quizid, 'accommodation' => empty($data->remove)],
    ])->trigger();
    redirect($PAGE->url, 'Accommodation saved.', null, \core\output\notification::NOTIFY_SUCCESS);
}
echo $OUTPUT->header();
$form->display();
echo $OUTPUT->footer();
