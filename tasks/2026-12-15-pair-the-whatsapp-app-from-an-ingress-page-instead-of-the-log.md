+++
uid = "01a2798f-35fe-7707-8b95-b6426f57fe4e"
key = "HA-001"
title = "Pair the WhatsApp app from an Ingress page instead of the log"
status = "backlog"
kind = "code"
source = "human"
created = 2026-12-15
updated = 2026-12-15
touched = 2026-12-15
tags = ["whatsapp_mcp", "pairing"]
priority = 3

[[acceptance]]
id = "AC-1"
text = "The app has an Open Web UI button in Home Assistant that shows a live QR code which WhatsApp scans successfully"
owner = "operator"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-2"
text = "The pairing page is reachable only through Home Assistant Ingress; https://whatsapp.chrisman.io returns 404 for any pairing path"
owner = "agent"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-3"
text = "A pairing attempt that expires or fails leaves the app waiting for pairing, with no force_repair needed to try again"
owner = "agent"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-4"
text = "Updating the installed app to the new version keeps the existing WhatsApp session (no re-pair)"
owner = "operator"
phase = "post-deploy"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-5"
text = "whatsapp_mcp/README.md describes the new pairing flow and drops the Log-tab QR and phone-code instructions that no longer apply"
owner = "agent"
phase = "pre-review"
state = "open"
added_at = 2026-12-15
+++

## Intent

Make pairing the WhatsApp MCP app (`whatsapp_mcp/`) work from Home Assistant without reading a QR code out of the log or racing a phone code.

## What went wrong on 2026-12-15

Moving to the repo app (`cf08bb7d_whatsapp_mcp`) needed a fresh pairing, which took about 25 minutes:

- **Phone-number codes failed.** Each code lasts about 100 seconds, and linking failed at random on WhatsApp's passkey step. The log showed `Failed to handle code pair notification: missing <link_code_pairing_wrapped_primary_ephemeral_pub> element` each time, and the phone showed "Couldn't link device". This is whatsmeow #1188 / #1233. Its maintainer closed #1233 saying the logged error alone breaks nothing, and the reporter found pairing only worked after many retries. Upstream mcp-whatsapp v0.10.0 (2026-12-15) bumps whatsmeow but doesn't mention a fix.
- **The QR code in the HA Log tab can't be scanned.** The log viewer's line spacing breaks the half-block characters apart. Pasting the same text into VS Code made it scannable, and that's how pairing finally worked.
- **An unfinished pairing leaves the app unpaired.** `run.sh` decides whether to pair by checking that `/data/store/whatsapp.db` exists. An expired or failed `login` leaves that file behind, so the next start skips pairing and runs `serve` unpaired. The only way out was `force_repair`, which then has to be switched off by hand right after pairing, or the next restart wipes the session.

## Proposed fix

- Serve the upstream pairing page through HA Ingress. `whatsapp-mcp serve` already serves a live, self-refreshing QR at `http://127.0.0.1:8765/pair` while unpaired. Add `ingress: true` with an ingress port in `config.yaml`, and an nginx server on that port that accepts only the Supervisor ingress proxy (172.30.32.2) and proxies to the `/pair` page. That gives an "Open Web UI" button with a QR to scan from any screen. The public tunnel path must not expose `/pair`.
- Drop the separate `login` step from `run.sh` and let `serve` wait for pairing through that page. That removes the file-exists check and with it the stale-session trap. Keep `force_repair` for deliberately wiping a session.
- Decide whether `pair_phone` stays. If the upstream `/pair` page offers phone-code linking, point at it; otherwise document QR as the supported way and drop the option.
- Check the upstream `/pair` route behaves behind a path prefix (Ingress serves it under `/api/hassio_ingress/<token>/`): asset and polling URLs must be relative.
- Bump `version` so Home Assistant offers the update. Updating keeps `/data`, so the current pairing survives.

## Notes

- Upstream image: `ghcr.io/sealjay/mcp-whatsapp:0.9.0`. Moving to 0.10.0 is a separate decision (new options such as `-allowed-chats`), not part of this task.
- Pairing lessons are also in the operator's memory note for this setup.
