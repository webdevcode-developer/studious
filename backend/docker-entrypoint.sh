#!/bin/sh
# Render injects $PORT; make Apache listen on it (defaults to 80 locally).
set -e
PORT="${PORT:-80}"
sed -ri "s/^Listen 80$/Listen ${PORT}/" /etc/apache2/ports.conf
sed -ri "s/<VirtualHost \*:80>/<VirtualHost *:${PORT}>/" /etc/apache2/sites-available/000-default.conf
# Background AI worker, restarted if it exits. Set RUN_WORKER=false if you run it elsewhere.
if [ "${RUN_WORKER:-true}" = "true" ]; then
  ( while true; do
      sleep 5
      runuser -u www-data -- php /var/www/html/worker.php || true
    done ) &
fi
exec apache2-foreground
