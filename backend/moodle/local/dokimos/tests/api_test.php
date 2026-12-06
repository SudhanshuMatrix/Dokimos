<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;

use local_dokimos\external\api;
use core_external\external_api;
use mod_quiz\quiz_attempt;
use mod_quiz_external;

defined('MOODLE_INTERNAL') || die();
global $CFG;
require_once($CFG->dirroot . '/webservice/tests/helpers.php');
require_once($CFG->dirroot . '/mod/quiz/locallib.php');

/**
 * Exercise real Moodle authorization, question engine, quiz rules and PostgreSQL-backed plugin state.
 * @covers \local_dokimos\external\api
 * @covers \local_dokimos\sessions
 * @covers \local_dokimos\policy
 * @covers \local_dokimos\reviews
 */
final class api_test extends \externallib_advanced_testcase {
    private \stdClass $student;
    private \stdClass $otherstudent;
    private \stdClass $teacher;
    private \stdClass $course;
    private \stdClass $quiz;
    private const DEVICE = 'installation-0123456789abcdef';

    public function setUp(): void {
        parent::setUp();
        $this->resetAfterTest();
        $this->setAdminUser();
        $generator = $this->getDataGenerator();
        $this->course = $generator->create_course();
        $this->student = $generator->create_user();
        $this->otherstudent = $generator->create_user();
        $this->teacher = $generator->create_user();
        $generator->enrol_user($this->student->id, $this->course->id, 'student');
        $generator->enrol_user($this->otherstudent->id, $this->course->id, 'student');
        $generator->enrol_user($this->teacher->id, $this->course->id, 'editingteacher');
        $this->quiz = $generator->create_module('quiz', [
            'course' => $this->course->id, 'name' => 'Dokimos assessment',
            'timelimit' => 900, 'timeclose' => time() + 3600, 'sumgrades' => 1,
            'grade' => 100, 'overduehandling' => 'autosubmit',
        ]);
        $questions = $generator->get_plugin_generator('core_question');
        $category = $questions->create_question_category();
        $question = $questions->create_question('shortanswer', 'frogtoad', ['category' => $category->id]);
        quiz_add_quiz_question($question->id, $this->quiz);
        policy::save((int)$this->quiz->id, ['enabled' => true]);
        $this->setUser($this->student);
    }

    /** Create a real quiz attempt through core's API and bind its consent grant. */
    private function start(): array {
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $preflight = [['name' => 'dokimosgrant', 'value' => $grant['grant']]];
        $result = mod_quiz_external::start_attempt($this->quiz->id, $preflight);
        $result = external_api::clean_returnvalue(mod_quiz_external::start_attempt_returns(), $result);
        $this->assertEmpty($result['warnings']);
        $attemptid = (int)$result['attempt']['id'];
        $session = api::open_session($attemptid, self::DEVICE, '1', $grant['grant']);
        return [$attemptid, $session, $grant['grant'], $preflight];
    }

    private function event(string $id = 'event-0123456789abcdef', string $type = 'face_absent'): array {
        return ['eventid' => $id, 'type' => $type, 'occurredat' => time(),
            'details' => '{"facecount":0,"durationms":10000,"source":"native"}'];
    }

    public function test_capabilities_come_from_moodle_not_a_client_role(): void {
        $student = external_api::clean_returnvalue(api::get_policy_returns(), api::get_policy($this->quiz->id));
        $this->assertTrue($student['enabled']);
        $this->assertFalse($student['canreview']);
        $this->assertFalse($student['canmanage']);
        $this->assertSame('', $student['reviewurl']);
        $this->setUser($this->teacher);
        $teacher = api::get_policy($this->quiz->id);
        $this->assertTrue($teacher['canreview']);
        $this->assertTrue($teacher['canmanage']);
    }

    public function test_guest_cannot_read_policy(): void {
        $this->setGuestUser();
        $this->expectException(\moodle_exception::class);
        api::get_policy($this->quiz->id);
    }

