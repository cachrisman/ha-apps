# WhatsApp MCP

Wraps `ghcr.io/sealjay/mcp-whatsapp:0.9.0`, an unofficial WhatsApp client (whatsmeow, linked-device login), as a Home Assistant app. No ports are published. The Cloudflared app reaches it on port 8766 at the app's hostname, which is `<repo-id>-whatsapp-mcp` when installed from this repository (shown on the app's Info page) and was `local-whatsapp-mcp` as a local app.

## Options
- `mcp_token`: 32+ characters, letters, digits, `_` or `-`. The upstream server checks it as a bearer token.
- `path_secret`: same rules, different value. The Claude connector URL is `https://<host>/<path_secret>/mcp`; nginx adds the bearer token for that path only. Every other path returns 404.
- `read_only` (default on): no sending, reacting, marking read, presence or account changes.
- `pair_phone`: your number in international format, e.g. `+491701234567`. If set, the log shows a pairing code instead of a QR code.
- `force_repair`: deletes the session on the next start so you can pair again. Turn it off afterwards.
- `debug`: verbose upstream logs.

## Pairing
Start the app and open its Log tab. Enter the code (or scan the QR code) under WhatsApp > Linked devices. The session lives in `/data/store`, so restarts keep it. If WhatsApp ends the session, turn on `force_repair`, restart, pair, then turn it off.

## Outages
`run.sh` waits for DNS before pairing and before each start, and restarts the upstream server with backoff (5 s doubling to 5 min) whenever it exits, so a network outage no longer leaves the app stopped. Only an nginx exit stops the app, which hands the restart to the Supervisor watchdog.

## Risks
Unofficial client: WhatsApp can rate-limit or ban accounts that misbehave (upstream caps sends at 30 an hour). Messages are untrusted text that can try to steer Claude, so keep `read_only` on unless you need sending.
