# Dokimos REST API

All calls use Moodle's existing endpoint:

```text
POST /webservice/rest/server.php
Content-Type: application/x-www-form-urlencoded

wstoken=<Moodle mobile service token>
wsfunction=<function name>
moodlewsrestformat=json
```

Authenticate through `/login/token.php` using `service=moodle_mobile_app`. Send passwords/tokens only over HTTPS. Do not put them in logs, source code, screenshots, analytics or unencrypted local storage. Moodle's own API documentation under site administration lists the authoritative schemas installed on that site.

## Starting and recovering a protected examination

1. `local_dokimos_get_policy(quizid)`. Respect the server's `enabled`, `exempt` and `requirecamera` values; verify device capabilities, show the notice and obtain explicit acceptance.
2. `local_dokimos_prepare_session(quizid, deviceid, consentversion, grant='')`. Persist the returned grant in encrypted native storage **before** starting the examination. Passing an existing valid grant makes recovery idempotent. The installation identifier is random, not an Android hardware/advertising identifier.
3. `mod_quiz_start_attempt(quizid, preflightdata=[{name:'dokimosgrant', value:grant}, ...])`. Include any other Moodle preflight values such as an examination password. The returned attempt is the real Moodle attempt; its timer has now started.
4. `local_dokimos_open_session(attemptid, deviceid, consentversion, grant)`. Bind the grant before requesting questions. Retrying with the same tuple returns the same session. A different device/grant is rejected.
5. Continue using ordinary `mod_quiz_get_attempt_data`, `mod_quiz_save_attempt`, `mod_quiz_get_attempt_summary` and `mod_quiz_process_attempt` with `dokimosgrant` in **every** preflight data array. The access rule deliberately never caches consent in a PHP session.
6. Call `local_dokimos_get_session(attemptid, foreground=true)` at least every 30 seconds while visible. Send `foreground=false` while hidden and `local_dokimos_set_presence(attemptid, foreground)` immediately on visibility/native lifecycle transitions. These calls refresh effective server time/deadline/state; only a foreground call refreshes the heartbeat. Native timestamps should be anchored to this server time plus monotonic elapsed time. They remain client assertions, not the authority for answer acceptance.
7. Submit using Moodle's normal `mod_quiz_process_attempt(..., finishattempt=true)`. Then call `local_dokimos_finish_session(sessionid)`. Finish is idempotent after Moodle has finished/abandoned the attempt; it cannot submit or discard answers itself.

If the app terminates between steps 3 and 4, recover the real attempt and stored grant and perform step 4 **before** asking Moodle for attempt data. The five-minute grant expiry prevents new starts; it does not prevent later binding when the owned core attempt's **server-recorded start** fell inside the grant's original validity window and the examination deadline has not passed. Cleanup preserves a grant needed by such a live attempt. An already-bound live attempt retains its credential after issuance expiry.

An unused expired grant, or a grant bound to a terminal/missing attempt, produces `invalidgrant` when passed to `prepare_session`. The client may request a new grant with an empty `grant` only after a fresh core attempt listing confirms there is no resumable attempt. Network failures are not evidence that a grant is invalid. If local keys/credentials are lost, do not create a new device identifier and silently bypass the old binding. An examiner must arrange another attempt or a permitted accommodation.

## Functions

