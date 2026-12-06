# Dokimos implementation and verification status

**Assessment date:** 6 December 2026. **Release classification:** engineering preview.

This is a working derivative of the official Moodle Android application with real Moodle plugins and a compiled Android implementation. It is not a completed production acceptance of every requirement. The distinctions below separate inherited Moodle functionality, new Dokimos code, verification performed and remaining work.

## Logo update and hosted verification

The supplied hexagon checkmark logo is committed and published at [SudhanshuMatrix/Dokimos](https://github.com/SudhanshuMatrix/Dokimos), with upstream history and the original 33 Dokimos patches retained. The [hosted Android build](https://github.com/SudhanshuMatrix/Dokimos/actions/runs/47627875707) passed lint, type checks, tests, production builds, Cordova preparation, APK compilation and packaged-asset verification. Its API 24 and API 36 emulator installs succeeded, but first launch timed out on both; the overall workflow therefore failed. Successful launch, rendered UI and camera operation are not accepted.

The [backend verification](https://github.com/SudhanshuMatrix/Dokimos/actions/runs/47628608133) passed on PHP 8.2 and 8.3 (52 tests / 134 assertions each), including the Docker image, real PostgreSQL installation, cron and health endpoint. This run verified fixes for build-directory ownership and the cron health-wait step. See [machine-readable branding verification](verification/branding-update.json). Earlier workspace evidence and the original APK checksum below describe the pre-logo engineering preview.

## Source basis

- Mobile upstream: `moodlehq/moodleapp`, commit `0234786399bda690503230eed7b3df7dc7ce56b0`, version 5.3.0 development.
- Backend tested: Moodle 4.5 LTS commit `9bf85a81cca25af2547355ad8950c40118567833` with PostgreSQL 17.12 and PHP 8.2.32.
- Android: application ID `org.dokimos.exam`; Cordova Android 15.0.0, JDK 17, Gradle 8.14.2, Android SDK/build tools 36, minimum API 24.
- Source license: Apache-2.0 mobile app and native addon, GPL-3.0-or-later Moodle plugins, separately attributed MediaPipe model/dependencies. Upstream copyright notices remain present.

## Capability matrix

| Area | Implemented behavior | Practical boundary |
| --- | --- | --- |
| Branding and navigation | Dokimos name, icon, splash, navy/indigo visual tokens, examination-first menu, institution login | Compatible Moodle content routes remain in the application; institution/course content is not rewritten |
| Student interface | Enrolled examination dashboard, upcoming filter/search, instructions, verification, existing quiz player, attempts/results, profile/settings | New Dokimos screen copy is English; upstream translations are preserved |
| Roles | Server-derived Moodle capabilities; student/examiner/admin privileges; group-aware review | No client role selector; administrative and examiner authoring tools open the real Moodle web workspace |
| Questions | Moodle single/multiple choice, true/false, short/numerical answer, essay, matching, embedded/cloze questions and images | Exact availability and scoring depend on the configured question type and mobile support; coding/Judge0 is not implemented |
| Handwritten/file answers | Existing Moodle Essay attachments, compressed camera capture, front-camera handoff during photo capture | Actual browser file upload and persisted Essay attachment verified; native camera capture/handoff still require Android-device validation; temporary attachment files are not individually encrypted |
| Examination rules | Moodle banks/categories, randomization, access passwords, schedules, overall timers, answer palette, flag-for-review and free/sequential navigation | Section-specific timers are not implemented; negative/partial scoring is question-type/behavior dependent |
| Assessment and results | Real Moodle auto/manual grading, review options and gradebook publication; custom CSV/PDF review/result reports | Subjective answers require human grading; export does not publish results |
| Proctoring inference | Bundled MediaPipe front-camera detector; absence, multiple faces, roll/offset head-deviation heuristic and low-light/obstruction proxy | Compiled native implementation; inference quality on real cameras is not validated; no gaze, identity/liveness, object or phone model |
| Evidence and review | Bounded metadata, stable event IDs, timestamped sessions, configurable thresholds, consent notice, accommodations, human assessments and retention | No camera frames/audio/video stream or automatic AI disqualification; metadata from a modified client is not device attestation |
| Android protection | Secure window, immersive mode, lifecycle/background and split-screen events, clipboard controls | Unmanaged Android cannot guarantee prevention of app switching or external recording; managed kiosk API exists but application policy/UI activation is unfinished |
| Session enforcement | Quiz access rule validates a user/quiz/device grant through real core quiz APIs; server-issued session/deadline | Requires both Moodle plugins and mobile REST configuration; no offline start of a protected examination |
| Recovery and sync | Keystore-encrypted answer journal and quiz response cache, explicit acknowledgements, backoff, event replay and interrupted-session restoration | Offline drafts are not accepted submissions; server deadlines can reject late answers; inherited offline tables/media are not all encrypted |
| Deployment | Pinned Moodle Dockerfile, Compose/PostgreSQL volumes, environment configuration, setup, cron, health, structured proxy logs, rate limits, backup script and restore instructions | Docker image/Compose execution, production TLS, capacity testing and backup restoration rehearsal were not performed here |
| Build/release automation | Lockfile installs, app/native/backend checks, Cordova preparation, debug APK, conditional release/AAB signing, SHA-256 artifacts, tag releases and emulator matrix | Hosted APK build passed; emulator installation passed but first launches timed out; no production signing credentials supplied |

## Verification performed

The mobile tests run against the actual fork, and backend tests run against a separately installed, actual Moodle/PostgreSQL environment. Test fixtures are isolated synthetic accounts and questions; the product does not return hardcoded examinations or fabricated proctoring results.

| Check | Observed result |
| --- | --- |
| Full application Jest suite | 61 suites passed; 401 tests passed; 3 inherited TODO tests |
| Application ESLint | Passed with zero errors (`npm run lint -- --quiet`) |
| TypeScript | Passed (`npm run typecheck`) |
| Development Angular web compilation | Passed, including new route and component templates |
| Production Angular web compilation | Passed with final examination integration; upstream production configuration requires native Cordova providers and is not a standalone desktop-browser deployment |
| Bundled JavaScript compatibility | ES-Check and the inherited static-initialization-block guard passed |
| Native Java compilation and APK packaging | Clean Cordova regeneration and build passed; 52 Gradle tasks executed; all five Dokimos classes present in DEX |
| APK contents, signing and alignment | Valid v2 debug signature; correct app ID/label/SDK; bundled model and legal files match source; model uncompressed; eight native libraries and ZIP alignment satisfy 16 KiB checks |
| Native plugin bridge tests | 5 passed |
| Native proctor-state tests | 12 Java assertions passed |
| Encrypted-store index tests | 9 Java assertions passed |
| Android build and packaged-asset helper tests | 10 passed, including rejection of missing, altered or compressed models and missing attribution |
| Android workflow static analysis | `actionlint` passed |
| Moodle integration tests | 52 tests and 134 assertions passed against real Moodle/PostgreSQL, including interrupted-binding and grant-expiry regressions |
| Moodle HTTP checks | Real student token issuance, site information, custom service exposure and protected/unprotected policies verified |
| Responsive/theme/browser protection checks | Phone and tablet viewports, upcoming filter, actual system dark-mode setting and explicit native-only protection gate passed with no JavaScript page errors |
| Student browser acceptance | Final-source development build: actual login, enrolled dashboard, instructions, MCQ/short answer/Essay editing, PNG upload, final submission and review passed without JavaScript page errors; all production web assets preserved |
| Persisted submission | Independent Moodle REST readback of final attempt 2 confirms a finished four-question attempt, three correct automatic grades, saved Essay text and PNG attachment, and Essay awaiting manual grading |
| Examiner/administrator browser acceptance | Management workspace, capability checks, review page and actual CSV/PDF downloads passed; student management access denied. Browser advisory reports contained headers only because this synthetic fixture has no native proctoring session |
| PHP/XML/schema checks | PHP sources parse; plugin XMLDB schema installed successfully on PostgreSQL |
| Android installation/launch | Hosted API 24 and API 36 installation passed; first launch timed out on both. No successful launch or physical-device acceptance is claimed |
| Android API/screen-size matrix | Hosted API 24 phone and API 36 tablet jobs executed; both failed at the launch-status gate |

The application tests cover monotonic deadlines, local journal recovery, stale acknowledgement protection, bounded retries, encrypted-cache isolation, transport restrictions, native permission/runtime failure handling, background events and evidence acknowledgement. Account-switch tests cover answer preparation, encrypted staging, server-response cleanup and preservation of a newer monitoring session. Recovery tests exercise real Ionic inputs and the rich-text editor/FormControl, cancellation and page/account isolation, retry after native startup failure, and exactly one deadline submission after asynchronous restoration settles. Moodle tests cover authorization and group isolation, protected core API access, deadline processing, duplicate-event ingestion, privacy/retention, grading and actual draft-file-to-Essay answer persistence. They do not establish model accuracy or replace full examination trials on hardware. The production build intentionally excludes upstream browser adapters for SQLite/storage; serving its `www/` folder directly in desktop Chromium fails native-provider bootstrap. Browser acceptance uses the documented development configuration, while actual production APK rendering remains a device acceptance requirement.

Safe browser/API acceptance summaries are included in [`verification/`](verification/). Screenshots and their evidence boundaries are documented in [`screenshots/README.md`](screenshots/README.md).

## Artifacts

The updated logo APK is available in the [successful build job artifact](https://github.com/SudhanshuMatrix/Dokimos/actions/runs/47627875707/artifacts/15978118972), with its [generated checksum manifest](https://github.com/SudhanshuMatrix/Dokimos/actions/runs/47627875707/artifacts/15978621618). The size and checksum below identify the original pre-logo build.

The standard output directory is `dist/android/`. The build helper copies only files that were actually generated and calculates `SHA256SUMS.txt` over those files.

- `Dokimos-debug.apk`: development-signed build, application ID `org.dokimos.exam`, version `5.3.0` / code `53001`; **73,736,671 bytes (70.32 MiB)**.
- `Dokimos-release.apk` and `Dokimos-release.aab`: produced only when the owner's four Android signing secrets are supplied. They are not represented by an unsigned or renamed debug file.

The original pre-logo debug APK has SHA-256:

```text
8febaa5766592db890c704d198aef6c08a59208561fdf05deb07d0b505039afe
```

No signed release APK or AAB was generated because release-signing credentials were not supplied. The face model, its notice, Apache license and model card are embedded in the APK. The new packaged-asset gate checks the archive itself; it caught and prevented delivery of an earlier model-path defect that Java compilation alone did not reveal.

The original Cordova debug output is `platforms/android/app/build/outputs/apk/debug/app-debug.apk`. Generated native projects, caches, dependencies, keystores and private test credentials are excluded from the source deliverable.

## Remaining work before production use

1. Run installation, launch and full examination acceptance on multiple real Android devices, API levels, current WebView versions and tablet/phone layouts. Exercise permission denial/revocation, camera interruption, orientation, process death, reboot, split screen, long offline periods and near-deadline recovery.
2. Validate face-event behavior across lighting, camera quality, face presentation and accessibility conditions. Document accommodation paths and human review/appeal procedures with the institution. No benchmark accuracy is claimed.
3. Encrypt or eliminate the remaining sensitive temporary photograph/attachment files and inherited offline SQLite data. Define and enforce local retention for unsent drafts and orphaned cached payloads, and make inherited token-erasure failure retryable; current server retention is not a device-erasure guarantee.
4. Complete required section timers and any institution-specific grading rules. If coding assessment is required, add an isolated, resource-limited judge integration and end-to-end tests. Optional gaze, identity and prohibited-object detection remain separate unimplemented capabilities.
5. Add an administrator policy and provisioning flow if managed-device kiosk activation is required. The native lock-task API is not currently enabled by the examination runtime.
6. Build and start the Compose stack on the deployment host; verify HTTPS/proxy headers, shared-network rate limits, monitoring, mail, cron, backup restoration and concurrent examination load.
7. Configure a private security-reporting channel, owner-controlled release signing, a protected release workflow. Resolve the hosted launch timeouts and complete institution acceptance before publishing a production release.

See [architecture](ARCHITECTURE.md), [deployment](DEPLOYMENT.md), [Android builds](ANDROID_BUILD.md), [proctoring](PROCTORING.md), [privacy](PRIVACY.md) and [security](../SECURITY.md) for implementation details and operational requirements.
