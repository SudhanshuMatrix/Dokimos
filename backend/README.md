# Dokimos Moodle extensions

This directory contains a **real Moodle integration**, not a replacement examination engine. The Android app uses Moodle's existing login, enrolment, quiz, question, file-upload, grading and review web services. Dokimos adds authenticated consent, attempt-bound session credentials, privacy-limited events, interruption locks with creator-authorized recovery, examiner review and individual accommodations.

The Moodle server plugins are **GPL-3.0-or-later**. See [LICENSE](LICENSE). This does not replace the Moodle application's upstream Apache-2.0 license in the repository root.

## Components

| Path | Install location in Moodle | Purpose |
| --- | --- | --- |
| `moodle/local/dokimos` | `local/dokimos` | Policies, sessions, event ingestion, review, exports and privacy |
| `moodle/mod/quiz/accessrule/dokimos` | `mod/quiz/accessrule/dokimos` | Enforces the consent grant through Moodle's normal quiz preflight checks |
| `docker` | Deployment infrastructure | PHP/Apache, PostgreSQL, reverse proxy, cron, health check and backups |

**Compatibility tested:** Moodle 4.5 LTS at `9bf85a81cca25af2547355ad8950c40118567833`, PHP 8.2.32 and PostgreSQL 17.12. CI additionally exercises PHP 8.3. Moodle 5.x and later are not certified by this implementation. The Dockerfile uses PHP 8.3 and the same pinned Moodle commit; its image build must pass deployment CI before release.

## Existing Moodle installation

1. Back up the database and `moodledata`.
2. Copy both plugin directories to their install locations above. Keep code owned by the deployment user and not writable by the web process.
3. Run Moodle's normal CLI upgrade as the web-service account:

   ```sh
   php admin/cli/upgrade.php --non-interactive
   php admin/cli/purge_caches.php
   ```

4. Enable web services, the REST protocol and **Mobile services** under Moodle site administration. Dokimos functions are added to `moodle_mobile_app`; the app continues to request that service from `/login/token.php`.
5. Run Moodle cron every minute. Moodle's quiz cron closes overdue attempts, Dokimos checks missing foreground heartbeats each minute, and its retention task deletes expired metadata.
6. Visit `/local/dokimos/index.php` as an administrator or enrolled examiner. Create courses/groups and quizzes using the linked Moodle editors, then enable a Dokimos policy for the examinations that require it.

Policies are opt-in. An examination without a policy works using ordinary Moodle APIs. A protected quiz cannot be started, continued or submitted through the core quiz APIs without the required grant. An examiner preview and an expressly granted participant accommodation are intentional exceptions.

## Roles and management

No client role selector is trusted. Existing Moodle capabilities determine access on every request.

| Dokimos role | Default Moodle mapping | Permissions |
| --- | --- | --- |
| Administrator | Site administrator / appropriate manager role | Moodle users, courses, groups, role assignments, policies and audit logs |
| Examiner | Editing teacher; non-editing teacher for review only | Moodle quiz authoring, question banks, scheduling, subjective grading, review and exports |
| Student | Enrolled student | Own examination attempts, own consented session and own event ingestion |

`local/dokimos:manage`, `local/dokimos:review` and `local/dokimos:attempt` supplement existing Moodle quiz capabilities. Reviewers also need `mod/quiz:viewreports`. Separate-group restrictions apply before pagination and before reporting totals.

The examiner dashboard exposes real Moodle creation, edit, question-bank, group, manual-grading and result links. It provides paginated participant session states, last synchronization times, advisory events, append-only human assessments and CSV/PDF exports. Reaching `warningsbeforeflag` highlights a session for human attention. This attention setting never changes a grade or finishes an attempt. Independently, a fixed threshold of three confirmed foreground camera anomalies locks continuation until the quiz creator authorizes recovery; it is not a misconduct verdict.

Result exports contain the **current Moodle quiz grade**. They do not publish grades; Moodle quiz review options and gradebook visibility control when students can see results. Reports are limited to 10,000 rows per export and explicitly reject larger exports. Moodle's own gradebook export supports larger result sets.

