<?php
// SPDX-License-Identifier: GPL-3.0-or-later
namespace local_dokimos;

defined('MOODLE_INTERNAL') || die();

/** Bounded, privacy-preserving event payloads and stable idempotency keys. */
final class metadata {
    public const TYPES = [
        'face_absent', 'multiple_faces', 'head_deviation', 'camera_obstructed', 'camera_error',
        'permission_denied', 'app_backgrounded', 'app_resumed', 'split_screen',
        'camera_paused', 'camera_resumed', 'storage_error',
        'screen_capture', 'clipboard_blocked', 'network_lost', 'network_restored',
        'session_recovered', 'device_verified', 'warning_shown',
    ];

    /** Strict allow-list prevents camera media, tokens or arbitrary text from entering event storage. */
    public static function normalize(string $type, int $occurredat, string $details, int $started, int $now): string {
        if (!in_array($type, self::TYPES, true) || $occurredat < $started - 300 || $occurredat > $now + 300 ||
                strlen($details) > 2048) {
            throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
        }
        try {
            $data = json_decode($details, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException $error) {
            throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
        }
        if (!is_array($data) || (array_is_list($data) && $data !== [])) {
            throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
        }
        $ranges = [
            'facecount' => [0, 100], 'durationms' => [0, 86400000], 'offset' => [0, 100],
            'roll' => [-180, 180], 'confidence' => [0, 1],
            'warningcount' => [0, 10000], 'brightness' => [0, 255],
        ];
        foreach ($data as $key => $value) {
            if (isset($ranges[$key])) {
                if ((!is_int($value) && !is_float($value)) || !is_finite((float)$value) ||
                        $value < $ranges[$key][0] || $value > $ranges[$key][1]) {
                    throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
                }
            } else if ($key === 'source' && in_array($value, ['native', 'mediapipe', 'lifecycle', 'network', 'client'], true)) {
                continue;
            } else if ($key === 'reason' && in_array($value,
                    ['permission_denied', 'camera_unavailable', 'model_unavailable', 'interrupted', 'unknown',
                        'answer_photo', 'activity_pause', 'activity_resume'], true)) {
                continue;
            } else {
                throw new \invalid_parameter_exception(get_string('invalidmetadata', 'local_dokimos'));
            }
        }
        ksort($data);
        return json_encode((object)$data, JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
    }

    /** Match a retry without making JSON object order significant. */
    public static function hash(string $type, int $occurredat, string $details): string {
        return hash('sha256', $type . "\n" . $occurredat . "\n" . $details);
    }
}
