# Privacy and examination data

Dokimos is self-hosted. The institution operating Moodle is responsible for
choosing its policies, permitted purposes, access controls, retention schedules,
student notices and applicable legal requirements. This document describes the
implemented data flow; it is not a substitute for an institution's privacy notice.

## Data flow

| Data | Where processed/stored | Purpose |
| --- | --- | --- |
| Login credentials, when entered | Institution HTTPS authentication endpoint and existing Moodle/SSO flow | Authenticate the user |
| Moodle authentication tokens | Dokimos Keystore-encrypted native token storage | Maintain authenticated access |
| Answers and examination records | Moodle quiz/assignment engine | Save, grade and review assessments |
| Pending Dokimos answer updates | Android Keystore-encrypted local records | Recover unsynchronized work |
| Moodle quiz response cache | Encrypted native payloads with opaque SQLite references on Android | Reuse authenticated question/review responses |
| Front-camera frames and face keypoints | Transient device memory | On-device face and obstruction observations |
| Proctoring events | Encrypted pending device queue; Moodle extension after synchronization | Human examination review |
| Foreground monitoring contact, lock reason and face-event count | Moodle extension, bound to a participant and attempt | Enforce the disclosed temporary answering lock and permit creator recovery |
| Creator ownership and unlock-code records | Moodle extension; code hash, expiry, issuing teacher and use state | Restrict recovery to the recorded creator and prevent reuse across students or attempts |
| Handwritten answer photos and other attachments | Student-selected capture/upload flow, temporary device files and Moodle file storage | Evaluate submitted work |

The native face-monitoring plugin does not persist or transmit frames, audio,
biometric templates, registration photos, gaze measurements or facial identity.
It sends event metadata such as type, face count, heuristic measurements, event
UUID, observation timestamp and session ID. The examination runtime anchors native
observation timestamps to authenticated server time and advances them using Android
monotonic time. They remain client assertions, not device attestation; server
receipt time and examination deadline checks are authoritative.

The bundled model runs without a cloud inference API or runtime model download.
No Google account or Google Play Services is required for the native face task.
Moodle and other inherited app features may make network requests according to
their existing configuration. Administrators should configure any optional push,
analytics or external integrations separately and describe them in their notice.

## Consent and accommodations

Explain the examination policy, camera processing, metadata recipients, retention,
appeal process and alternate arrangements before requesting permission. Explain
continuous monitoring and student-initiated answer photographs as distinct purposes;
Android can use the same camera permission for both, so permission approval alone
must not be treated as blanket consent. Do not treat denial as proof of misconduct.
Provide a server-approved camera
exemption, alternate supervision, or another assessment format when needed.

Face detection is not identity verification. No face-photo matching is implemented.
If that feature is added later, it requires a separate consented enrollment flow,
model review, minimization, security and retention design; existing consent must
not silently expand to biometric identification.

## Temporary locks and recovery codes

The examination notice must explain the five-minute foreground-contact limit and
three-event face limit before the student consents. These limits can stop answering
temporarily while the original Moodle timer continues. A lock preserves recoverable
answers and does not itself change grades. It is not proof of misconduct. Provide
an accessible way to contact the creator teacher and obtain an accommodation or
human review.

Only the recorded creator teacher can issue a ten-minute, one-use code for a
particular student's attempt. New codes revoke earlier unused codes. The server
stores a one-way hash rather than the raw code; the teacher page displays the raw
code once on a non-cacheable POST response. The creator may redeem it directly or
give it privately to that student. Keep it out of URLs, request logs, review notes
and shared screenshots. Its use resets the monitoring cycle but does not extend
the deadline. Ownership assignments, issuance and consumption are administrative
records; retain them under the institutional policy and Moodle privacy workflows.

## Local encryption and lifecycle

Dokimos answer journals, quiz response-cache payloads, device grants and native
event records use AES-256-GCM with a fresh random IV, authenticated record names
and an Android Keystore key. Their encrypted writes are atomic and their files
reside under Android's no-backup directory. Tokens use a separate Keystore key
and encrypted SharedPreferences; the Android application disables normal backup.
These stores do not fall back to plaintext if a key is unavailable, decryption
fails or storage is full. The UI exposes errors and must not claim that an
unsuccessful local write was saved. Keystore keys can be lost on uninstall, device reset or device
security changes; unsynchronized data may then be unrecoverable.

