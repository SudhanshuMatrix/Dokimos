# Dokimos

<img src="resources/icon.png" alt="Dokimos hexagon checkmark logo" width="160" height="160">

**Knowledge put to the test.**

Dokimos is a self-hosted examination app for Android and supported browsers, built from the official [Moodle App](https://github.com/moodlehq/moodleapp). It preserves Moodle's assessment engine and adds an examination dashboard, local face detection, Android examination protection and a Moodle session/review extension.

_Dokimos_ means tested, proven and approved.

The supplied black-and-white hexagon checkmark is used across Android and in-app branding.
See [logo assets and regeneration](docs/BRANDING.md) for the original artwork and resource details.

> **Release status: engineering preview.** This repository contains working implementations and build automation, not a certification that every requested assessment feature or Android device has been validated. Read [the implementation and verification report](docs/IMPLEMENTATION_STATUS.md) before deployment. Optional identity matching, gaze/object detection, Judge0 execution and section timers are not implemented. Examiners create and grade assessments using the real Moodle web workspace.

## What's included

- **Examination-focused Android app:** institution login, authenticated examination list, upcoming windows, instructions, device/consent verification, Moodle quiz player, answer palette, review flags, attempts/results and existing profile/settings. Black-and-white hexagon checkmark identity with a navy/indigo interface, light/dark themes and responsive layouts.
- **Moodle question engine:** single/multiple choice, true/false, short answer, numerical, essay, matching, embedded/cloze and image content. Essay attachment settings enable handwritten photograph and file answers. Randomization, access passwords, scheduled windows, sequential navigation and manual grading remain server configured. Partial and negative scoring depend on the selected Moodle question type and behavior.
- **Local camera inference:** bundled Apache-licensed MediaPipe face detector, front-camera preview, face presence/absence, multiple faces, basic head deviation and low-light/obstruction proxy. No frames are uploaded or recorded by the proctoring plugin. Three qualifying alerts lock an attempt for teacher review; grades remain under Moodle's assessment rules.
- **Interruption locks:** five minutes away or without foreground heartbeats locks a protected attempt, preserving saved answers while its timer continues. Only the recorded test creator issues an expiring, single-use code bound to one student's attempt. Regeneration revokes the previous code.
- **Native protection:** `FLAG_SECURE`, immersive display, lifecycle interruption and split-screen events, clipboard controls and an opt-in managed-device lock-task API. Ordinary personal devices cannot be fully locked down.
- **Recovery:** encrypted pending text answers and quiz web-service caches, stable event IDs, encrypted native event queue, retry backoff, explicit synchronization status and recovery of interrupted sessions. Backend deadlines remain authoritative. A draft on a disconnected device is not an accepted submission.
- **Moodle plugins:** capability-checked policy/accommodation forms, consent/session grants, a quiz access rule, event ingestion, group-aware review, retention/privacy support, CSV/PDF reports and real Moodle management links.
- **Operations:** PostgreSQL deployment, persistent volumes, health checks, cron, rate limiting, a backup script and restoration instructions, documented APIs, Android CI, conditional signed releases and SHA-256 manifests.

## Interface preview

![Dokimos examination dashboard](docs/screenshots/dashboard-tablet.png)

Historical capture using the previous Dokimos logo, connected to Moodle with synthetic institution data. See the [light phone layout](docs/screenshots/dashboard-phone.png), [dark phone layout](docs/screenshots/dashboard-dark-phone.png), [examination player](docs/screenshots/examination-tablet.png), [submission review](docs/screenshots/results-tablet.png) and [examiner workspace](docs/screenshots/examiner-dashboard.png). [Capture notes](docs/screenshots/README.md) explain the test environment; these are not native Android camera evidence.

## Source and compatibility

| Component | Pinned basis |
| --- | --- |
| Moodle App | `moodlehq/moodleapp` main at `0234786399bda690503230eed7b3df7dc7ce56b0` (upstream version 5.3.0 development) |
| Web stack | Angular 20.3, Ionic 8.8, TypeScript 5.9, from `package-lock.json` |
| Native framework | Cordova 13 / `cordova-android` 15.0.0 |
| Node | 24.22.3; upstream engine requires `>=24.16 <25` |
| Android | JDK 17, SDK 36, build tools 36.0.0, Gradle 8.14.2; minimum API 24 |
| Moodle backend | Moodle 4.5 LTS source pinned by `MOODLE_REF` in Compose; custom plugins require 4.5+ |
| Application ID | `org.dokimos.exam` |

The Android API target is deliberately 36, matching the installed Cordova 15 toolchain; the upstream development branch's API 37 override was removed. API names, question format and authentication stay compatible with Moodle. Product code is in an additive addon and local Cordova/Moodle plugins; upstream LMS routes remain available for compatible content, but primary navigation focuses on examinations.

## Run the browser app and Moodle with Docker

Install Docker Desktop (or Docker Engine with Compose), GNU Make and OpenSSL. No host Node, PHP or Android SDK is required for this route. From this repository's root:

```bash
make run
make credentials
```

The first command creates private local settings with random passwords, builds both images, installs Moodle once, and starts the browser app, Moodle, PostgreSQL and cron. Existing settings and installed site configuration are preserved on subsequent runs.

- Browser app: <http://localhost:8100>
- Moodle administration/server: <http://localhost:8080>
- Enter `http://localhost:8080` as the institution URL in the browser app.
- `make credentials` displays the initial administrator login. The generated email is a local placeholder; set a real administrator email before public hosting.

Use `make stop` or `make down` to stop the stack while retaining the database and uploaded files, and `make up` to start it again. `make help` lists the other commands. For the standalone Compose executable, use `make COMPOSE=docker-compose run`.

The browser image uses browser storage providers and local MediaPipe inference over trusted HTTPS (localhost also works). Browser exams require the teacher to disable the Android-only screenshot-protection requirement. Android screenshot blocking and kiosk capabilities remain native features. See [Docker setup, configuration and troubleshooting](docs/DOCKER.md).

## Build the Android app

Install Node 24, JDK 17, Android SDK platform 36/build tools 36.0.0 and Gradle 8.14.2. Set `ANDROID_HOME` and `JAVA_HOME` to those installations.

```bash
npm ci
npm run translations
npm run typecheck
npm run test:ci
npm run build:prod
npm run prod --prefix cordova-plugin-moodleapp
node scripts/dokimos/prepare-android.mjs
npm exec --offline -- cordova build android --debug -- --packageType=apk
node scripts/dokimos/verify-apk-assets.mjs
node scripts/dokimos/artifacts.mjs
```

The upstream project uses **Cordova**, not Capacitor. Do not substitute `cap sync` or a standalone invented Gradle project. `npm ci` also installs the upstream native bridge from its own lockfile. The language-pack command retrieves a pinned official language revision; English is built from this repository's product strings. New Dokimos screens currently have English copy.

Outputs:

```text
dist/android/Dokimos-debug.apk
dist/android/Dokimos-release.apk       # only with release signing credentials
dist/android/Dokimos-release.aab       # optional, with release signing credentials
dist/android/SHA256SUMS.txt
```

[Android build, signing and emulator instructions](docs/ANDROID_BUILD.md) explain local requirements and CI. No signing keys, Google services JSON, paid API account or keystore is bundled. A debug APK is installable for development but must not be distributed as a signed production release.

## Run the web interface during development

```bash
npm ci
npm run translations
npm start
```

Use an institution's Moodle server with mobile web services enabled. Supported secure browsers can run camera checks and encrypted recovery storage when the examination policy allows browser capabilities. A policy requiring native screenshot protection requires the Android app; unavailable protections produce an explicit blocking message.

## Deploy the backend

Copy `.env.example` to `.env`, set unique database and administrator credentials and set your public HTTPS `DOKIMOS_WWWROOT`. Then follow [deployment instructions](docs/DEPLOYMENT.md). The backend is Moodle plus two plugins:

```text
backend/moodle/local/dokimos                 → <moodle>/local/dokimos
backend/moodle/mod/quiz/accessrule/dokimos   → <moodle>/mod/quiz/accessrule/dokimos
```

The deployment exposes Moodle through Nginx and uses PostgreSQL with persistent database and `moodledata` volumes. Run the setup profile once, then enable the application and cron services. Use a trusted HTTPS reverse proxy in production. Plain HTTP credentials are rejected except explicit localhost development; Android development can use `adb reverse` to reach a localhost server.

### Administrator, examiner and student roles

Dokimos derives access from Moodle capabilities. There is no client-controlled role switch.

- **Administrator:** manage accounts/enrolments/groups and site configuration in Moodle; configure the Dokimos plugin and retention.
- **Examiner:** use `/local/dokimos/index.php` to reach assessment creation, the question bank, schedules, manual grading, policy/accommodation forms and review/reporting tools. Review access respects capabilities and Moodle separate groups.
- **Student:** log in with an institution account, view enrolled exams, review instructions, complete required checks, attempt questions and access results according to Moodle's review options.

Create a course/group and a Moodle Quiz, configure its question bank, timing, attempts, grades, access password and review options, then enable Dokimos protection for that quiz. Ordinary quizzes continue to use Moodle without requiring the Dokimos policy plugin. A quiz with the Dokimos access rule cannot silently downgrade to an unprotected mobile attempt.

## Privacy and accessibility

MediaPipe inference runs locally. The proctoring plugin sends bounded metadata such as event type, duration, face count, roll and face offset, with server receipt time; it does not upload a video feed or registration photograph. The fixed interruption rules lock access without automatically changing grades or discarding answers. Human review is required. Detection thresholds, retention and camera exemptions are institution controlled. Head deviation and camera obstruction are imperfect proxies, not evidence of cheating on their own.

Android's Keystore encrypts tokens, Dokimos answer journals, exam response caches and the native event queue. Moodle's existing media/attachment pipeline is retained; its temporary camera files and general LMS file cache are **not yet individually encrypted by Dokimos**. See the deployment/security limitations before using high-stakes exams or retaining sensitive handwritten submissions on shared devices.

- [Proctoring behavior and limits](docs/PROCTORING.md)
- [Privacy, consent and retention](docs/PRIVACY.md)
- [Threat model and reporting security issues](SECURITY.md)

## Repository map

```text
src/addons/dokimos/             Examination UI, server/session integration, recovery logic and tests
src/addons/mod/quiz/            Upstream quiz engine with narrow runtime/recovery integration
cordova-plugin-dokimos/         Android camera, MediaPipe, security and encrypted local store
cordova-plugin-moodleapp/       Upstream native bridge; token storage decoupled from push services
backend/moodle/                Moodle local and quiz access-rule plugins
backend/docker/                Moodle image, installation, reverse proxy and health configuration
scripts/dokimos/                Toolchain detection, language packs, Android packaging/signing/smoke checks
.github/workflows/             Android build, test and release automation
```

[Architecture](docs/ARCHITECTURE.md) describes the boundaries and session flow. [Contributing](CONTRIBUTING.md) explains development checks and [the changelog](CHANGELOG.md) records the fork changes.

## Licensing and attribution

The mobile application and Dokimos native addon are **Apache-2.0**. `COPYING.txt`, source notices and third-party licenses are retained, and `NOTICE` records the fork and upstream revision. The Moodle backend and plugins are **GPL-3.0-or-later**, separately documented in `backend/`. MediaPipe model provenance, SHA-256 and license are bundled with the native plugin. Moodle and third-party marks belong to their owners; Dokimos is an independent derivative.
