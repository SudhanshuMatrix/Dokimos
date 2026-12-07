#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
set -eu

if php /opt/dokimos/install.php --check; then
    printf '%s\n' 'Moodle is already installed; existing site settings are unchanged.'
    exit 0
else
    status=$?
fi

# An unavailable database is not an empty database. Do not attempt installation
# after a failed check, or conceal that failure behind a successful later command.
if [ "$status" -ne 1 ]; then
    exit "$status"
fi

php /opt/dokimos/install.php
php /opt/dokimos/configure.php
