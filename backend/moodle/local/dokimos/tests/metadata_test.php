<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;
defined('MOODLE_INTERNAL') || die();

/** @covers \local_dokimos\metadata */
final class metadata_test extends \basic_testcase {
    public static function native_events(): array {
        return [
            ['face_absent', '{"facecount":0,"durationms":10000,"source":"native"}'],
            ['multiple_faces', '{"facecount":2,"durationms":3000,"source":"mediapipe"}'],
            ['head_deviation', '{"roll":35,"offset":45,"source":"native"}'],
            ['camera_obstructed', '{"brightness":4,"source":"native"}'],
            ['app_backgrounded', '{"reason":"activity_pause","source":"lifecycle"}'],
            ['app_resumed', '{"reason":"activity_resume","source":"lifecycle"}'],
            ['camera_paused', '{"reason":"answer_photo","source":"native"}'],
            ['permission_denied', '{"reason":"permission_denied","source":"native"}'],
        ];
    }

    /** @dataProvider native_events */
    public function test_native_metadata_is_validated_without_media(string $type, string $details): void {
        $normalized = metadata::normalize($type, 1000, $details, 999, 1001);
        $this->assertEquals(json_decode($details, true), json_decode($normalized, true));
    }

    public function test_json_order_is_not_an_idempotency_difference(): void {
        $one = metadata::normalize('face_absent', 1000, '{"facecount":0,"durationms":10000}', 999, 1001);
        $two = metadata::normalize('face_absent', 1000, '{"durationms":10000,"facecount":0}', 999, 1001);
        $this->assertSame(metadata::hash('face_absent', 1000, $one), metadata::hash('face_absent', 1000, $two));
    }

    public static function rejected_metadata(): array {
        return [
            ['face_absent', '{"image":"private-data"}', 1000],
            ['face_absent', '{"token":"secret"}', 1000],
            ['camera_error', '{"message":"Contains user information"}', 1000],
            ['multiple_faces', '{"facecount":-1}', 1000],
            ['multiple_faces', '{"facecount":"two"}', 1000],
            ['head_deviation', '{"roll":190}', 1000],
            ['face_absent', '[1,2,3]', 1000],
            ['face_absent', 'invalid-json', 1000],
            ['unsupported_detector', '{}', 1000],
            ['face_absent', '{}', 2000],
            ['face_absent', '{}', 1],
        ];
    }

    /** @dataProvider rejected_metadata */
    public function test_rejects_sensitive_invalid_or_impossible_values(string $type, string $details, int $time): void {
        $this->expectException(\invalid_parameter_exception::class);
        metadata::normalize($type, $time, $details, 999, 1001);
    }
}
