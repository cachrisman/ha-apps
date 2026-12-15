#!/usr/bin/env bash
# Home Assistant add-on entrypoint: map add-on options -> env vars, then start the app.
set -e

# bashio::* are shell functions defined in this file, not standalone commands —
# the Dockerfile only installs it, so it must be sourced here to actually use it.
source /usr/lib/bashio/bashio.sh

export UNIFI_HOST="$(bashio::config 'unifi_host')"
export UNIFI_USERNAME="$(bashio::config 'unifi_username')"
export UNIFI_PASSWORD="$(bashio::config 'unifi_password')"
export UNIFI_SITE="$(bashio::config 'unifi_site')"
export ADMIN_PASSWORD="$(bashio::config 'admin_password')"
export SESSION_SECRET="$(bashio::config 'session_secret')"
export DEBUG_LEASE_MINUTES="$(bashio::config 'debug_lease_minutes')"
export HA_WEBHOOK_URL="$(bashio::config 'ha_webhook_url')"

# kids.json lives in /config (HA config share) so it survives add-on updates and is
# editable from the File editor. SQLite persists in the add-on's own /data volume.
export KIDS_FILE="/config/kinder-portal/kids.json"
export DATA_DIR="/data"
export PORT="3000"

mkdir -p /config/kinder-portal /data
if [ ! -f "$KIDS_FILE" ]; then
  bashio::log.warning "No kids.json at ${KIDS_FILE} — seeding from example. Edit it (MACs + numbers), then restart."
  cp /kids.json.example "$KIDS_FILE" || true
fi

exec node /app/server.js
