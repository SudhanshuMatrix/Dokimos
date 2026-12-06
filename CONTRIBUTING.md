# Contributing to Dokimos

## Principles

Inspect the existing Moodle implementation before adding a parallel service. Keep question rendering, scoring, enrolment and authority in Moodle. New camera events must never automatically change a student's grade or account status. Treat model outputs as fallible signals and preserve accommodations.

Create a focused branch and use small commits. Never commit keystores, `.env`, tokens, raw student photographs, real examination answers or production data. Tests must use synthetic accounts/content in an isolated test database.

## Local workflow

Use the versions in [ANDROID_BUILD.md](docs/ANDROID_BUILD.md), then:

```bash
npm ci
npm run translations
npm exec --offline -- gulp
npm run typecheck
npm run lint -- --quiet
npm run test:ci
npm run build:prod
npm run prod --prefix cordova-plugin-moodleapp
node --test cordova-plugin-dokimos/tests/bridge.test.js
bash cordova-plugin-dokimos/tests/test-state.sh
node --test scripts/dokimos/build-tools.test.mjs
```

The local Moodle bridge also has `npm run lint --prefix cordova-plugin-moodleapp`. Android Java compilation is verified by a real Cordova build, not just web TypeScript tests. The unit test runner ignores generated `platforms/` and `plugins/` to avoid duplicate module names.

Use `backend/`'s PHPUnit instructions to run Moodle integration tests. Never run Moodle's PHPUnit initialization against a production database. Backend tests should cover capabilities, cross-user/group access, effective quiz overrides, session/grant replay, retry idempotency, metadata privacy and retention.

## Reviewing a change

A change description should state the user problem, resulting behavior, actual checks run and untested assumptions. Include screenshots for UI changes and device/API information for camera changes. Do not label a feature complete based solely on a mocked API or an emulator boot.

Preserve translations, accessibility labels, keyboard focus, reduced motion, dark mode and tablet layouts. Dokimos's new screens currently use English copy; contribute complete reviewed localization before advertising a translated flow.

## Native verification

Exercise grant/deny/revoke camera permission, one/multiple/no faces, poor lighting, background/resume, split screen, orientation changes, photo capture handoff, process kill, airplane mode/reconnect and timer expiry on real Android devices. Inspect that no camera bytes appear in REST payloads or logs. Confirm pending data belongs to the current site/user and that cleartext storage does not appear when encryption fails.

## Dependency updates

Update `package.json` and `package-lock.json` together with `npm install` only when changing dependencies; ordinary builds use `npm ci`. The upstream native bridge has its own lockfile. Keep MediaPipe library/model versions and model hashes explicit, retain license notices, and re-run native compatibility checks after any Android or Cordova upgrade.
