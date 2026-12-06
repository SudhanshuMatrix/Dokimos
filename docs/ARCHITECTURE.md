# Architecture

## Boundaries

Dokimos is a derivative of the official Moodle mobile application. It uses the existing Angular/Ionic/Cordova build and keeps Moodle's question engine, course/enrolment model, question types, grading, authentication and REST contracts.

The new `src/addons/dokimos` module registers an examination tab through Moodle's normal menu and routing delegates. Its lazy module preserves the upstream per-tab navigation stack so quiz, review and profile routes work within the new tab. The dashboard lists quizzes returned for the authenticated user's enrolled courses. It never uses sample exams or a client-side role selector.

The app starts at the institution login flow. `CoreSites` obtains a Moodle mobile-service token and the upstream native bridge stores it using Android Keystore; the fork removes its old dependency on a push-notification library. Cleartext authentication is rejected except explicit loopback development. Moodle capabilities control administrator/examiner actions.

```mermaid
flowchart TB
    App["Dokimos Android app"] --> Moodle["Moodle REST and quiz engine"]
    App --> Native["Cordova security plugin"]
    Native --> Model["Local MediaPipe inference"]
    Native --> Store["Keystore encrypted records"]
    Moodle --> Plugin["Dokimos policy and review plugins"]
    Plugin --> DB["PostgreSQL"]
    Moodle --> Files["Moodledata answer files"]
    Reviewer["Authorized examiner"] --> Plugin
```

## Assessment engine

The app uses `mod_quiz_get_quizzes_by_courses`, attempt/access functions, `mod_quiz_start_attempt`, `mod_quiz_save_attempt`, `mod_quiz_process_attempt`, review and grade APIs. Moodle returns question HTML and sequence checks; the existing question delegates render inputs and attachments. The fork adds narrow hooks to the player and autosave class instead of inventing a second marking engine.

Randomization, answer fractions, penalties, passwords, open/close dates, attempts, question bank categories, review permissions and sequential navigation are configured in Moodle. Student screens honor those responses. Examiners use the authenticated Moodle web workspace for authoring, groups, question banks and subjective grading. Dokimos's backend overview links to the actual permission-protected tools and adds policy, accommodation and proctor review.

The effective attempt deadline comes from Moodle's quiz settings and user/group overrides. The app anchors a display clock to server time and advances it with `performance.now()`. The backend still decides whether an answer/submission is timely and Moodle cron processes overdue attempts. A device clock change cannot extend the server's deadline.

## Protected examination flow

```mermaid
sequenceDiagram
    participant S as Student app
    participant N as Native monitor
    participant D as Dokimos plugin
    participant Q as Moodle quiz
    S->>D: Read policy and accommodation
    S->>N: Permission, actual camera inference, stable face check
    S->>D: Record consent and request session grant
    D-->>S: User/quiz/device-scoped grant
    S->>Q: Start attempt with grant
    S->>D: Bind grant to owned attempt
    D-->>S: Session and effective deadline
    S->>N: Start monitoring with server time anchor
    S->>Q: Load and save real questions
    N-->>S: Metadata events with stable IDs
    S->>D: Upload event batches and receive accepted IDs
    S->>Q: Submit once through the quiz engine
    S->>D: Close session after Moodle confirmation
```

The `quizaccess_dokimos` plugin validates protected requests in Moodle's quiz preflight path. A camera/consent flow in the UI alone is not considered enforcement. The access grant does not attest an unmodified Android binary or prove face inference genuinely ran; a compromised client remains outside this model. Approved exemptions support alternate assessment without camera requirements.

## Local inference and interruption handling

The Cordova plugin opens the Android front camera through Camera2, runs a bundled MediaPipe face detector on device and draws a small native preview. It emits timed absence, multiple-face, head-deviation and obstruction/low-light signals. It does not identify a person, determine gaze, recognize phones or record/upload camera frames.

