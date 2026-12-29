#!/bin/sh
# Runs the container's command as the unprivileged cradle user. It starts as root only to hand
# cradle the volumes it writes to and, in the enricher service, the Docker socket's group.
set -e

if [ "$(id -u)" = 0 ]; then
    for dir in /app/static /media; do
        if [ -d "$dir" ]; then
            find "$dir" ! -user cradle -exec chown -h cradle:cradle {} +
        fi
    done

    groups=--clear-groups
    if [ -S /var/run/docker.sock ]; then
        groups="--groups=$(stat -c %g /var/run/docker.sock)"
    fi

    export HOME=/home/cradle
    exec setpriv --reuid=cradle --regid=cradle "$groups" "$@"
fi

exec "$@"
