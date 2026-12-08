# Run Dokimos with Docker

This setup starts the browser development app and the real Moodle backend together. It includes the two Dokimos Moodle plugins, PostgreSQL, an internal web proxy and Moodle cron. The browser supports local camera monitoring when camera, model and encrypted browser storage checks succeed. Android secure-window screenshot protection and Android Keystore features require the Android app.

## Requirements

- Docker Desktop, or Docker Engine with the Compose plugin, running on the host.
- GNU Make and OpenSSL.
- Internet access for the first image build. Docker downloads Node/PHP base images, locked app dependencies and pinned Moodle sources.
- Enough Docker memory for Angular's initial build; allow about 6 GB for the Docker VM. The Moodle and app images build sequentially to reduce peak memory use.

Node, PHP, Java and the Android SDK are not required on the host to run this stack. The optional regression tests use a local Node installation.

## First run

From the cloned repository root:

```sh
make run
make credentials
```

`make run` performs these steps in order, including when invoked with `make -j`:

1. Creates `.env` if it does not exist, with independent random database and administrator passwords and private file permissions.
2. Builds the Moodle image from `backend/docker/Dockerfile` and the browser image from the root `Dockerfile`.
3. Starts PostgreSQL and waits for it to become healthy.
4. Installs Moodle and configures the Dokimos plugins/mobile REST service on a fresh database. An existing database is left unchanged.
5. Starts Moodle, its web proxy and the browser app, waits for their health checks, then starts cron.
6. Checks the running services and displays their addresses.

The first build and installation take longer than later starts. Open:

| Address | Purpose |
| --- | --- |
| `http://localhost:8100` | Browser app |
| `http://localhost:8080` | Moodle site and administration |
| `http://localhost:8080/local/dokimos/index.php` | Examiner/administrator workspace |

In the browser app, enter `http://localhost:8080` as the institution URL. Use the initial administrator login shown by `make credentials`. Create courses, quizzes and student accounts in Moodle before testing student flows. The browser must be on the Docker host for these localhost addresses to work.

The generated administrator email, `admin@example.invalid`, is a placeholder for local development. Set a real address through Moodle before public hosting. After recording the initial password, remove `DOKIMOS_ADMIN_PASSWORD` from `.env`; existing installations no longer require bootstrap credentials on startup. Changing that environment value does not change an already-created user's password—use Moodle's account controls.

If `.env` already exists, initialization preserves it byte for byte. A manually copied `.env.example` still needs its passwords and email filled in; the helper does not overwrite your settings.

## Daily commands

| Command | Effect |
| --- | --- |
| `make up` | Start an installed stack without building or reinstalling |
| `make stop` | Stop containers, keeping their data |
| `make down` | Remove containers/networks, retaining database and Moodle file volumes |
| `make run` | Rebuild as needed and perform the complete repeatable startup |
| `make upgrade` | Stop application services and run Moodle/plugin database migrations without deleting volumes |
| `make logs` | Follow the last 100 log lines; Ctrl-C exits the log view |
| `make status` | Show service state |
| `make health` | Check the Moodle CLI, HTTP backend route and browser app |
| `make urls` | Display running addresses |
| `make credentials` | Display bootstrap username/password values stored in `.env` |
| `make test` | Run setup/orchestration regression tests without a Docker daemon |