Scope each answer key by Moodle site, authenticated user and examination attempt.
An encrypted key index records Dokimos's locally stored names before payloads are
written. Removing an institution account clears that namespace's cache, draft and
grant records, and acknowledges/removes its queued event metadata. Cleanup stops
the camera first and remains retryable if a storage deletion fails; other signed-in
accounts and the installation identifier are retained. Leaving an examination or
signing out should not be treated as erasure of all local data; removing the
institution account is the namespace-cleanup operation described here.

The upstream secure-storage JavaScript API is preserved, but Dokimos token records
use a distinct AES-GCM format and Keystore alias
(`org.dokimos.exam.tokens.v1`). The former Firebase-push/libsodium helper is not
required. Tokens in another Android application ID are not imported; users sign
in again. A record with an unrecognized format fails explicitly.

The separate inherited token-collection deletion step is best-effort: if native
token deletion fails after the site database is removed, an encrypted token record
can remain. The retryable Dokimos namespace purge above does not cover that
failure. Account removal is also not server-side token revocation; institutions
should revoke mobile tokens in Moodle when revocation is required. Retryable token
erasure is part of the remaining local-retention work before production use.

Local stores have separate retention behavior:

- **Pending events:** site/session IDs prevent upload to another account. The queue
  is bounded to 5,000 events. Explicit backend acknowledgement removes accepted
  IDs; account removal clears that account's remaining IDs. Queue access also
  filters records older than seven days using the device wall clock. This is lazy
  cleanup, not scheduled erasure while the app is unused, and a wrong device clock
  can affect it. Server retention is independent. Ephemeral `status` observations
  are not stored.
- **Answer journals:** an accepted save removes only the acknowledged revision;
  newer edits remain. Confirmed final submission clears that attempt's journal.
  Unsubmitted drafts have no automatic local time-to-live in this version; they
  remain encrypted until successful synchronization, final submission or account
  removal.
- **Quiz response caches:** ciphertext follows Moodle's cache deletion lifecycle
  and account cleanup. A cache freshness timeout is not itself a promise of byte
  erasure. Its retention is not automatically tied to the backend's proctoring
  retention setting.

The existing Moodle media/attachment pipeline is a material exception: temporary
answer photographs, selected files and general LMS file caches are not yet
individually encrypted by Dokimos. Inherited non-proctored offline activity tables
can also use ordinary SQLite. The Android app sandbox and normal OS protections
still apply, but they are not the same as the added per-record encryption.
Do not describe all device data as encrypted by this extension. Review this
limitation before using sensitive handwritten submissions on shared devices.

The camera is closed on background, stop, WebView reset and plugin destruction.
Explicit answer-photo capture pauses the monitoring camera and records the
handoff. The secure-screen flag is an Android window protection, not a guarantee
against external cameras or a compromised device.

The browser bridge processes camera frames locally and stores encrypted pending
records in IndexedDB. Its encryption key is protected by the browser profile,
not Android Keystore; do not describe browser records as hardware-backed. Browser
profile erasure can destroy unsynchronized work. A browser cannot block OS-level
screenshots. Browser examinations therefore require the institution to turn off
the Android-only secure-window requirement explicitly.

## Server retention and access

Use Moodle capability checks for student, examiner and administrator operations;
do not infer authorization from a client-provided role. Limit examiners to their
courses/examinations, log review changes, and avoid including credentials,
request bodies or answer content in infrastructure logs. Prefer HTTPS for all
remote access. Keep backups encrypted and restrict their operators.

Configure the Moodle extension's retention settings and run scheduled tasks.
Proctoring metadata should use the shortest retention compatible with review and
appeal requirements. Answer and grade retention is controlled separately by
Moodle and the institution. Backup copies also require documented expiry and
restoration procedures. Use Moodle privacy export/deletion workflows where
provided by the plugin, and document any records legally retained after a request.

An examiner must consider accessibility, connectivity and device limitations
before interpreting a flag. No automatic disqualification or grade change should
be based solely on AI observations. Students need a documented means to review
and challenge decisions.