## Session security and actual guarantees

See [API.md](API.md) for the exact request sequence.

- The app obtains a random, hashed-at-rest preflight grant only after authenticating and accepting the current notice version. It can authorize a new core attempt for five minutes. An attempt started by Moodle inside that window can still bind after a connection interruption, subject to its original server deadline; already-bound live attempts keep their credential.
- Moodle starts the attempt and its timer. Dokimos then binds the grant to that owned attempt and random app installation identifier.
- Every protected core quiz preflight request must carry the same grant. A cached PHP login session alone does not bypass this check.
- Session deadlines are recomputed from Moodle's effective settings, including user/group overrides and quiz access rules. Server time governs acceptance of answers; event timestamps cannot extend an examination.
- A protected attempt locks after 300 seconds backgrounded or without a foreground heartbeat, or after three distinct duration-confirmed foreground face anomalies. Core question reads/saves/submission enforce the lock. Saved answers remain in Moodle, its timer continues, and no unlock extends a deadline. Only the exact recorded creator teacher can issue a 10-minute one-use attempt/student-bound code; the student or that creator can redeem it. Codes are hashed at rest, rate limited, revoked on reissue and consumed atomically. Legacy creator attribution requires explicit administrator assignment to an active enrolled teacher.
- Event UUIDs are idempotent. Retrying the same event yields the same acknowledgment. Reusing an ID with different content is rejected. Batches are transactional and limited to 50 events; per-session ingestion is limited to 300 new events/minute.
- Native events and device claims remain untrusted client assertions. A grant authenticates consent/session possession; it is **not remote attestation that the camera or detector is running**. A modified client can fabricate metadata. No unmanaged-device anti-cheating guarantee is made.

## Privacy and accommodations

Only bounded numerical or enumerated metadata is accepted: face counts, durations, roll, nose offset, brightness and lifecycle reasons. Camera frames, video, face templates, registration photographs, arbitrary error messages and tokens are rejected by event ingestion. Handwritten examination answers remain ordinary Moodle answer files with Moodle's independent authorization and retention.

The app displays the notice and uses explicit consent. A policy snapshot records what the participant accepted. Existing sessions retain that snapshot when an examiner changes a policy. Per-quiz retention is configurable from 1 to 365 days; expired completed sessions, event reviews, hashed grants and unlock authorizations are deleted by cron. Creator attribution is retained with the quiz and is included in Moodle Privacy API export/erasure. Unused grants expire promptly. An active attempt is not destroyed by metadata cleanup: Moodle's overdue rules govern it.

Moodle's Privacy API can discover, export and erase Dokimos participant and reviewer data in approved contexts. Moodle's institutional audit-log retention and the retention of grades/answer files must be configured separately. Backups also need an institutional expiry policy; deleting live records cannot erase already-created backups.

An examiner can grant an enrolled participant an accommodation without storing a medical reason. This disables mandatory camera monitoring for new sessions and permits an alternative browser examination. Adding an accommodation during an already protected attempt does not remove its accepted protection or an existing lock. If the participant chooses Dokimos, an optional consented session still supports non-camera security and synchronization. Extra time is configured through Moodle quiz user/group overrides.

## What remains outside these extensions

- All question content, question randomization, option randomization, access passwords, total timers, marking, file answers and results are handled by Moodle's supported question types and quiz settings.
- Independent section timers, a custom native examiner authoring interface, Judge0 execution, gaze estimation, object detection and biometric identity matching are not implemented here.
- Backups, TLS termination, trusted-proxy IP handling, rate-limit sizing, database encryption at rest, monitoring, institution-specific consent wording and operational security review remain deployment responsibilities.
- Stock Moodle clients do not implement the Dokimos preflight UI and cannot attempt protected quizzes unless the participant has an accommodation.

## Deployment and tests

Use the root `docker-compose.yml` with `.env.example`. Full installation, backup and restore commands are in [DEPLOYMENT.md](DEPLOYMENT.md). API fields are documented in [API.md](API.md); real backend test commands and validation evidence are in [TESTING.md](TESTING.md).
