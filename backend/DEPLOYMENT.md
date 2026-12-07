# Self-hosted Moodle deployment

## Local installation

The Compose stack builds the inspected Moodle 4.5 LTS commit with the two Dokimos plugins and runs PostgreSQL 17, PHP 8.3/Apache, Nginx and Moodle cron. The core examination/proctoring path requires no paid API. Judge0 is not included. To also run the browser app, use `make run` from the repository root; see [the Docker run guide](../docs/DOCKER.md).

Requirements: Docker Engine with the Compose plugin, enough disk for Moodle data and backups, and a host capable of running the database and PHP service. Runtime data uses named persistent volumes. Never run `docker compose down -v` against a deployment whose data you need to keep.

```sh
cp .env.example .env
```

Edit `.env` before starting. Supply a strong `POSTGRES_PASSWORD`, an initial `DOKIMOS_ADMIN_PASSWORD` satisfying Moodle's password policy, and an administrator email address. The public Moodle URL must exactly match the URL students enter in the app. Blank passwords deliberately prevent installation. Do not commit `.env` or signing material; both Git and Docker build contexts exclude them.

```sh
docker compose build moodle
docker compose up -d db
docker compose run --rm setup
docker compose up -d moodle web cron
docker compose ps
```

For the provided local-development configuration, open `http://localhost:8080`. The web port binds to `127.0.0.1` by default. A physical Android device cannot reach the host's loopback address; configure a reachable HTTPS host for device use.

`setup` installs the real Moodle schema, both plugins, and its existing official mobile service. It uses Moodle's own mobile-settings handler to enable REST and its required capability. The installer runs as `www-data` so the persistent file area remains writable by the web service. It is a one-time operation; existing databases are preserved. Remove `DOKIMOS_ADMIN_PASSWORD` from `.env` after the initial installation. Normal web/cron services never receive that variable.

## Institution configuration

1. Sign in as the administrator and open `/local/dokimos/index.php`.
2. Create courses as examination groups, enrol students and assign examiners. Use Moodle group/grouping permissions when one course contains multiple examination groups.
3. Create quizzes through the actual Moodle editor. Configure availability, opening/closing times, time limit, access password, question banks, random questions, option shuffling, grading and free/sequential navigation.
4. Use an Essay question with attachments enabled for handwritten/photo or file answers. Moodle's question and file APIs own these responses and their authorization. The default upload limit in this deployment is 20 MiB per file with a 24 MiB request ceiling.
5. Enable a Dokimos policy only for an examination requiring monitoring. Configure thresholds, notice version and retention. Grant accommodations when needed; configure extra time through Moodle user/group overrides.
6. Keep cron running every minute. Moodle controls timed submission and grading; Dokimos's hourly cleanup purges completed sessions whose metadata-retention deadline has passed.
7. Configure quiz review options and gradebook visibility deliberately before publishing results. Exporting a report does not publish it.

## Production HTTPS and proxy configuration

Set `DOKIMOS_WWWROOT` to the institution's HTTPS URL and `DOKIMOS_ALLOW_HTTP=0`. Terminate TLS at a maintained reverse proxy/load balancer in front of the Compose web service. For host Caddy or another proxy preserving the public Host, set `DOKIMOS_REVERSE_PROXY=0` and `DOKIMOS_SSL_PROXY=1`. Moodle's `reverseproxy=1` mode expects a different internal Host and rejects the matching public Host. Do not expose the internal Apache or database services directly.

The supplied Nginx rate limits use the immediate client IP. For a trusted external reverse proxy, configure Nginx's real-IP module with **only the actual trusted proxy addresses** and the correct forwarded header before applying limits. Do not trust arbitrary client-provided `X-Forwarded-For`. Tune limits for shared campus/NAT networks and expected quiz autosave traffic. The plugin also imposes authenticated, per-user/session limits independent of IP.

The Docker deployment is a repeatable starting point; image builds, TLS, load tests, actual Android-device validation and institution-specific operational review are release gates. It does not configure an organization's DNS, certificates, email, off-site backup destination or monitoring service automatically.

