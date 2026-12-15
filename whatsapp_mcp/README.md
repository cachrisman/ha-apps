# WhatsApp MCP

Wraps `ghcr.io/sealjay/mcp-whatsapp:0.9.0`, an unofficial WhatsApp client (whatsmeow, linked-device login), as a Home Assistant app. No ports are published. The Cloudflared app reaches it on port 8766 at the app's hostname, which is `<repo-id>-whatsapp-mcp` when installed from this repository (shown on the app's Info page) and was `local-whatsapp-mcp` as a local app.

## Options
- `mcp_token`: 32+ characters, letters, digits, `_` or `-`. The upstream server checks it as a bearer token.
- `path_secret`: same rules, different value. The Claude connector URL is `https://<host>/<path_secret>/mcp`; nginx adds the bearer token for that path only. Every other path returns 404.
- `read_only` (default on): no sending, reacting, marking read, presence or account changes.
- `force_repair`: only for deliberately unlinking and re-pairing. It deletes the session on every start while on, so turn it off again once paired.
- `debug`: verbose upstream logs.

## Pairing
Open the app in Home Assistant (Settings > Apps > WhatsApp MCP > Open Web UI, or the sidebar panel if enabled). Scan the QR code under WhatsApp > Linked devices > Link a device, or use the phone-number form on the same page. A session lasts about 160 s. Phone-number codes sometimes fail on WhatsApp's passkey step, so prefer the QR. An expired or failed attempt leaves the app waiting for pairing, but a plain browser reload does not start a new session, because the page has auto-refreshed to `/pair?auto=1`. Click **Start a new pairing session** on the page, or open the Web UI again from Home Assistant. While WhatsApp can't be reached, the Web UI shows a waiting page that reloads itself every 10 s until the app is up.

The pairing page itself is only reachable through Home Assistant Ingress. While the app is unpaired, though, the MCP endpoint's `pairing_status` tool also exposes the QR, so during pairing the connector URL (the secret path, plus the Cloudflare rule limiting it to Anthropic's IPs) is the boundary: pair promptly and keep the URL secret. The session lives in `/data/store`, so restarts and updates keep it.

## Outages
`run.sh` waits for DNS before each start, and restarts the upstream server with backoff (5 s doubling to 5 min) whenever it exits, so a network outage no longer leaves the app stopped. Only an nginx exit stops the app, which hands the restart to the Supervisor watchdog.

## Risks
Unofficial client: WhatsApp can rate-limit or ban accounts that misbehave (upstream caps sends at 30 an hour). Messages are untrusted text that can try to steer Claude, so keep `read_only` on unless you need sending.
