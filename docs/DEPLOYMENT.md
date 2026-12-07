# Deploying Dokimos

Dokimos uses the real Moodle examination engine. The repository supplies a pinned Moodle 4.5 LTS image, PostgreSQL, a reverse proxy, cron and two Moodle plugins. It is an engineering preview; review [implementation and validation status](IMPLEMENTATION_STATUS.md) before an institutional pilot.

## Start a local deployment

For the browser app and backend together, use `make run` and `make credentials` from the repository root. The app opens at `http://localhost:8100`; Moodle is at `http://localhost:8080`. The Makefile generates private local credentials once and preserves an installed site. See [the complete Docker run guide](DOCKER.md). The commands below start the backend alone.

Install Docker Engine and the Docker Compose plugin, then work from the repository root:

```bash
cp .env.example .env
```

Edit `.env` and supply unique database and initial administrator passwords plus an administrator email. The defaults bind the web port to the local machine; `DOKIMOS_ALLOW_HTTP=1` is for this local development setup. Do not commit this file.

```bash
docker compose build moodle
docker compose up -d db
docker compose run --rm setup
docker compose up -d moodle web cron
docker compose ps
```

Open `http://localhost:8080`, sign in with the administrator account you configured and visit `/local/dokimos/index.php`. Remove the bootstrap administrator password from `.env` after installation. The setup service installs the schema and plugins and enables Moodle's mobile REST service; web and cron do not receive the bootstrap password.

For a connected Android development device, `adb reverse tcp:8080 tcp:8080` makes the host's local development server reachable at `http://localhost:8080`. A physical device otherwise needs a reachable HTTPS server. Dokimos rejects credentials over remote plain HTTP.

## Configure an institution

Use Moodle accounts, roles, courses and groups. Enrol students in the course containing each examination and assign examiners the appropriate capabilities. Configure separate groups if examiners should see only their assigned students.

Create a Quiz using Moodle's editor and configure its question bank, random questions, answer shuffling, access password, opening and closing times, duration, attempts, grading and review options. An Essay question with attachments supports handwritten photograph and file answers. Extra time belongs in Moodle user or group overrides.

Use the Dokimos examination policy page to enable protection, set the notice version, event thresholds and retention, and grant accessibility accommodations. A protected quiz requires both plugins: `local_dokimos` owns policies and evidence, and `quizaccess_dokimos` enforces the session grant through Moodle's actual quiz APIs. Installing only the local plugin does not establish the full enforcement path.

Examiners review advisory flags and manually grade subjective answers in Moodle. They publish results by setting Moodle's review/grade visibility; generating a CSV/PDF report does not publish results. Proctoring events never automatically change a grade or disqualify a student.

## Production configuration

Set `DOKIMOS_WWWROOT` to the institution's exact HTTPS URL and `DOKIMOS_ALLOW_HTTP=0`. Configure DNS and a trusted TLS reverse proxy. When TLS terminates before the supplied Nginx service, configure `DOKIMOS_REVERSE_PROXY` and `DOKIMOS_SSL_PROXY` as described in the detailed deployment guide. Keep PostgreSQL and the internal Apache service private.

The deployment has persistent PostgreSQL and Moodle file volumes, structured path-only access logs, a health endpoint, login/REST rate limits and Moodle cron. Configure trusted proxy addresses before relying on IP-based limits. Do not log credentials, REST tokens or request bodies. Monitor cron and storage as well as HTTP health: delayed cron can delay Moodle's finalization of expired attempts.

Hosted CI has exercised the backend image, PostgreSQL installation, cron and health endpoint. The full browser/Makefile path has its own deployment checks; consult the current CI result before relying on it. Run a restoration rehearsal, institution-specific authorization review, capacity test and actual Android-device test before any high-stakes assessment.

## Health and backups

`GET /local/dokimos/health.php` returns an HTTP 200 JSON status when the database, mobile service and access-rule plugin are available, or HTTP 503 without internal details when they are not. No authentication secrets are required for that limited health response.

Create a protected backup during a scheduled examination-free maintenance window:

```bash
backend/docker/backup.sh /secure/backups/dokimos-YYYY-MM-DD
```

The script exports the PostgreSQL database and Moodle file area and records checksums. Store configuration/secrets separately in the institution's secret backup system. Restore the database and file area together into a separate recovery deployment and validate real questions, submissions, attachments and permissions before switching users. Never remove persistent volumes as an ordinary upgrade step.

The [complete deployment guide](../backend/DEPLOYMENT.md) contains the exact restoration, proxy, backup, migration and upgrade commands. [Backend API documentation](../backend/API.md) describes grants, sessions, events, authorization and rate limits. [Privacy](PRIVACY.md) and [security](../SECURITY.md) describe retention, consent and the remaining local-storage limitations.
