<?php
// SPDX-License-Identifier: Apache-2.0
// Ephemeral screenshot fixtures only. Never install this script in Moodle's web directory.
if (PHP_SAPI !== 'cli' || getenv('DOKIMOS_SCREENSHOT_DEMO') !== '1') {
    fwrite(STDERR, "Screenshot fixtures require CLI and the explicit demo environment flag.\n");
    exit(2);
}
define('CLI_SCRIPT', true);
require('/var/www/html/config.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/course/modlib.php');
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->libdir . '/enrollib.php');
require_once($CFG->dirroot . '/mod/quiz/lib.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');
require_once($CFG->libdir . '/questionlib.php');
require_once($CFG->dirroot . '/question/format.php');
require_once($CFG->dirroot . '/question/format/xml/format.php');

const SCREENSHOT_COURSE = 'DOKIMOS-SCREENSHOT-DEMO';
const SCREENSHOT_STUDENT = 'demo.student';
const SCREENSHOT_TEACHER = 'demo.teacher';

/** Output is redirected into a private CI file; credentials must never be printed in job logs. */
function screenshot_json(array $data): void {
    fwrite(STDOUT, json_encode($data, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . "\n");
}

/** Create a synthetic local account using Moodle's password API. */
function screenshot_user(string $username, string $firstname, string $lastname, string $password): stdClass {
    global $CFG, $DB;
    $id = user_create_user((object)[
        'username' => $username, 'auth' => 'manual', 'confirmed' => 1,
        'mnethostid' => $CFG->mnet_localhost_id, 'firstname' => $firstname, 'lastname' => $lastname,
        'email' => str_replace('.', '-', $username) . '@example.invalid', 'emaildisplay' => 0,
        'city' => 'Examination Centre', 'country' => 'IN', 'lang' => 'en', 'timezone' => 'UTC',
    ], false);
    $user = $DB->get_record('user', ['id' => $id], '*', MUST_EXIST);
    update_internal_user_password($user, $password);
    return $DB->get_record('user', ['id' => $id], '*', MUST_EXIST);
}

/** Production module creation API creates course-module, calendar and quiz records together. */
function screenshot_quiz(stdClass $course, string $name, int $opens, int $closes): stdClass {
    global $DB;
    $defaults = function_exists('quiz_get_default_options') ? (array)quiz_get_default_options() : [];
    $data = (object)array_merge($defaults, [
        'course' => $course->id, 'module' => $DB->get_field('modules', 'id', ['name' => 'quiz'], MUST_EXIST),
        'modulename' => 'quiz', 'section' => 0, 'visible' => 1, 'visibleoncoursepage' => 1,
        'groupmode' => 0, 'groupingid' => 0, 'completion' => 0, 'completionview' => 0,
        'completionusegrade' => 0, 'completionexpected' => 0, 'showdescription' => 1,
        'name' => $name,
        'introeditor' => ['text' => '<p>Demonstration assessment: 60 minutes · 3 questions · 10 marks.</p>' .
            '<p>Read each question carefully. Your saved answers remain available if an examination is interrupted. ' .
            'The examination timer continues during an interruption.</p>', 'format' => FORMAT_HTML, 'itemid' => 0],
        'timeopen' => $opens, 'timeclose' => $closes, 'timelimit' => 3600,
        'overduehandling' => 'autosubmit', 'graceperiod' => 0, 'preferredbehaviour' => 'deferredfeedback',
        'attempts' => 1, 'attemptonlast' => 0, 'grademethod' => 1,
        'decimalpoints' => 2, 'questiondecimalpoints' => -1, 'questionsperpage' => 1,
        'navmethod' => 'free', 'shuffleanswers' => 0, 'sumgrades' => 0, 'grade' => 10,
        'reviewattempt' => 0x11110, 'reviewcorrectness' => 0x11110, 'reviewmarks' => 0x11110,
        'reviewspecificfeedback' => 0x11110, 'reviewgeneralfeedback' => 0x11110,
        'reviewrightanswer' => 0x11110, 'reviewoverallfeedback' => 0x11110,
        'quizpassword' => '', 'subnet' => '', 'browsersecurity' => '-', 'delay1' => 0, 'delay2' => 0,
        'showuserpicture' => 0, 'showblocks' => 0, 'canredoquestions' => 0,
        'completionattemptsexhausted' => 0, 'completionminattempts' => 0, 'allowofflineattempts' => 0,
    ]);
    $info = add_moduleinfo($data, $course);
    $quiz = $DB->get_record('quiz', ['id' => $info->instance], '*', MUST_EXIST);
    $quiz->cmid = (int)$info->coursemodule;
    return $quiz;
}

/** Import questions with Moodle's production XML importer, including question-bank versions. */
function screenshot_questions(stdClass $course): array {
    global $DB;
    $context = context_course::instance($course->id);
    $categoryid = $DB->insert_record('question_categories', (object)[
        'name' => 'Dokimos demonstration question bank', 'contextid' => $context->id,
        'info' => 'Synthetic questions for screenshot demonstrations only.', 'infoformat' => FORMAT_PLAIN,
        'stamp' => make_unique_id_code(), 'parent' => 0, 'sortorder' => 999,
    ]);
    $category = $DB->get_record('question_categories', ['id' => $categoryid], '*', MUST_EXIST);
    $xml = <<<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="multichoice">
    <name><text>Professional judgement: checking evidence</text></name>
    <questiontext format="html"><text><![CDATA[<p>A monthly report contains a figure that differs from the original data source.</p><p><strong>What is the most appropriate first action?</strong></p>]]></text></questiontext>
    <generalfeedback format="html"><text>Verify evidence before updating a report.</text></generalfeedback>
    <defaultgrade>2</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <single>true</single><shuffleanswers>0</shuffleanswers><answernumbering>abc</answernumbering>
    <answer fraction="0" format="html"><text>Use the figure that makes the report look more favourable.</text><feedback><text/></feedback></answer>
    <answer fraction="100" format="html"><text>Check the original source and document any correction.</text><feedback><text/></feedback></answer>
    <answer fraction="0" format="html"><text>Delete the figure without informing the report owner.</text><feedback><text/></feedback></answer>
    <answer fraction="0" format="html"><text>Publish the report and investigate the difference later.</text><feedback><text/></feedback></answer>
  </question>
  <question type="numerical">
    <name><text>Data interpretation: completion rate</text></name>
    <questiontext format="html"><text><![CDATA[<p>A training programme has <strong>240 participants</strong>. Exactly <strong>20%</strong> completed an optional advanced module.</p><p>How many participants completed the advanced module? Enter a number.</p>]]></text></questiontext>
    <generalfeedback format="html"><text>240 × 0.20 = 48 participants.</text></generalfeedback>
    <defaultgrade>3</defaultgrade><penalty>0.3333333</penalty><hidden>0</hidden>
    <answer fraction="100" format="moodle_auto_format"><text>48</text><feedback><text/></feedback><tolerance>0</tolerance></answer>
    <unitgradingtype>0</unitgradingtype><unitpenalty>0.1</unitpenalty><showunits>0</showunits><unitsleft>0</unitsleft>
  </question>
  <question type="essay">
    <name><text>Written communication: an improvement proposal</text></name>
    <questiontext format="html"><text><![CDATA[<p>Your team wants to reduce errors in a shared monthly report.</p><p><strong>Propose two practical checks and explain how each would improve accuracy.</strong> Write approximately 100–150 words. You may attach a supporting diagram.</p>]]></text></questiontext>
    <generalfeedback format="html"><text>An examiner evaluates clarity, practical steps, and reasoning.</text></generalfeedback>
    <defaultgrade>5</defaultgrade><penalty>0</penalty><hidden>0</hidden>
    <responseformat>editor</responseformat><responserequired>1</responserequired><responsefieldlines>8</responsefieldlines>
    <attachments>1</attachments><attachmentsrequired>0</attachmentsrequired>
    <graderinfo format="html"><text>Award up to five marks for two specific checks and clear explanations.</text></graderinfo>
    <responsetemplate format="html"><text/></responsetemplate>
  </question>
</quiz>
XML;
    $filename = tempnam(sys_get_temp_dir(), 'dokimos-questions-');
    try {
        file_put_contents($filename, $xml);
        $format = new qformat_xml();
        $format->setCategory($category);
        $format->setContexts([$context]);
        $format->setCourse($course);
        $format->setFilename($filename);
        $format->setRealfilename('dokimos-demonstration.xml');
        $format->setMatchgrades('error');
        $format->setCatfromfile(false);
        $format->setContextfromfile(false);
        $format->setStoponerror(true);
        foreach (['importpreprocess', 'importprocess', 'importpostprocess'] as $step) {
            if ($format->$step() === false) { throw new RuntimeException('Question import failed at ' . $step); }
        }
    } finally {
        if (is_file($filename)) { unlink($filename); }
    }
    $questions = array_values($DB->get_records_sql("SELECT q.id, q.qtype FROM {question} q
        JOIN {question_versions} v ON v.questionid = q.id
        JOIN {question_bank_entries} e ON e.id = v.questionbankentryid
        WHERE e.questioncategoryid = :category AND q.parent = 0 ORDER BY q.id", ['category' => $categoryid]));
    if (count($questions) !== 3) { throw new RuntimeException('Expected three imported demonstration questions.'); }
    return $questions;
}

$mode = $argv[1] ?? 'seed';
$bufferlevel = ob_get_level();
ob_start(); // Moodle's XML importer emits progress HTML; fixture stdout must remain JSON only.
try {
    $host = strtolower((string)parse_url($CFG->wwwroot, PHP_URL_HOST));
    if (!in_array($host, ['localhost', '127.0.0.1', '::1', '[::1]'], true)) {
        throw new RuntimeException('Screenshot fixtures are restricted to loopback Moodle sites.');
    }
    \core\session\manager::set_user(get_admin());
    if ($mode === 'lock') {
        $marker = json_decode((string)get_config('local_dokimos', 'screenshotfixture'), true, 8, JSON_THROW_ON_ERROR);
        if (($marker['courseShortname'] ?? '') !== SCREENSHOT_COURSE ||
                !$DB->record_exists('course', ['id' => $marker['courseId'], 'shortname' => SCREENSHOT_COURSE]) ||
                !$DB->record_exists('user', ['id' => $marker['studentId'], 'username' => SCREENSHOT_STUDENT]) ||
                $DB->count_records('course') !== 2 || $DB->count_records('user', ['deleted' => 0]) !== 4) {
            throw new RuntimeException('Lock mode requires the isolated synthetic screenshot fixture.');
        }
        $records = $DB->get_records_sql("SELECT s.* FROM {local_dokimos_session} s
            JOIN {quiz_attempts} a ON a.id = s.attemptid
            WHERE s.quizid = :quizid AND s.userid = :student AND a.state = :state ORDER BY s.id DESC",
            ['quizid' => $marker['quizId'], 'student' => $marker['studentId'], 'state' => \mod_quiz\quiz_attempt::IN_PROGRESS], 0, 1);
        $session = $records ? reset($records) : false;
        if (!$session) { throw new RuntimeException('Start the demonstration attempt in the browser before locking it.'); }
        $lock = \local_dokimos\sessions::lock('attempt:' . $session->attemptid);
        try {
            $session = $DB->get_record('local_dokimos_session', ['id' => $session->id], '*', MUST_EXIST);
            $session->lastseen = time() - 301;
            $session->backgroundsince = 0;
            $DB->update_record('local_dokimos_session', $session);
            \local_dokimos\protection::enforce($session, \mod_quiz\quiz_attempt::create((int)$session->attemptid));
            $result = ['attemptId' => (int)$session->attemptid, 'sessionId' => (int)$session->id,
                'locked' => !empty($session->locked), 'lockreason' => $session->lockreason,
                'teacherUnlockUrl' => $CFG->wwwroot . '/local/dokimos/unlock.php?sessionid=' . $session->id];
        } finally { $lock->release(); }
    } else if ($mode === 'seed') {
        $password = (string)getenv('SCREENSHOT_PASSWORD');
        if (strlen($password) < 12) { throw new RuntimeException('A synthetic screenshot password of at least 12 characters is required.'); }
        if ($DB->count_records('course') !== 1 || $DB->count_records('user', ['deleted' => 0]) !== 2 ||
                $DB->count_records('quiz') !== 0 || get_config('local_dokimos', 'screenshotfixture')) {
            throw new RuntimeException('Seeding is allowed only on a fresh isolated Moodle installation.');
        }
        $teacher = screenshot_user(SCREENSHOT_TEACHER, 'Maya', 'Sharma', $password);
        $student = screenshot_user(SCREENSHOT_STUDENT, 'Aarav', 'Mehta', $password);
        $categoryid = $DB->get_field_sql('SELECT MIN(id) FROM {course_categories}');
        if (!$categoryid) { throw new RuntimeException('The fresh Moodle installation has no course category.'); }
        $course = create_course((object)[
            'category' => $categoryid, 'fullname' => 'Dokimos Examination Centre', 'shortname' => SCREENSHOT_COURSE,
            'summary' => '<p>Practice professional judgement, data interpretation and written communication.</p>' .
                '<p>Sample assessment content for a Dokimos demonstration.</p>',
            'summaryformat' => FORMAT_HTML, 'format' => 'topics', 'numsections' => 1,
            'visible' => 1, 'enablecompletion' => 0, 'startdate' => time() - DAYSECS,
            'enddate' => time() + 7 * DAYSECS,
        ]);
        $manual = enrol_get_plugin('manual');
        $instance = $DB->get_record('enrol', ['courseid' => $course->id, 'enrol' => 'manual']);
        if (!$instance) {
            $instanceid = $manual->add_instance($course, ['status' => ENROL_INSTANCE_ENABLED]);
            $instance = $DB->get_record('enrol', ['id' => $instanceid], '*', MUST_EXIST);
        }
        foreach ([[$teacher, 'editingteacher'], [$student, 'student']] as [$user, $shortname]) {
            $roleid = $DB->get_field('role', 'id', ['shortname' => $shortname], MUST_EXIST);
            $manual->enrol_user($instance, $user->id, $roleid, 0, 0, ENROL_USER_ACTIVE);
        }
        \core\session\manager::set_user($teacher);
        $now = time();
        $primary = screenshot_quiz($course, 'Professional Skills Assessment', $now - 600, $now + 3600);
        $upcoming = screenshot_quiz($course, 'Data Literacy — Scheduled Assessment', $now + DAYSECS, $now + DAYSECS + 3600);
        $camera = screenshot_quiz($course, 'Camera Readiness Check', $now - 600, $now + 3600);
        $questions = screenshot_questions($course);
        foreach ([$primary, $upcoming, $camera] as $quiz) {
            foreach ($questions as $question) {
                $marks = ['multichoice' => 2, 'numerical' => 3, 'essay' => 5];
                quiz_add_quiz_question((int)$question->id, $quiz, 0, $marks[$question->qtype]);
            }
            quiz_update_sumgrades($quiz);
            \local_dokimos\policy::save((int)$quiz->id, [
                'enabled' => true, 'requirecamera' => $quiz->id === $camera->id,
                'securewindow' => false, 'blockclipboard' => true, 'consentversion' => '1',
            ]);
        }
        \core\session\manager::set_user(get_admin());
        foreach ([$primary, $upcoming, $camera] as $quiz) {
            \local_dokimos\protection::assign_owner((int)$quiz->id, (int)$teacher->id);
        }
        rebuild_course_cache($course->id, true);
        $marker = ['courseShortname' => SCREENSHOT_COURSE, 'courseId' => (int)$course->id,
            'quizId' => (int)$primary->id, 'studentId' => (int)$student->id, 'teacherId' => (int)$teacher->id];
        set_config('screenshotfixture', json_encode($marker, JSON_THROW_ON_ERROR), 'local_dokimos');
        $result = [
            'moodleUrl' => $CFG->wwwroot, 'courseId' => (int)$course->id, 'courseName' => $course->fullname,
            'student' => ['username' => SCREENSHOT_STUDENT, 'password' => $password],
            'teacher' => ['username' => SCREENSHOT_TEACHER, 'password' => $password],
            'quizId' => (int)$primary->id, 'cmId' => (int)$primary->cmid, 'quizName' => $primary->name,
            'upcomingQuizId' => (int)$upcoming->id, 'upcomingCmId' => (int)$upcoming->cmid, 'upcomingQuizName' => $upcoming->name,
            'cameraQuizId' => (int)$camera->id, 'cameraCmId' => (int)$camera->cmid, 'cameraQuizName' => $camera->name,
            'teacherPolicyUrl' => $CFG->wwwroot . '/local/dokimos/policy.php?quizid=' . $primary->id,
            'teacherReviewUrl' => $CFG->wwwroot . '/local/dokimos/review.php?quizid=' . $primary->id,
        ];
    } else {
        throw new RuntimeException('Supported modes are seed and lock.');
    }
    while (ob_get_level() > $bufferlevel) { ob_end_clean(); }
    screenshot_json($result);
} catch (Throwable $error) {
    while (ob_get_level() > $bufferlevel) { ob_end_clean(); }
    $password = (string)getenv('SCREENSHOT_PASSWORD');
    $sanitize = static function(string $text) use ($password): string {
        if ($password !== '') { $text = str_replace($password, '[redacted]', $text); }
        // Database diagnostics can include parameter arrays: keep column names and NULLs,
        // while excluding any secret/hash accidentally present in those parameters.
        $text = preg_replace('/\\$2[aby]\\$[0-9]{2}\\$[A-Za-z0-9.\\/]{53}/', '[password hash redacted]', $text);
        $text = preg_replace('/\\$argon2(?:id|i|d)\\$[^\\s,\\x27\\x22)]+/', '[password hash redacted]', $text);
        $text = preg_replace('/\\b[a-f0-9]{64}\\b/i', '[secret hash redacted]', $text);
        $text = preg_replace('/((?:password|wstoken|sesskey|tokenhash|devicehash)[\\x27\\x22]?\\s*(?:=>|=|:)\\s*)[\\x27\\x22][^\\r\\n]*?[\\x27\\x22]/i', '$1[redacted]', $text);
        return preg_replace('/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/', '', $text);
    };
    $message = preg_replace('/[\\r\\n]+/', ' ', $sanitize($error->getMessage()));
    fwrite(STDERR, 'Screenshot fixture failed (' . get_class($error) . '): ' . substr($message, 0, 500) . "\n");
    $debug = isset($error->debuginfo) ? (string)$error->debuginfo : '';
    if ($debug !== '') {
        fwrite(STDERR, "Fixture debug (bounded/redacted):\n" . substr($sanitize($debug), 0, 3000) . "\n");
    }
    exit(1);
}
