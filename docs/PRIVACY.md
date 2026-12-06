# Privacy and examination data

Dokimos is self-hosted. The institution operating Moodle is responsible for
choosing its policies, permitted purposes, access controls, retention schedules,
student notices and applicable legal requirements. This document describes the
implemented data flow; it is not a substitute for an institution's privacy notice.

## Data flow

| Data | Where processed/stored | Purpose |
| --- | --- | --- |
| Login credentials and Moodle token | Moodle authentication and Dokimos Keystore-encrypted token storage | Authenticate the user |
| Answers and examination records | Moodle quiz/assignment engine | Save, grade and review assessments |
| Pending Dokimos answer updates | Android Keystore-encrypted local records | Recover unsynchronized work |
| Front-camera frames and face keypoints | Transient device memory | On-device face and obstruction observations |
| Proctoring events | Encrypted pending device queue; Moodle extension after synchronization | Human examination review |
| Handwritten answer photos | Student-selected capture/upload flow and Moodle file storage | Evaluate submitted work |

The native face-monitoring plugin does not persist or transmit frames, audio,
biometric templates, registration photos, gaze measurements or facial identity.
It sends event metadata such as type, face count, heuristic measurements, event
UUID, device timestamp and session ID. A timestamp from a device is untrusted;
server receipt time and examination deadline checks are authoritative.

The bundled model runs without a cloud inference API or runtime model download.
No Google account or Google Play Services is required for the native face task.
Moodle and other inherited app features may make network requests according to
their existing configuration. Administrators should configure any optional push,
analytics or external integrations separately and describe them in their notice.

## Consent and accommodations

Explain the examination policy, camera processing, metadata recipients, retention,
appeal process and alternate arrangements before requesting permission. Keep
camera permission separate from permission to upload an answer photograph. Do
not treat denial as proof of misconduct. Provide a server-approved camera
exemption, alternate supervision, or another assessment format when needed.

Face detection is not identity verification. No face-photo matching is implemented.
If that feature is added later, it requires a separate consented enrollment flow,
model review, minimization, security and retention design; existing consent must
not silently expand to biometric identification.

## Local encryption and lifecycle

Dokimos-specific sensitive local records use AES-256-GCM with a fresh random IV,
authenticated record names and an Android Keystore key. Encrypted writes are
atomic. Files are stored under Android's no-backup directory. The app does not
fall back to plaintext if the key is unavailable, decryption fails, or storage is
full. The UI must retain pending data and expose the error rather than claim a
successful save. Keystore keys can be lost on uninstall, device reset or device
security changes; unsynchronized data may then be unrecoverable.

Scope each answer key by Moodle site, authenticated user and examination attempt.
An encrypted key index records Dokimos's locally stored names before payloads are
written. Removing an institution account clears that namespace's cache, draft and
grant records, and acknowledges/removes its queued event metadata. Cleanup stops
the camera first and remains retryable if a storage deletion fails; other signed-in
accounts and the installation identifier are retained.
The upstream secure-storage JavaScript API is preserved, but Dokimos token records use a distinct AES-GCM format and Keystore alias (`org.dokimos.exam.tokens.v1`). The former Firebase-push/libsodium helper is not required. Tokens in another Android application ID are not imported; users sign in again. A record with an unrecognized format fails explicitly.

The local event queue retains site/session IDs so one institution's events are
not uploaded to another. Native pending events expire after seven days, are
bounded to 5,000 entries and are removed only after explicit acknowledgement or
retention expiry. `status` preview observations are not stored. Submitted answer
copies and event records should be deleted from local storage after the backend
acknowledges them, with a short recovery window only if required by policy.

The camera is closed on background, stop, WebView reset and plugin destruction.
Explicit answer-photo capture pauses the monitoring camera and records the
handoff. The secure-screen flag is an Android window protection, not a guarantee
against external cameras or a compromised device.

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