## Health, logs and rate limiting

- `GET /local/dokimos/health.php` returns `{"status":"ok","service":"dokimos"}` after the database, mobile service and access-rule plugin are available; otherwise it returns HTTP 503 without internal error details.
- The image uses a CLI health check as `www-data` so its result does not depend on public-host redirects or create root-owned cache files.
- Nginx emits structured JSON request logs containing method, path, status, bytes and latency. Query strings, credentials, request bodies and tokens are excluded. Apache's default combined access log is replaced with a path-only JSON log.
- Moodle standard logs record policy updates and human assessments, excluding free-text review notes from event payloads. Configure Moodle audit-log retention separately from Dokimos metadata retention.
- `/login/token.php` is limited to 12 requests/minute per immediate client IP with a small burst. The REST endpoint allows 15 requests/second with a burst of 60. Tune these after verifying trusted-proxy handling and real institution traffic.
- Event ingestion allows up to 50 events/request and 300 new events/minute/session. Consent-grant preparation allows up to 10 new grants/user/15 minutes. Valid retries do not create new event rows.

## Backup

Run from the repository root, using a private destination on encrypted storage:

```sh
backend/docker/backup.sh /secure/backups/dokimos-YYYY-MM-DD
```

The script enables maintenance mode, stops cron, exports a PostgreSQL custom-format dump and the persistent Moodle file area, writes portable SHA-256 checksums, then restores the previous maintenance/cron state. It refuses to overwrite completed backup files and leaves incomplete streams with a `.partial` suffix if an export fails. Schedule it during a no-examination window after active requests have drained. Verify backups and periodically rehearse restoration. Back up the deployment commit, `.env` and any infrastructure secrets separately in the institution's secret/backup system; this script deliberately does not copy secrets into ordinary archives.

Database dumps contain user accounts, examination content, Moodle tokens and proctoring metadata. Protect them as sensitive data and expire old copies according to institutional policy.

## Restore to an isolated recovery deployment

Restore into fresh volumes first. Use the same tested code/plugin version and the same required deployment configuration. Verify the checksums before loading data. The commands below operate on the selected Compose deployment and replace data in that **recovery** database:

```sh
(cd /secure/backups/dokimos-YYYY-MM-DD && sha256sum -c SHA256SUMS.txt)
docker compose up -d db
docker compose stop moodle web cron
docker compose exec -T db sh -c 'exec pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < /secure/backups/dokimos-YYYY-MM-DD/database.dump
docker compose run --rm -T --no-deps --entrypoint sh moodle -c 'tar -C /var/www/moodledata -xzf - && chown -R www-data:www-data /var/www/moodledata' < /secure/backups/dokimos-YYYY-MM-DD/moodledata.tar.gz
docker compose up -d moodle web
docker compose exec --user www-data moodle php admin/cli/purge_caches.php
docker compose exec --user www-data moodle php admin/cli/maintenance.php --disable
docker compose up -d cron
```

Do not install a fresh Moodle schema before restoring an existing dump. Confirm logins, enrolments, quiz questions, answer files, grades, proctoring policies and background tasks before directing real users to the restored deployment. If the public URL changes, follow Moodle's documented URL-migration process rather than editing serialized database values manually.

## Upgrades and migrations

`db/install.xml` creates the initial plugin tables using Moodle XMLDB, including PostgreSQL-compatible indexes and uniqueness constraints. This initial version has no legacy schema to migrate. Future schema changes must increment plugin versions and provide Moodle `db/upgrade.php` migrations; do not edit an already-deployed schema in place.

For a future tested source/plugin upgrade, take a verified backup, enable maintenance mode, stop cron, rebuild the image using the reviewed `MOODLE_REF`, then run:

```sh
docker compose exec --user www-data moodle php admin/cli/upgrade.php --non-interactive
docker compose exec --user www-data moodle php admin/cli/purge_caches.php
```

Disable maintenance mode and resume cron only after validation. Restore the pre-upgrade database/files together when rolling back an incompatible schema change; rolling back the image alone is insufficient.