| Function | Parameters | Response |
| --- | --- | --- |
| `local_dokimos_get_policy` | `quizid:int` | Policy below; capabilities derived from Moodle |
| `local_dokimos_prepare_session` | `quizid:int`, `deviceid:string`, `consentversion:string`, optional `grant:string` | `{grant, expires, servertime}` |
| `local_dokimos_open_session` | `attemptid:int`, `deviceid:string`, `consentversion:string`, `grant:string` | Session below |
| `local_dokimos_get_session` | `attemptid:int`, optional `foreground:bool=true` | Session, with current Moodle state, lock and effective deadline |
| `local_dokimos_set_presence` | `attemptid:int`, `foreground:bool` | Same session snapshot; enforce elapsed absence before restoring presence |
| `local_dokimos_issue_unlock` | `sessionid:int` | `{token,expires}`; exact recorded creator teacher only |
| `local_dokimos_redeem_unlock` | `sessionid:int`, `token:string` | Session; intended student or exact recorded creator only |
| `local_dokimos_append_events` | `sessionid:int`, `events:array` | `{accepted:string[], servertime}` |
| `local_dokimos_finish_session` | `sessionid:int` | Terminal Moodle session state |
| `local_dokimos_get_review` | `quizid:int`, optional `page:int=0`, `pagesize:int=50` (1–100) | `{total,page,events,summary:{sessions,active,events,unreviewed}}` |
| `local_dokimos_review_event` | server `eventid:int`, `disposition:string`, optional `note:string` (≤2,000 chars) | `{id, disposition, timecreated}` |

All timestamps are Unix **seconds**. The native bridge emits milliseconds and the client must convert once before storing its upload queue. A zero deadline means that Moodle configured no time limit/closing time.

### Policy response

```json
{
  "quizid": 1,
  "enabled": true,
  "requirecamera": true,
  "securewindow": true,
  "blockclipboard": true,
  "faceabsenceseconds": 10,
  "multiplefaceseconds": 3,
  "headposeseconds": 10,
  "maxroll": 30,
  "maxoffset": 40,
  "warningsbeforeflag": 3,
  "retentiondays": 30,
  "consentversion": "1",
  "exempt": false,
  "notice": "The installed privacy notice text",
  "canreview": false,
  "canmanage": false,
  "reviewurl": "",
  "manageurl": ""
}
```

`maxroll` is in degrees. `maxoffset` is a percentage corresponding to the native detector's normalized nose-offset proxy. Neither is a claim of calibrated yaw/pitch or gaze. `warningsbeforeflag` controls an examiner attention label, never an automatic penalty. Students receive no management URLs; examiners get their authorized server URLs.

### Session response

```json
{
  "id": 12,
  "attemptid": 25,
  "servertime": 1796500000,
  "deadline": 1796501800,
  "state": "inprogress",
  "locked": false,
  "lockreason": "",
  "warningcount": 0,
  "backgroundsince": 0,
  "policy": { "...": "the accepted policy snapshot, using the full policy schema above" }
}
```

The possible states are Moodle's `inprogress`, `overdue`, `finished` and `abandoned`. The example is illustrative schema data, not a production credential or an example of a completed examination.

### Locks and creator authorization

A protected attempt locks when its background interval or missing foreground heartbeat reaches **300 seconds**, or after **three distinct duration-confirmed foreground camera anomalies**. `lockreason` is `background_timeout`, `heartbeat_timeout` or `face_anomalies`; `warningcount` is the count since the last unlock. Face absence and obstruction use `faceabsenceseconds`, multiple faces uses `multiplefaceseconds`, and head deviation uses `headposeseconds`. Events must carry `details.durationms` at or above that threshold. Duplicate event IDs never add warnings. Events received while backgrounded, and delayed camera events from before a foreground return or unlock, do not add warnings. Returning presence or reopening a session cannot erase an elapsed absence. The scheduled task checks missing clients each minute, while every session/core access check also enforces the exact elapsed threshold.

`append_events` never refreshes the foreground heartbeat. Lifecycle events can record a background interval but cannot override equal/newer explicit presence. All mutation paths share one attempt lock. Existing accepted protected session policies continue to apply if the current policy is later disabled or an accommodation is added.

Open/get/presence return a locked snapshot so clients can show the lock screen; protected core quiz reads, answer saves and submission are blocked until authorization. A lock never deletes saved answers, changes grades, submits the attempt or extends Moodle's effective deadline. Moodle's normal time-expiry/cron processing continues. A finished, abandoned, overdue or expired attempt cannot be unlocked.

Only the teacher recorded by the quiz-creation observer, who still has examination management/review capabilities and group access, can issue a code or redeem one as a teacher. Another teacher, manager or site administrator has no implicit authority to issue for that creator. Historical quizzes have no assumed creator: a site administrator must explicitly assign an active enrolled examination teacher in the policy page. Later administrator reassignment revokes outstanding codes.

