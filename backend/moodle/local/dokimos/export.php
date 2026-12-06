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
    throw new invalid_parameter_exception('Unsupported export format.');
}
// Large data sets are bounded explicitly, never silently truncated.
$first = \local_dokimos\reviews::get($quizid, 0, 100);
if ($first['total'] > 10000) {
    throw new moodle_exception('toomanyrecords', 'error');
}
$headers = ['Participant', 'User ID', 'Attempt', 'Event', 'Client time (UTC)', 'Received time (UTC)',
    'Metadata', 'Human assessment', 'Review note'];
$rows = [];
for ($page = 0; $page * 100 < max(1, $first['total']); $page++) {
    $result = $page === 0 ? $first : \local_dokimos\reviews::get($quizid, $page, 100);
    foreach ($result['events'] as $event) {
        $rows[] = [$event['fullname'], $event['userid'], $event['attemptid'], $event['type'],
            gmdate('Y-m-d H:i:s', $event['occurredat']), gmdate('Y-m-d H:i:s', $event['receivedat']),
            $event['details'], $event['disposition'], $event['note']];
    }
}
$filename = 'Dokimos-examination-' . $quizid . '-advisory-events.' . $format;
if ($format === 'csv') {
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Cache-Control: private, no-store');
    $output = fopen('php://output', 'wb');
    fputcsv($output, $headers, ',', '"', '');
    foreach ($rows as $row) {
        // Prevent spreadsheet formula injection from participant names or examiner notes.
        $row = array_map(static fn($value) => preg_match('/^[\s]*[=+@-]/u', (string)$value) ? "'" . $value : $value, $row);
        fputcsv($output, $row, ',', '"', '');
    }
    fclose($output);
    exit;
}
require_once($CFG->libdir . '/pdflib.php');
$pdf = new pdf('L');
$pdf->setPrintHeader(false);
$pdf->setPrintFooter(true);
$pdf->AddPage();
$pdf->SetFont('freesans', '', 9);
$pdf->writeHTML('<h1>Dokimos — Advisory examination events</h1><p>' . s(get_string('advisory', 'local_dokimos')) . '</p>');
$table = '<table border="1" cellpadding="4"><thead><tr>';
foreach ($headers as $header) {
    $table .= '<th>' . s($header) . '</th>';
}
$table .= '</tr></thead><tbody>';
foreach ($rows as $row) {
    $table .= '<tr>';
    foreach ($row as $cell) {
        $table .= '<td>' . s((string)$cell) . '</td>';
    }
    $table .= '</tr>';
}
$pdf->writeHTML($table . '</tbody></table>');
$pdf->Output($filename, 'D');
exit;