No Makefile target deletes persistent volumes. Do not add `-v` or `--volumes` to `docker compose down` when you need to keep accounts, exams and answers. Back up both the database and Moodle file area using [the backup guide](../backend/DEPLOYMENT.md#backup), and preserve `.env` separately in private storage.

To deliberately re-enable the mobile REST service after changing its settings, run `docker compose run --rm setup configure`. This also restores the default Dokimos site name. Ordinary `make run` and `make setup` do not perform that reset on existing sites.

## Update an existing installation

New Moodle plugin versions can add database fields or tables. `make run` preserves
an installed site's bootstrap settings and does not replace Moodle's migration
process. Before applying an update, take a verified backup of the database and
Moodle file area using [the backup guide](../backend/DEPLOYMENT.md#backup), and
keep the matching deployment revision and private `.env` configuration.

During an examination-free maintenance window, after updating the source:

```sh
make build
make upgrade
make up
make health
```

`make upgrade` stops the browser app, web proxy, Moodle and cron, then runs Moodle
migrations as `www-data`. It does not drop or replace persistent volumes. Leave
the services stopped if migration fails and inspect the error before retrying.
Restore the pre-update database and file area together if a rollback is needed;
changing the image alone does not undo a schema migration.

Use the same Compose and environment options on every command. For example,
replace these with `make COMPOSE=docker-compose build`, `make
COMPOSE=docker-compose upgrade`, and `make COMPOSE=docker-compose up` when using
the standalone Compose executable. An alternative `ENV_FILE` must also be passed
consistently.

## Configuration

Run `make init`, then edit `.env` before the first `make run` if you want to choose the administrator email/password or change ports:

```dotenv
DOKIMOS_APP_PORT=8100
DOKIMOS_APP_BIND_ADDRESS=127.0.0.1
DOKIMOS_PORT=8080
DOKIMOS_BIND_ADDRESS=127.0.0.1
DOKIMOS_WWWROOT=http://localhost:8080
```

If the Moodle port changes, update `DOKIMOS_WWWROOT` to match. Keep the same public Moodle URL after installation; follow Moodle's URL-migration procedure if moving an existing site. Localhost HTTP is allowed for development. Public institutions require trusted HTTPS, and both the browser app and Moodle must be served over HTTPS to avoid mixed-content requests.

The backend proxy explicitly permits browser institution discovery from
`http://localhost:8100` and `http://127.0.0.1:8100`. If you change
`DOKIMOS_APP_PORT` or deploy the app at a public HTTPS address, add that exact app
origin (scheme, hostname and port, without a path or trailing slash) to the
`$dokimos_browser_origin` map in [backend/docker/nginx.conf](../backend/docker/nginx.conf),
then restart the web proxy with `docker compose restart web`. For example, an app
served at `https://exams.example.org` needs this entry inside the map:

```nginx
"https://exams.example.org" $http_origin;
```

This permission applies only to Moodle's public mobile-configuration endpoint,
`/lib/ajax/service-nologin.php`. It allows POST/OPTIONS and the Content-Type
header, sends `Vary: Origin`, and does not enable cross-origin cookies. Keep an
explicit origin list; do not replace it with a wildcard. The browser app needs
this discovery response before it can show the institution's login form.
`node scripts/dokimos/verify-docker-web.mjs` checks permitted/denied preflights and
an actual `tool_mobile_get_public_config` response against the running stack.

Both web ports bind to loopback by default; PostgreSQL has no published host port. For a host Caddy proxy that preserves the public Host header and terminates HTTPS, use `DOKIMOS_ALLOW_HTTP=0`, `DOKIMOS_SSL_PROXY=1` and `DOKIMOS_REVERSE_PROXY=0`. Moodle's `reverseproxy` flag is for a proxy that sends a different internal Host. Configure trusted proxy IP handling and review rate limits before allowing a class to log in. See [production deployment](../backend/DEPLOYMENT.md#production-https-and-proxy-configuration).

For a camera-monitored browser quiz, turn off **Require screenshot-blocking secure
window (Android only)** in that quiz's Dokimos policy. Browsers report this native
capability as unavailable and cannot bypass a policy that requires it. Keep the
camera requirement enabled when monitoring is needed. Use HTTPS for public
browser access; localhost is the development exception. See
[lock and creator recovery behavior](PROCTORING.md#protected-attempt-locks-and-creator-recovery)
before configuring a real examination.

Other Makefile options:

```sh
make ENV_FILE=/private/path/dokimos.env run
make COMPOSE=docker-compose run
make DOCKER="sudo docker" run
make WAIT_TIMEOUT=300 up
```

`COMPOSE=docker-compose` supports the standalone Compose executable. `DOCKER="sudo docker"` is for Linux hosts whose Docker engine requires elevated access. With an alternative `ENV_FILE`, repeat that option on later commands. Inside the checkout, settings filenames must be `.env`, `.env.*` or end in `.env`, so the Docker build excludes them; `.env.example` is reserved as the public template. Arbitrary settings filenames are supported outside the checkout. Exports from your shell override values in the environment file.

The browser service uses the `browser` Compose profile. Existing backend-only Compose commands continue to work without it. Equivalent first-run commands after filling in `.env` are:

```sh
docker compose --profile browser build moodle
docker compose --profile browser build app
docker compose up -d --wait db
docker compose run --rm setup
docker compose --profile browser up -d --wait moodle web app
docker compose up -d cron
```

## Browser image alone

If a Moodle server already exists, the root Dockerfile can run the browser preview separately:

```sh
docker build -t dokimos-app .
docker run --rm -p 127.0.0.1:8100:8080 dokimos-app
```

Enter the existing institution's reachable HTTPS Moodle URL in the app. A remote backend also needs to permit the browser's web-service requests. This image serves only the browser app; the full-stack Makefile supplies Moodle and the database.

## Troubleshooting

- **Docker is not running:** start Docker Desktop or your Docker engine and retry. On Colima hosts, start Colima first. The Makefile does not start or install a Docker VM automatically.
- **Docker Compose is unavailable:** install the Compose plugin or use `COMPOSE=docker-compose` if the standalone command is installed.
- **First build is killed or runs out of memory:** increase Docker VM memory, then retry `make run`. Completed image layers are reused.
- **An existing installation is unhealthy:** inspect `make logs`. Startup preserves installed settings and does not silently repair or replace an existing database.
- **Installation finished but its initial configuration was interrupted:** inspect the logs, then run `docker compose run --rm setup configure` to explicitly enable the mobile service. Use Moodle's upgrade commands for schema/plugin upgrades; setup does not overwrite or reinstall existing tables.
- **A port is already in use:** change the port in `.env`, update the Moodle URL if necessary, and restart with `make up`.
- **Browser says no native protections:** use the Android app for protected examinations. This is an intentional capability check.