    public function test_student_cannot_change_policy(): void {
        $this->expectException(\required_capability_exception::class);
        policy::save($this->quiz->id, ['enabled' => false]);
    }

    public function test_notice_version_must_be_accepted(): void {
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('invalidconsent', 'local_dokimos'));
        api::prepare_session($this->quiz->id, self::DEVICE, 'unknown-version');
    }

    public function test_core_start_requires_grant(): void {
        global $DB;
        try {
            mod_quiz_external::start_attempt($this->quiz->id);
            $this->fail('Protected quiz started without consent grant.');
        } catch (\moodle_exception $error) {
            $this->assertStringContainsString('session credential', $error->getMessage());
        }
        $this->assertEquals(0, $DB->count_records('quiz_attempts', ['quiz' => $this->quiz->id]));
    }

    public function test_expired_grant_cannot_start(): void {
        global $DB;
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $DB->set_field('local_dokimos_grant', 'expires', time() - 1, ['tokenhash' => hash('sha256', $grant['grant'])]);
        $this->expectException(\moodle_exception::class);
        mod_quiz_external::start_attempt($this->quiz->id, [['name' => 'dokimosgrant', 'value' => $grant['grant']]]);
    }

    public function test_open_and_recovery_are_idempotent(): void {
        global $DB;
        [$attemptid, $session, $grant] = $this->start();
        // Issuance expiry must never invalidate a grant already bound to this live attempt.
        $DB->set_field('local_dokimos_grant', 'expires', time() - 1, ['tokenhash' => hash('sha256', $grant)]);
        $again = api::open_session($attemptid, self::DEVICE, '1', $grant);
        $recovered = api::get_session($attemptid);
        $reused = api::prepare_session($this->quiz->id, self::DEVICE, '1', $grant);
        $this->assertSame($grant, $reused['grant']);
        $this->assertSame($session['id'], $again['id']);
        $this->assertSame($session['id'], $recovered['id']);
        $this->assertEquals(1, $DB->count_records('local_dokimos_session'));
        external_api::clean_returnvalue(api::open_session_returns(), $recovered);
        $this->assertLessThanOrEqual(900, $recovered['deadline'] - $recovered['servertime']);
        $this->assertGreaterThan(890, $recovered['deadline'] - $recovered['servertime']);
    }

    public function test_expired_unbound_grant_cannot_be_renewed_without_an_accepted_start(): void {
        global $DB;
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $DB->set_field('local_dokimos_grant', 'expires', time() - 1, ['tokenhash' => hash('sha256', $grant['grant'])]);
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('invalidgrant', 'local_dokimos'));
        api::prepare_session($this->quiz->id, self::DEVICE, '1', $grant['grant']);
    }

    public function test_start_recovers_after_grant_expiry_when_binding_was_interrupted(): void {
        global $DB;
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $preflight = [['name' => 'dokimosgrant', 'value' => $grant['grant']]];
        $result = mod_quiz_external::start_attempt($this->quiz->id, $preflight);
        $result = external_api::clean_returnvalue(mod_quiz_external::start_attempt_returns(), $result);
        $attemptid = (int)$result['attempt']['id'];
        // Simulate a lost connection between core start and open_session, then a restart.
        $now = time();
        $record = $DB->get_record('local_dokimos_grant', ['tokenhash' => hash('sha256', $grant['grant'])], '*', MUST_EXIST);
        $record->timecreated = $now - 1500;
        $record->expires = $now - 1200;
        $DB->update_record('local_dokimos_grant', $record);
        $DB->set_field('quiz_attempts', 'timestart', $now - 1400, ['id' => $attemptid]);
        $DB->set_field('quiz', 'timelimit', 3600, ['id' => $this->quiz->id]);
        retention::purge($now);
        $this->assertTrue($DB->record_exists('local_dokimos_grant', ['id' => $record->id]));
        $reused = api::prepare_session($this->quiz->id, self::DEVICE, '1', $grant['grant']);
        $this->assertSame($grant['grant'], $reused['grant']);
        $session = api::open_session($attemptid, self::DEVICE, '1', $reused['grant']);
        $this->assertSame($attemptid, $session['attemptid']);
        $this->assertSame('inprogress', $session['state']);
        $this->assertEquals(1, $DB->count_records('local_dokimos_session'));
        $data = mod_quiz_external::get_attempt_data($attemptid, 0, $preflight);
        $this->assertCount(1, $data['questions']);
    }

    public function test_unbound_grant_cannot_bind_to_a_start_after_its_expiry(): void {
        global $DB;
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $preflight = [['name' => 'dokimosgrant', 'value' => $grant['grant']]];
        $result = mod_quiz_external::start_attempt($this->quiz->id, $preflight);
        $result = external_api::clean_returnvalue(mod_quiz_external::start_attempt_returns(), $result);
        $DB->set_field('local_dokimos_grant', 'expires', (int)$result['attempt']['timestart'] - 1,
            ['tokenhash' => hash('sha256', $grant['grant'])]);
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('invalidgrant', 'local_dokimos'));
        api::open_session((int)$result['attempt']['id'], self::DEVICE, '1', $grant['grant']);
    }

    public function test_completed_attempt_grant_requires_a_new_consent_preparation(): void {
        [$attemptid, $session, $grant, $preflight] = $this->start();
        mod_quiz_external::process_attempt($attemptid, [], true, false, $preflight);
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('invalidgrant', 'local_dokimos'));
        api::prepare_session($this->quiz->id, self::DEVICE, '1', $grant);
    }

    public function test_student_cannot_read_another_attempt(): void {
        [$attemptid] = $this->start();
        $this->setUser($this->otherstudent);
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('notyourattempt', 'quiz'));
        api::get_session($attemptid);
    }

    public function test_wrong_device_cannot_resume(): void {
        [$attemptid, $session, $grant] = $this->start();
        $this->expectException(\moodle_exception::class);
        api::open_session($attemptid, 'another-installation-012345', '1', $grant);
    }

    public function test_core_continuation_without_bound_session_fails_closed(): void {
        $grant = api::prepare_session($this->quiz->id, self::DEVICE, '1');
        $preflight = [['name' => 'dokimosgrant', 'value' => $grant['grant']]];
        $result = mod_quiz_external::start_attempt($this->quiz->id, $preflight);
        $result = external_api::clean_returnvalue(mod_quiz_external::start_attempt_returns(), $result);
        $this->expectException(\moodle_exception::class);
        mod_quiz_external::get_attempt_data($result['attempt']['id'], 0, $preflight);
    }

    public function test_core_submission_cannot_bypass_grant(): void {
        [$attemptid] = $this->start();
        $this->expectException(\moodle_exception::class);
        mod_quiz_external::process_attempt($attemptid, [], true, false, []);
    }

    public function test_core_answer_saving_and_grading_are_preserved(): void {
        global $DB;
        [$attemptid, $session, $grant, $preflight] = $this->start();
        api::append_events($session['id'], [$this->event()]);
        $attempt = quiz_attempt::create($attemptid);
        $question = $attempt->get_question_attempt(1);
        $prefix = $question->get_field_prefix();
        $answers = [
            ['name' => 'slots', 'value' => '1'],
            ['name' => $prefix . ':sequencecheck', 'value' => (string)$question->get_sequence_check_count()],
            ['name' => $prefix . 'answer', 'value' => 'frog'],
        ];
        $saved = mod_quiz_external::save_attempt($attemptid, $answers, $preflight);
        $this->assertTrue($saved['status']);
        $summary = mod_quiz_external::get_attempt_summary($attemptid, $preflight);
        $this->assertSame('complete', $summary['questions'][0]['state']);
        $finished = mod_quiz_external::process_attempt($attemptid, $answers, true, false, $preflight);
        $this->assertSame('finished', $finished['state']);
        $this->assertEquals(100.0, (float)$DB->get_field('quiz_grades', 'grade',
            ['quiz' => $this->quiz->id, 'userid' => $this->student->id]));
        $this->assertSame('finished', api::finish_session($session['id'])['state']);
        $this->assertSame('finished', api::finish_session($session['id'])['state']);
    }

    public function test_finish_does_not_discard_unsubmitted_answers(): void {
        [$attemptid, $session] = $this->start();
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('notfinished', 'local_dokimos'));
        api::finish_session($session['id']);
    }

    public function test_server_deadline_applies_user_accommodation_override(): void {
        global $DB;
        $DB->insert_record('quiz_overrides', (object)[
            'quiz' => $this->quiz->id, 'userid' => $this->student->id, 'timelimit' => 1800,
        ]);
        [$attemptid, $session] = $this->start();
        $this->assertGreaterThan(1790, $session['deadline'] - $session['servertime']);
        $this->assertLessThanOrEqual(1800, $session['deadline'] - $session['servertime']);
    }

    public function test_expiry_uses_moodle_autosubmit(): void {
        global $DB;
        [$attemptid] = $this->start();
        $DB->set_field('quiz_attempts', 'timestart', time() - 1000, ['id' => $attemptid]);
        $snapshot = api::get_session($attemptid);
        $this->assertSame('finished', $snapshot['state']);
        $this->assertSame('finished', $DB->get_field('quiz_attempts', 'state', ['id' => $attemptid]));
    }

    public function test_event_retry_deduplicates_without_losing_acknowledgement(): void {
        global $DB;
        [$attemptid, $session] = $this->start();
        $event = $this->event();
        $first = api::append_events($session['id'], [$event]);
        $second = api::append_events($session['id'], [$event]);
        $this->assertSame($first['accepted'], $second['accepted']);
        $this->assertSame([$event['eventid']], $second['accepted']);
        $this->assertEquals(1, $DB->count_records('local_dokimos_event'));
    }

    public function test_reused_event_id_with_changed_content_is_rejected(): void {
        [$attemptid, $session] = $this->start();
        $event = $this->event();
        api::append_events($session['id'], [$event]);
        $event['type'] = 'multiple_faces';
        $this->expectException(\moodle_exception::class);
        api::append_events($session['id'], [$event]);
    }

    public function test_camera_media_cannot_be_stored_as_metadata(): void {
        [$attemptid, $session] = $this->start();
        $event = $this->event();
        $event['details'] = '{"image":"data:image/png;base64,c2Vuc2l0aXZl"}';
        $this->expectException(\invalid_parameter_exception::class);
        api::append_events($session['id'], [$event]);
    }

    public function test_other_students_cannot_append_events(): void {
        [$attemptid, $session] = $this->start();
        $this->setUser($this->otherstudent);
        $this->expectException(\moodle_exception::class);
        api::append_events($session['id'], [$this->event()]);
    }

    public function test_student_cannot_read_or_decide_reviews(): void {
        $this->expectException(\required_capability_exception::class);
        api::get_review($this->quiz->id);
    }

    public function test_human_decision_is_append_only_and_never_changes_grades(): void {
        global $DB;
        [$attemptid, $session] = $this->start();
        api::append_events($session['id'], [$this->event('multiple-0123456789abcdef', 'multiple_faces')]);
        $this->setUser($this->teacher);
        $list = api::get_review($this->quiz->id);
        $this->assertSame(1, $list['total']);
        $this->assertSame('unreviewed', $list['events'][0]['disposition']);
        $eventid = $list['events'][0]['id'];
        api::review_event($eventid, 'needsfollowup', 'Discuss the event with the participant.');
        api::review_event($eventid, 'accommodation', 'Accommodated participation confirmed.');
        $this->assertEquals(2, $DB->count_records('local_dokimos_review', ['eventid' => $eventid]));
        $this->assertSame('inprogress', $DB->get_field('quiz_attempts', 'state', ['id' => $attemptid]));
        $this->assertFalse($DB->record_exists('quiz_grades', ['quiz' => $this->quiz->id]));
        $this->assertSame('accommodation', api::get_review($this->quiz->id)['events'][0]['disposition']);
    }

    public function test_separate_group_reviews_do_not_leak_other_participants(): void {
        global $DB;
        [$attemptid, $session] = $this->start();
        api::append_events($session['id'], [$this->event()]);
        $this->setAdminUser();
        $teacherrole = $DB->get_field('role', 'id', ['shortname' => 'editingteacher']);
        assign_capability('moodle/site:accessallgroups', CAP_PROHIBIT, $teacherrole,
            \context_course::instance($this->course->id)->id);
        $DB->set_field('course_modules', 'groupmode', SEPARATEGROUPS, ['id' => $this->quiz->cmid]);
        rebuild_course_cache($this->course->id, true);
        $group = $this->getDataGenerator()->create_group(['courseid' => $this->course->id]);
        groups_add_member($group, $this->teacher);
        $this->setUser($this->teacher);
        $this->assertEquals(0, api::get_review($this->quiz->id)['total']);
        $eventid = $DB->get_field('local_dokimos_event', 'id', ['sessionid' => $session['id']]);
        $this->expectException(\moodle_exception::class);
        $this->expectExceptionMessage(get_string('groupaccessdenied', 'local_dokimos'));
        api::review_event($eventid, 'cleared');
    }

    public function test_camera_exemption_keeps_optional_mobile_session_and_allows_alternative(): void {
        global $DB;
        $DB->insert_record('local_dokimos_exemption', (object)[
            'quizid' => $this->quiz->id, 'userid' => $this->student->id,
            'contextid' => \context_module::instance($this->quiz->cmid)->id,
            'expires' => time() + 3600, 'createdby' => $this->teacher->id, 'timecreated' => time(),
        ]);
        $policy = api::get_policy($this->quiz->id);
        $this->assertTrue($policy['exempt']);
        $this->assertFalse($policy['requirecamera']);
        [$attemptid, $session] = $this->start();
        $this->assertFalse($session['policy']['requirecamera']);
        $this->assertNotEmpty(mod_quiz_external::get_attempt_data($attemptid, 0)['questions']);
    }

    public function test_policy_snapshot_does_not_silently_change_consent(): void {
        [$attemptid, $session, $grant, $preflight] = $this->start();
        $this->setUser($this->teacher);
        policy::save($this->quiz->id, ['enabled' => true, 'consentversion' => '2', 'retentiondays' => 7]);
        $this->setUser($this->student);
        $snapshot = api::get_session($attemptid);
        $this->assertSame('1', $snapshot['policy']['consentversion']);
        $this->assertSame(30, $snapshot['policy']['retentiondays']);
        $this->assertNotEmpty(mod_quiz_external::get_attempt_data($attemptid, 0, $preflight)['questions']);
    }

    public function test_photograph_upload_uses_moodle_draft_files_and_essay_attachments(): void {
        global $CFG;
        require_once($CFG->dirroot . '/files/externallib.php');
        $this->setAdminUser();
        $questions = $this->getDataGenerator()->get_plugin_generator('core_question');
        $category = $questions->create_question_category();
        $essay = $questions->create_question('essay', null, [
            'category' => $category->id, 'attachments' => 1, 'attachmentsrequired' => 1,
        ]);
        quiz_add_quiz_question($essay->id, $this->quiz);
        $this->setUser($this->student);
        [$attemptid, $session, $grant, $preflight] = $this->start();
        $png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6lr8AAAAASUVORK5CYII=';
        $upload = \core_files_external::upload(\context_user::instance($this->student->id)->id,
            'user', 'draft', 0, '/', 'handwritten-answer.png', $png, null, null);
        $attempt = quiz_attempt::create($attemptid);
        $question = $attempt->get_question_attempt(2);
        $prefix = $question->get_field_prefix();
        $answer = [
            ['name' => 'slots', 'value' => '2'],
            ['name' => $prefix . ':sequencecheck', 'value' => (string)$question->get_sequence_check_count()],
            ['name' => $prefix . 'answer', 'value' => 'See attached handwritten answer.'],
            ['name' => $prefix . 'answerformat', 'value' => (string)FORMAT_HTML],
            ['name' => $prefix . 'attachments', 'value' => (string)$upload['itemid']],
        ];
        mod_quiz_external::process_attempt($attemptid, $answer, false, false, $preflight);
        $summary = mod_quiz_external::get_attempt_summary($attemptid, $preflight);
        $summary = external_api::clean_returnvalue(mod_quiz_external::get_attempt_summary_returns(), $summary);
        $files = $summary['questions'][1]['responsefileareas'][0]['files'];
        $this->assertCount(1, $files);
        $this->assertSame('handwritten-answer.png', $files[0]['filename']);
        $this->assertSame('attachments', $summary['questions'][1]['responsefileareas'][0]['area']);
    }

    public function test_retention_deletes_metadata_without_deleting_examination_answers(): void {
        global $DB;
        [$attemptid, $session, $grant, $preflight] = $this->start();
        api::append_events($session['id'], [$this->event()]);
        $this->setUser($this->teacher);
        $eventid = api::get_review($this->quiz->id)['events'][0]['id'];
        api::review_event($eventid, 'cleared');
        $this->setUser($this->student);
        mod_quiz_external::process_attempt($attemptid, [], true, false, $preflight);
        $DB->set_field('local_dokimos_session', 'retainuntil', time() - 1, ['id' => $session['id']]);
        $this->assertEquals(1, retention::purge(time()));
        foreach (['local_dokimos_session', 'local_dokimos_grant', 'local_dokimos_event', 'local_dokimos_review'] as $table) {
            $this->assertEquals(0, $DB->count_records($table));
        }
        $this->assertTrue($DB->record_exists('quiz_attempts', ['id' => $attemptid]));
        $this->assertTrue($DB->record_exists('quiz_grades', ['quiz' => $this->quiz->id, 'userid' => $this->student->id]));
    }

    public function test_privacy_context_export_scope_and_participant_erasure(): void {
        global $DB;
        [$attemptid, $session] = $this->start();
        api::append_events($session['id'], [$this->event()]);
        $this->setUser($this->teacher);
        $eventid = api::get_review($this->quiz->id)['events'][0]['id'];
        api::review_event($eventid, 'cleared');
        $context = \context_module::instance($this->quiz->cmid);
        $contexts = \local_dokimos\privacy\provider::get_contexts_for_userid($this->student->id);
        $this->assertEquals([$context->id], $contexts->get_contextids());
        $reviewercontexts = \local_dokimos\privacy\provider::get_contexts_for_userid($this->teacher->id);
        $this->assertEquals([$context->id], $reviewercontexts->get_contextids());
        $users = new \core_privacy\local\request\userlist($context, 'local_dokimos');
        \local_dokimos\privacy\provider::get_users_in_context($users);
        $this->assertEqualsCanonicalizing([$this->student->id, $this->teacher->id], $users->get_userids());
        $approved = new \core_privacy\local\request\approved_contextlist($this->student, 'local_dokimos', [$context->id]);
        \local_dokimos\privacy\provider::delete_data_for_user($approved);
        $this->assertEquals(0, $DB->count_records('local_dokimos_session'));
        $this->assertEquals(0, $DB->count_records('local_dokimos_review'));
        $this->assertTrue($DB->record_exists('quiz_attempts', ['id' => $attemptid]));
    }

    public function test_review_threshold_only_marks_sessions_for_human_attention(): void {
        global $DB;
        [$attemptid, $session] = $this->start();
        for ($i = 0; $i < 3; $i++) {
            api::append_events($session['id'], [$this->event('threshold-event-012345-' . $i)]);
        }
        $this->setUser($this->teacher);
        $live = reviews::live_sessions($this->quiz->id);
        $this->assertCount(1, $live);
        $this->assertTrue($live[0]['attention']);
        $this->assertSame(3, $live[0]['flagcount']);
        $this->assertSame('inprogress', $DB->get_field('quiz_attempts', 'state', ['id' => $attemptid]));
    }
}
