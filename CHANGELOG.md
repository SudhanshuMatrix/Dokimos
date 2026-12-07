# Changelog

## Attempt locks and teacher unlock codes — 2026-12-07

- Added server-enforced attempt locks after 300 seconds away or without foreground heartbeats, and after three distinct sustained face alerts, with student warnings and preserved answers/deadlines.
- Added creator ownership, expiring single-use attempt-bound unlock codes, rate limits, replay protection, privacy retention and existing-installation schema upgrades.
- Added local browser MediaPipe inference and encrypted IndexedDB recovery, with explicit native-only screenshot-protection requirements.
- Added lock, token, migration, browser-state and answer-preservation regression checks plus `make upgrade` for existing Docker installations.

## Docker browser setup — 2026-12-07

- Added `make run` for the browser development app, Moodle, PostgreSQL and cron, with private generated local credentials and persistent volumes.
- Repaired the browser Docker build, browser storage-provider configuration, archive build metadata and static asset health checks.
- Made repeated setup preserve existing credentials and site settings, and added setup, HTTP and hosted browser checks.
- Documented local startup, standalone image usage, ports, recovery and public HTTPS proxy settings.

## Logo update — 2026-12-06

- Adopted the supplied black-and-white hexagon checkmark for Android legacy and adaptive launchers, splash, notification icons, login, dashboard, header and favicon.
- Added density-specific Android resources and retained the original supplied artwork with reproducible asset generation.
- Restored upstream Moodle history and the 33 Dokimos patches from the delivered source archive.
- Pointed repository metadata at `SudhanshuMatrix/Dokimos`; historical interface captures retain their original verification context.

## Dokimos engineering preview — 2026-12-06

Based on Moodle App revision `0234786399bda690503230eed7b3df7dc7ce56b0` (5.3.0 development).

### Added

- Dokimos examination dashboard, instruction and device/consent verification screens.
- Native MediaPipe face detection, advisory events, preview, Android security flags and encrypted storage.
- Server session/grant integration, server-anchored timer display, encrypted recovery journal and examination response cache.
- Moodle policy, accommodation, review, retention and reporting plugins with a quiz access rule.
- PostgreSQL deployment configuration and Android build/signing/release automation.
- Reliability, privacy boundary, native bridge/state, build-tool and Moodle integration tests.

### Changed

- Product name, app icon/splash, navy/indigo theme and Android ID `org.dokimos.exam`.
- Primary navigation focuses on examinations while retaining Moodle API compatibility.
- Removed shared demo accounts and mandatory Firebase push configuration.
- Decoupled upstream token storage from the push plugin using Android Keystore.
- Matched Android SDK settings to the installed Cordova 15 platform (API 36).
- Replaced upstream Moodle-specific CI gates with the Dokimos Android pipeline; kept inherited LMS acceptance tests manual-only.
- Added bounded image capture dimensions and a proctor-camera pause/resume handoff for answer photographs.
- Preserved upstream copyrights, Apache license and component-specific licenses.

### Not yet implemented or accepted for production

See `docs/IMPLEMENTATION_STATUS.md` for the complete feature matrix and test evidence. In particular, section timers, integrated coding/Judge0, gaze/identity/object detection and comprehensive real-device testing are not complete.
