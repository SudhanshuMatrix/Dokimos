<?php
// SPDX-License-Identifier: GPL-3.0-or-later
require_once(__DIR__ . '/../../config.php');
$quizid = required_param('quizid', PARAM_INT);
$format = required_param('format', PARAM_ALPHA);
$cm = get_coursemodule_from_instance('quiz', $quizid, 0, false, MUST_EXIST);
require_login($cm->course, false, $cm);
require_sesskey();
$context = \local_dokimos\policy::context($quizid, 'local/dokimos:review');
require_capability('mod/quiz:viewreports', $context);
if (!in_array($format, ['csv', 'pdf'], true)) {
    throw new invalid_parameter_exception('Unsupported format.');
}
$quiz = $DB->get_record('quiz', ['id' => $quizid], '*', MUST_EXIST);
$participants = $DB->get_records_sql('SELECT DISTINCT u.id, u.firstname, u.lastname, u.middlename,
        u.alternatename, u.firstnamephonetic, u.lastnamephonetic, g.grade
    FROM {quiz_attempts} a JOIN {user} u ON u.id = a.userid
    LEFT JOIN {quiz_grades} g ON g.quiz = a.quiz AND g.userid = a.userid
    WHERE a.quiz = :quizid AND a.preview = 0 ORDER BY u.id', ['quizid' => $quizid], 0, 10001);
if (count($participants) > 10000) {
    throw new invalid_parameter_exception('Export exceeds 10000 participants. Use Moodle gradebook exports for larger reports.');
}
$rows = [];
foreach ($participants as $user) {
    try {
        \local_dokimos\policy::require_review_user($quizid, (int)$user->id);
    } catch (moodle_exception $error) {
        if ($error->errorcode === 'groupaccessdenied') {
            continue;
        }
        throw $error;
    }
    $rows[] = [fullname($user), $user->id, $user->grade === null ? 'Not graded' : format_float($user->grade, $quiz->decimalpoints),
        format_float($quiz->grade, $quiz->decimalpoints)];
}
$headers = ['Participant', 'User ID', 'Current Moodle quiz grade', 'Maximum grade'];
$filename = 'Dokimos-examination-' . $quizid . '-results.' . $format;
if ($format === 'csv') {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Cache-Control: private, no-store');
    $stream = fopen('php://output', 'wb');
    fputcsv($stream, $headers, ',', '"', '');
    foreach ($rows as $row) {
        $row = array_map(static fn($cell) => preg_match('/^[\s]*[=+@-]/u', (string)$cell) ? "'" . $cell : $cell, $row);
        fputcsv($stream, $row, ',', '"', '');
    }
    fclose($stream);
    exit;
}
require_once($CFG->libdir . '/pdflib.php');
$pdf = new pdf();
$pdf->setPrintHeader(false);
$pdf->AddPage();
$pdf->SetFont('freesans', '', 10);
$pdf->writeHTML('<h1>' . s(format_string($quiz->name)) . '</h1><p>Current Moodle grades · ' . gmdate('Y-m-d H:i') .
    ' UTC. This examiner export does not publish grades to students; Moodle review settings govern publication.</p>');
$html = '<table border="1" cellpadding="5"><tr>';
foreach ($headers as $header) {
    $html .= '<th>' . s($header) . '</th>';
}
$html .= '</tr>';
foreach ($rows as $row) {
    $html .= '<tr>' . implode('', array_map(static fn($cell) => '<td>' . s((string)$cell) . '</td>', $row)) . '</tr>';
}
$pdf->writeHTML($html . '</table>');
$pdf->Output($filename, 'D');