The monitor emits lifecycle and camera/permission failures. The app pauses editing while protection is unavailable and keeps the server-anchored timer running. It resumes after explicit verification/fresh camera frames. A face flag alone is advisory; it does not disqualify, change a grade or invoke a sanction.

Photo answers use Moodle's existing camera/upload flow. The monitor explicitly releases the camera before the answer capture activity and reacquires it afterward. These pauses are labelled `answer_photo` so a reviewer can distinguish the intended handoff from an unexplained interruption.

## Offline and retry behavior

There are separate durability boundaries:

1. **Pending text answers:** a Keystore-backed journal stores page snapshots and revisions before network saving. A successful response clears only the acknowledged revision. Newer typing survives an old acknowledgement. Recovery restores answer values without replaying old sequence checks, file IDs or passwords. Ionic controls and rich-text FormControls are restored through their value/event interfaces; the form stays inert and autosave stays paused until asynchronous restoration settles. If the deadline expires during restoration, exactly one finish is queued after the recovered values are ready, and the server still decides whether they are timely.
2. **Quiz response cache:** sensitive Moodle quiz cache payloads are encrypted natively; ordinary SQLite records hold an opaque reference. Cache deletion removes ciphertext. Missing ciphertext becomes a cache miss, not a plaintext fallback.
3. **Proctoring events:** the native queue persists event IDs, session namespace and bounded metadata. Retries acknowledge only IDs accepted by the correct Moodle account. The dashboard can retry completed-session evidence after a restart.
4. **Answer media:** Moodle handles photograph/file capture, compression, upload and attachment references. This pipeline is not yet fully converted to per-record encrypted temporary storage; see the security limitations.

Retry delays use capped exponential backoff and jitter. Failed authentication/authorization is not converted into successful synchronization. Draft persistence and server submission are different states: an unsent answer can be rejected if it arrives after the institution's deadline.

Recovery requires the same authenticated account and device grant for protected examinations. A protected examination must first open online. Legacy Moodle offline attempts are retained where Moodle supports them. Protected examinations use Moodle's online attempt mode and require server validation on opening/reopening; their encrypted journal preserves pending text during an in-progress connection interruption. It does not enable a protected offline start or guarantee an offline reopen.

## Backend data model and authority

The local Moodle plugin stores quiz policy, per-user accommodation, grant/session, metadata event and review state. XMLDB creates its tables during installation; future upgrades use Moodle's upgrade mechanism. User IDs, attempts, courses, groups and grades are referenced from Moodle rather than duplicated.

Endpoint implementations validate parameters, user identity, ownership, context/capabilities and group membership. Event IDs provide idempotency; conflicting reuse is rejected. Metadata keys/types/sizes are allow-listed. Arbitrary free text, image data and credentials are not accepted into event details. Moodle audit events record policy/review changes; retention tasks remove configured proctoring data.

The examiner reports expose real session/attempt state and observations. There is no remote video dashboard or fabricated live feed. Server receipt time and client observation time have distinct meanings; delayed synchronization is visible.

## Deployment topology

Nginx exposes Moodle HTTP internally and applies request limits and structured access logs without credential/query values. Production uses an external trusted TLS reverse proxy. The Moodle PHP/Apache service and cron share persistent `moodledata`; PostgreSQL has a separate persistent volume. Databases are not published to the host network. Environment variables configure the public URL, database, initial administrator and proxy behavior.

No component depends on a paid proctoring or AI API. Optional code execution and identity/gaze/object models are not shipped, and their absence is not represented as a completed security capability.

## Build and verification

The Android workflow installs from both npm lockfiles, fetches pinned official language packs, runs lint/type checks/tests, builds the production web application and actual Cordova native project, then produces APKs and checksums. Signing is conditional and unavailable to untrusted pull requests. A version-tag release is gated by configured smoke jobs; release signatures require owner-provided secrets.

See `IMPLEMENTATION_STATUS.md` for the exact executed checks. CI definitions are reproducible gates, not evidence that an unpublished workflow has already run on GitHub.
