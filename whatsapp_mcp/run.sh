#!/bin/bash
set -euo pipefail

OPTS=/data/options.json
STORE=/data/store
DB="$STORE/whatsapp.db"
NGINX_CONF=/tmp/nginx.conf

log() { echo "[whatsapp-mcp] $*"; }

# Stopping the app takes down nginx, the supervisor subshell and whatsapp-mcp.
trap 'trap - TERM INT; kill 0; exit 0' TERM INT

# Block until web.whatsapp.com resolves, backing off 5s doubling to a 300s cap.
wait_for_dns() {
  local delay=5 waited=0
  until getent hosts web.whatsapp.com >/dev/null 2>&1; do
    if (( ! waited )); then
      log "Waiting for DNS for web.whatsapp.com"
    fi
    waited=1
    log "DNS for web.whatsapp.com not resolving; retrying in ${delay}s"
    sleep "$delay"
    delay=$(( delay * 2 > 300 ? 300 : delay * 2 ))
  done
  if (( waited )); then
    log "DNS for web.whatsapp.com resolved"
  fi
}

# Read an option as a string; a missing key or null becomes empty.
opt() { jq -r --arg k "$1" '.[$k] // empty | tostring' "$OPTS"; }

mcp_token=$(opt mcp_token)
path_secret=$(opt path_secret)
read_only=$(opt read_only)
pair_phone=$(opt pair_phone)
force_repair=$(opt force_repair)
debug=$(opt debug)

# Fail with a message naming the option and rule, never the value.
require_secret() {
  if [[ ! "$2" =~ ^[A-Za-z0-9_-]{32,}$ ]]; then
    log "option '$1' must be at least 32 characters of A-Z a-z 0-9 _ -"
    exit 1
  fi
}
require_secret mcp_token "$mcp_token"
require_secret path_secret "$path_secret"
if [[ "$mcp_token" == "$path_secret" ]]; then
  log "options 'mcp_token' and 'path_secret' must be different"
  exit 1
fi

mkdir -p "$STORE"
flags=(-store "$STORE")
[[ "$debug" == "true" ]] && flags+=(-debug)

if [[ "$force_repair" == "true" ]]; then
  log "WARNING: force_repair removes the WhatsApp session. Turn it off after pairing."
  rm -f "$DB" "$DB-wal" "$DB-shm"
fi

if [[ ! -e "$DB" ]]; then
  wait_for_dns
  if [[ -n "$pair_phone" ]]; then
    log "On your phone: WhatsApp > Linked devices > Link a device > Link with phone number instead."
    log "Then type the pairing code shown below."
    whatsapp-mcp "${flags[@]}" login -phone "+${pair_phone#+}"
  else
    log "Scan the QR code below: WhatsApp > Linked devices > Link a device."
    whatsapp-mcp "${flags[@]}" login
  fi
fi

# Both values are restricted to A-Z a-z 0-9 _ -, so | is a safe sed delimiter.
sed -e "s|__PATH_SECRET__|$path_secret|g" -e "s|__MCP_TOKEN__|$mcp_token|g" \
  /etc/nginx/whatsapp.conf.tpl > "$NGINX_CONF"
chmod 600 "$NGINX_CONF"
nginx -t -q -c "$NGINX_CONF"

export WHATSAPP_MCP_TOKEN="$mcp_token"
serve=(serve -addr 127.0.0.1:8765 -allow-remote)
[[ "$read_only" == "true" ]] && serve+=(-read-only)

nginx -c "$NGINX_CONF" &
nginx_pid=$!

# whatsapp-mcp exits when its first connect fails (e.g. during a DNS outage), so
# restart it forever with backoff instead of letting the Supervisor give up.
supervise_mcp() {
  local backoff=5 started status
  while true; do
    wait_for_dns
    log "Starting (read_only=${read_only:-false})"
    started=$SECONDS
    status=0
    whatsapp-mcp "${flags[@]}" "${serve[@]}" || status=$?
    if (( SECONDS - started >= 600 )); then
      backoff=5
    fi
    log "whatsapp-mcp exited with status $status; restarting in ${backoff}s"
    sleep "$backoff"
    backoff=$(( backoff * 2 > 300 ? 300 : backoff * 2 ))
  done
}
supervise_mcp &
supervisor_pid=$!

# Only a real nginx crash (or the supervisor dying) stops the app.
wait -n "$nginx_pid" "$supervisor_pid" || true
if kill -0 "$nginx_pid" 2>/dev/null; then
  log "supervisor exited; stopping"
else
  log "nginx exited; stopping"
fi
exit 1
