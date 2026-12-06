# Backend validation

## Executed validation

On 6 December 2026 the backend integration suite completed successfully:

```text
Moodle source: 9bf85a81cca25af2547355ad8950c40118567833 (MOODLE_405_STABLE)
PHP:          8.2.32
PostgreSQL:   17.12
PHPUnit:      9.6.34
Result:       OK (52 tests, 134 assertions)
```

This used the real Moodle schema, real users/enrolments/capabilities, the real question/quiz engine and the installed Dokimos plugins. PostgreSQL was initialized in an isolated test environment. Tests did not substitute mocked REST/quiz/grading implementations.

Coverage includes:

- Authentication/context protection and server-derived role permissions.
- Protected examination creation/start using a real question bank and core quiz service.
- Expired, absent and wrong-device grants; inability to continue or submit through core APIs without the session credential.
- Idempotent session binding, expired bound-grant reuse, recovery after a core start whose binding was interrupted, and retention of that recoverable grant; terminal-attempt grants cannot authorize another attempt.
- Current server deadlines and Moodle user time-limit overrides.
- Core answer saving, submission, automatic grading and timer-expiry autosubmission.
- Retried face/multiple-face events, conflicting idempotency keys, native lifecycle/permission metadata, rejection of image/token/free-text payloads and impossible timestamps.
- Review authorization, separate-group isolation, append-only human assessments, threshold highlighting and proof that flags/reviews do not alter grades.
- Camera-exempt accommodation and accepted policy snapshots.
- An actual `core_files_upload` request followed by essay attachment persistence through `mod_quiz_process_attempt`.
- Metadata retention and privacy-scope deletion while retaining Moodle examination answers/grades.

PHP syntax checks passed for all 36 PHP files in the backend at that checkpoint. The XMLDB schema was installed successfully, and the Compose and GitHub workflow YAML files parsed successfully.

A separate **normal Moodle installation**, outside the PHPUnit database, was also initialized for UI acceptance. Real HTTP requests successfully authenticated an enrolled student through `/login/token.php`, fetched `core_webservice_get_site_info`, confirmed all eight Dokimos services, listed three real enrolled quizzes and retrieved both enabled/disabled policies with examiner/admin privileges correctly absent for the student. Its synthetic accounts and passwords are test-only and are not included in the repository.

Real Chromium/Playwright acceptance on that installation also passed for examiner and administrator browser logins, the examination-management dashboard, and the proctoring-review page. A student saw no management controls and was denied direct access to the examiner review URL. Examiner result CSV/PDF and advisory-event CSV/PDF downloads completed; both PDFs parsed as one-page documents with the expected content, and no JavaScript page errors occurred. The result export contained the actual synthetic student's in-progress attempt as **Not graded**. The normal installation had no proctoring sessions, so its advisory exports correctly contained only headers; populated event/review behavior is covered by the PostgreSQL integration suite above.

Browser acceptance exposed and fixed a real page-ordering defect: all review authorization/session queries must run before Moodle starts rendering the page header. The isolated development installation also now uses physical plugin copies, as deployment does; symlinking page-entry PHP files outside the Moodle tree changes `__DIR__` and is not an equivalent plugin installation.

## Reproduce

Use a clean Moodle checkout at the source commit above, PHP 8.2 or 8.3 with Moodle's required extensions, Composer and PostgreSQL 17. Create an isolated database owned by a test-only user. Do not point a test configuration at a live institution database.

```sh
cp -a /path/to/dokimos/backend/moodle/local/dokimos /path/to/moodle/local/dokimos
cp -a /path/to/dokimos/backend/moodle/mod/quiz/accessrule/dokimos /path/to/moodle/mod/quiz/accessrule/dokimos
cp /path/to/dokimos/backend/tests/config.php /path/to/moodle/config.php
cd /path/to/moodle
composer install --no-interaction --prefer-dist
mkdir -p /tmp/dokimos-moodledata /tmp/dokimos-phpunitdata
# Supply DOKIMOS_TEST_DB_HOST/NAME/USER/PASSWORD/PORT for your isolated database.
php admin/tool/phpunit/cli/init.php --disable-composer
vendor/bin/phpunit --testsuite local_dokimos_testsuite
```

Moodle requires the `en_AU.UTF-8` locale for its test environment. Install/generate it using the operating system's supported locale tooling. The supplied backend workflow runs this same suite against PHP 8.2 and 8.3 with PostgreSQL services. Its separate deployment job builds the Compose image, installs a fresh ephemeral Moodle database, starts web/cron and requests the health endpoint; that GitHub-hosted job was authored but not run in this workspace.

To validate PHP syntax independently:

```sh
find backend -name '*.php' -print0 | xargs -0 -n1 php -l
```

## Not claimed by these tests

The backend suite does not prove Android camera accuracy, absence of demographic/environmental bias, device anti-tampering, emulator installation, production load capacity or the safety of a particular institution's deployment. The Compose image could not be executed in the authoring environment because Docker Engine was unavailable; PHP/PostgreSQL behavior was exercised directly. CI and actual deployment image builds remain necessary.

No independent section-timer or Judge0 implementation is present to test. Moodle core and any additional question-type plugins retain their own test/support obligations. Mobile native tests, app TypeScript checks, web/APK builds and physical/emulator validation are reported separately by the Android application project.
