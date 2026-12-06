#!/usr/bin/env bash
set -euo pipefail
umask 077
destination=${1:?Usage: backend/docker/backup.sh OUTPUT_DIRECTORY}
mkdir -p "$destination"
chmod 700 "$destination"
for filename in database.dump moodledata.tar.gz SHA256SUMS.txt; do
    if [ -e "$destination/$filename" ]; then
        printf 'Refusing to overwrite an existing backup: %s\n' "$destination/$filename" >&2
        exit 1
    fi
done
maintenance_was_enabled=$(docker compose exec -T --user www-data moodle php -r 'define("CLI_SCRIPT", true); require("config.php"); echo (int)(!empty($CFG->maintenance_enabled) || file_exists($CFG->dataroot . "/climaintenance.html"));')
cron_was_running=$(docker compose ps --status running --services cron)
maintenance_changed=0
restore_service() {
    backup_status=$?
    if [ "$maintenance_changed" = 1 ]; then
        docker compose exec -T --user www-data moodle php admin/cli/maintenance.php --disable || backup_status=1
    fi
    if [ "$cron_was_running" = cron ]; then
        docker compose start cron || backup_status=1
    fi
    exit "$backup_status"
}
trap restore_service EXIT
if [ "$maintenance_was_enabled" = 0 ]; then
    docker compose exec -T --user www-data moodle php admin/cli/maintenance.php --enable
    maintenance_changed=1
fi
docker compose stop cron
docker compose exec -T db sh -c 'exec pg_dump --format=custom -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$destination/database.dump.partial"
docker compose exec -T moodle tar -C /var/www/moodledata -czf - . > "$destination/moodledata.tar.gz.partial"
mv "$destination/database.dump.partial" "$destination/database.dump"
mv "$destination/moodledata.tar.gz.partial" "$destination/moodledata.tar.gz"
(cd "$destination" && sha256sum database.dump moodledata.tar.gz > SHA256SUMS.txt)
printf 'Database and Moodle files backed up to %s\n' "$destination"
