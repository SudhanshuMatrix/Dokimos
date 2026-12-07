#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Initialize local Docker settings without reading or replacing an existing file.
set -eu

if [ "$#" -gt 1 ] || [ "${1-.env}" = "" ]; then
    printf '%s\n' 'Usage: sh scripts/dokimos/docker-env.sh [ENV_FILE]' >&2
    exit 2
fi

env_file=${1-.env}
# Prefix relative paths so utilities never interpret a filename as an option.
case "$env_file" in
    /*) ;;
    *) env_file=./$env_file ;;
esac

# Treat symlinks, including dangling ones, as existing user-owned settings.
# In particular, never source/evaluate dotenv contents or regenerate credentials.
if [ -e "$env_file" ] || [ -L "$env_file" ]; then
    exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
    printf '%s\n' 'OpenSSL is required to create local Docker credentials. Install openssl and retry.' >&2
    exit 1
fi

env_directory=$(dirname "$env_file")
if [ ! -d "$env_directory" ]; then
    printf 'Environment file directory does not exist: %s\n' "$env_directory" >&2
    exit 1
fi

umask 077
temporary_directory=
cleanup() {
    if [ -n "$temporary_directory" ]; then
        rm -f "$temporary_directory/settings"
        rmdir "$temporary_directory"
    fi
}
trap cleanup 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# mkdir is atomic and portable. A private directory prevents anyone from
# replacing the temporary file before it is published as a hard link.
attempt=0
while [ "$attempt" -lt 50 ]; do
    candidate=$env_directory/.dokimos-env-$$-$attempt
    if mkdir "$candidate" 2>/dev/null; then
        temporary_directory=$candidate
        break
    fi
    attempt=$((attempt + 1))
done
if [ -z "$temporary_directory" ]; then
    printf 'Cannot create temporary credentials in: %s\n' "$env_directory" >&2
    exit 1
fi

if database_password=$(openssl rand -hex 24); then
    :
else
    status=$?
    printf '%s\n' 'OpenSSL failed to generate the database password.' >&2
    exit "$status"
fi
if admin_token=$(openssl rand -hex 24); then
    :
else
    status=$?
    printf '%s\n' 'OpenSSL failed to generate the administrator password.' >&2
    exit "$status"
fi

# Hex tokens are safe as unquoted Compose dotenv values. Fail closed if a broken
# OpenSSL installation returns anything except the requested random bytes.
case "$database_password$admin_token" in
    *[!0-9a-f]*|'')
        printf '%s\n' 'OpenSSL returned an invalid random token.' >&2
        exit 1
        ;;
esac
if [ "${#database_password}" -ne 48 ] || [ "${#admin_token}" -ne 48 ]; then
    printf '%s\n' 'OpenSSL returned an invalid random token length.' >&2
    exit 1
fi

# The fixed prefix supplies Moodle's upper/lower/digit/special-character policy;
# the independently generated 192-bit token supplies the administrator entropy.
admin_password=Dk9!$admin_token
if awk -v database_password="$database_password" -v admin_password="$admin_password" '
    /^POSTGRES_PASSWORD=/ { print "POSTGRES_PASSWORD=" database_password; database++; next }
    /^DOKIMOS_ADMIN_PASSWORD=/ { print "DOKIMOS_ADMIN_PASSWORD=" admin_password; admin++; next }
    /^DOKIMOS_ADMIN_EMAIL=/ { print "DOKIMOS_ADMIN_EMAIL=admin@example.invalid"; email++; next }
    { print }
    END { if (database != 1 || admin != 1 || email != 1) exit 1 }
' .env.example > "$temporary_directory/settings"; then
    :
else
    status=$?
    printf '%s\n' 'Cannot populate .env.example; expected exactly one database password, administrator password and administrator email setting.' >&2
    exit "$status"
fi

# POSIX link creates precisely this directory entry and never replaces one.
# Unlike ln, it also cannot put the file inside a concurrently created directory.
if link "$temporary_directory/settings" "$env_file" 2>/dev/null; then
    exit 0
fi
if [ -e "$env_file" ] || [ -L "$env_file" ]; then
    # Another initializer won the race. Keep its complete file and credentials.
    exit 0
fi
printf 'Cannot create environment file: %s\n' "$env_file" >&2
exit 1
