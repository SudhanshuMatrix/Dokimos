# Verification evidence

These summaries were recorded on 6 December 2026 against an isolated, actual Moodle 4.5 installation backed by PostgreSQL 17.12. All accounts, examinations and attachments are synthetic fixtures. The application used real authentication, course/quiz APIs and file-upload/submission endpoints; no stub examination service supplied the user interface.

| File | Evidence |
| --- | --- |
| `android-apk.json` | Actual clean-build artifact identity, signature, model/native contents, hashes, alignment and explicit runtime-validation limits |
| `production-www-preservation.json` | All 4,008 production web files unchanged while the final-source development-browser acceptance ran |
| `student-ui-report.json` | Phone/tablet browser layout, upcoming filtering, capability-derived navigation, system dark mode, and the explicit native-only protected-exam gate |
| `student-submission-report.json` | Independent REST readback of a finished four-question attempt with three correct automatic answers, saved Essay text and PNG attachment, and Essay awaiting manual grading |
| `management-ui-report.json` | Actual examiner/admin pages, denied student review access, and valid CSV/PDF downloads |

The browser screenshots are in `../screenshots/`; their README records the environment and limitations. A successful browser flow does not verify Android permissions, `FLAG_SECURE`, native inference, camera handoff or device installation.

The management export fixture had no native proctoring events, so its advisory CSV contained a header row only. Event/review authorization, idempotency and retention were exercised separately by the real Moodle PHPUnit integration suite. The results PDF/CSV are implementation/export checks; they are not evidence that a live institution has published results.

See `../IMPLEMENTATION_STATUS.md` for exact application, native and backend test counts, artifact properties and production acceptance work. Private credentials, tokens, local server configuration, test database files and raw diagnostic logs are deliberately absent from this source archive.