Issuance returns a 64-character hexadecimal secret (256 random bits), displayed once by the teacher UI. Only its SHA-256 hash is stored. The authorization expires after 600 seconds, belongs to exactly one student/session/attempt, and is atomically consumed once. Issuing another code revokes previous unused codes. Issuance is limited to 10 codes per creator/session in 15 minutes; redemption allows 10 failed guesses per session in 5 minutes. Send codes only in authenticated POST bodies and never in URLs, logs or event metadata. The student enters the code, or its creator applies it on that student's unlock page. Redemption clears the lock, current warning count and absence interval; it preserves the original answer data and deadline. A later lock requires a newly issued code.

### Event ingestion

Use stable random UUIDs (16–64 alphanumeric, underscore or hyphen characters). A batch contains 1–50 events. Do not regenerate an event ID, timestamp or payload when retrying it. Delete from the local queue only IDs listed in `accepted`.

```json
{
  "eventid": "91dcf387-603f-4ef0-9f61-c66baa9f780e",
  "type": "multiple_faces",
  "occurredat": 1796500030,
  "details": "{\"facecount\":2,\"durationms\":3000,\"source\":\"native\"}"
}
```

Allowed types:

```text
face_absent, multiple_faces, head_deviation, camera_obstructed, camera_error,
permission_denied, app_backgrounded, app_resumed, split_screen,
camera_paused, camera_resumed, storage_error, screen_capture,
clipboard_blocked, network_lost, network_restored, session_recovered,
device_verified, warning_shown
```

Native `status` samples, preview/preflight events and arbitrary error messages must not be uploaded. An event ID's duplicate hash uses normalized JSON ordering; an ID with different data is rejected rather than overwritten.

Allowed `details` keys:

| Key | Range / values |
| --- | --- |
| `facecount` | Number, 0–100 |
| `durationms` | Number, 0–86,400,000 |
| `roll` | Number, −180–180 degrees |
| `offset` | Number, 0–100; client bounds extreme normalized proxy values |
| `confidence` | Number, 0–1 |
| `warningcount` | Number, 0–10,000 |
| `brightness` | Number, 0–255 |
| `source` | `native`, `mediapipe`, `lifecycle`, `network`, `client` |
| `reason` | `permission_denied`, `camera_unavailable`, `model_unavailable`, `interrupted`, `unknown`, `answer_photo`, `activity_pause`, `activity_resume` |

An empty `{}` is valid. JSON is limited to 2,048 bytes and depth 8. Timestamps may be no more than five minutes before the session began or five minutes ahead of server time; after completion, they must not exceed the actual finish time by more than five minutes. Server `receivedat` is stored separately. Offline uploads do not extend an answer deadline.

### Review

Review rows include the server event ID, session/attempt/user IDs, participant name, event type, client and server times, normalized details, latest disposition, note and review time. Dispositions are `cleared`, `needsfollowup` or `accommodation`; `unreviewed` is an output state before any decision.

Every review appends a new record, records a structured Moodle event and leaves quiz grades untouched. Notes are escaped in HTML/PDF; CSV exports neutralize spreadsheet formula prefixes. Group restrictions and `mod/quiz:viewreports` apply to both reads and decisions.

## Error handling

Moodle returns normal REST exception objects (`exception`, `errorcode`, `message`). Authentication/authorization failures and invalid metadata must not be retried blindly. `ratelimited` and `locktimeout` are retryable with bounded exponential backoff and jitter; retain unacknowledged local data. An `idempotencyconflict` indicates a client queue bug requiring investigation. A `sessionlocked` response requires the lock screen and creator authorization before further answer retries. A `sessionclosed` or terminal state stops answer retry/monitoring according to the Moodle result, while already-recorded valid advisory events can still be synchronized within retention.

The server does not trust client roles, deadlines, grades, elapsed times or detector outcomes. The normal Moodle token remains required even when a valid Dokimos grant exists.
