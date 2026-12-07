#!/bin/sh
set -eu
mkdir -p /var/www/moodledata
chown www-data:www-data /var/www/moodledata
if [ "$1" = "setup" ]; then
    exec su -s /bin/sh www-data -c 'sh /opt/dokimos/setup.sh'
fi
if [ "$1" = "configure" ]; then
    exec su -s /bin/sh www-data -c 'php /opt/dokimos/configure.php'
fi
if [ "$1" = "upgrade" ]; then
    exec su -s /bin/sh www-data -c 'php /var/www/html/admin/cli/upgrade.php --non-interactive'
fi
if [ "$1" = "cron" ]; then
    trap 'exit 0' TERM INT
    while true; do
        su -s /bin/sh www-data -c 'php /var/www/html/admin/cli/cron.php'
        sleep 60 &
        wait $!
    done
fi
exec docker-php-entrypoint "$@"
