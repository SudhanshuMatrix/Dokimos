# Security

Dokimos is an engineering preview pending deployment-specific security review and real-device examination acceptance testing. Do not equate an APK build with certification for a high-stakes assessment.

## Reporting

Until a dedicated private reporting address is configured by the repository owner, contact the deploying institution's security administrator privately. Do not publish credentials, student evidence or an exploitable production endpoint in a public issue. Repository owners should enable GitHub private vulnerability reporting before public deployment.

## Trust boundaries

- Moodle authenticates users and authorizes every session/review operation. Client role labels and native event metadata are not authorization.
- The quiz access rule requires a server-issued, user/quiz/device-scoped grant for protected quiz APIs. A grant establishes an authenticated session; it does **not** prove an uncompromised device or genuine camera inference.
- Moodle accepts, grades and closes attempts. Client timers are displays, advanced from a server anchor using monotonic elapsed time. Reconnecting does not extend a deadline.
- Proctoring flags are advisory. There is no automatic AI disqualification, identity matching or hidden video recording.
- Native token, event, answer-journal and examination-cache storage uses Android Keystore encryption. Corrupt/unavailable keys must not fall back to plaintext.
- Android `FLAG_SECURE`, clipboard events and lifecycle monitoring are best-effort controls. They cannot defeat a rooted device, modified client, external camera or every unmanaged-device app switch. Managed kiosk mode requires explicit device-owner provisioning.

## Deployment controls

Require HTTPS, a trusted certificate, patched Moodle/PHP/PostgreSQL and unique secrets. Keep PostgreSQL and the Moodle container off the public network; expose only the HTTPS proxy. Restrict the management interfaces with institutional authentication and Moodle capabilities. Keep cron running for overdue attempt processing and retention. Rate-limit authentication and event ingestion and protect backups with encryption and separate credentials.

Do not enable permissive CORS, disable certificate validation or reuse a shared administrator account to make the mobile app connect. No paid cloud API, Firebase configuration or signing material is required for core operation.

## Known material limitations

- The existing Moodle attachment/media pipeline can store temporary photograph and file bytes in app-private storage without Dokimos's per-record encryption. Raw proctoring camera frames are never persisted, but answer photographs are separate assessment content.
- Inherited account removal treats a failed native token-collection deletion as best-effort; an encrypted token can remain after the site database is removed. Account removal is not server-side token revocation.
- Inherited non-proctored Moodle offline activity tables may use SQLite directly. Dokimos's native pending-answer journal and protected response cache do not convert every LMS table to SQLCipher.
- Per-question/section deadlines and an isolated code execution service are not implemented. Do not expose a code judge to the public network without independent isolation and resource limits.
- Successful debug builds use a development signing identity. Production releases require the owner's protected keystore and a controlled release process.
- Device/model accuracy across camera hardware, skin tones, lighting and accessibility conditions requires institution-led acceptance testing. Head deviation and low-light flags have plausible non-cheating explanations.

See [PRIVACY.md](docs/PRIVACY.md), [PROCTORING.md](docs/PROCTORING.md) and [the verification report](docs/IMPLEMENTATION_STATUS.md) for evidence and the remaining release gates.
