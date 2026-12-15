+++
uid = "01a2798f-35fe-7707-8b95-b6426f57fe4e"
key = "HA-001"
title = "Pair the WhatsApp app from an Ingress page instead of the log"
status = "review"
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
state = "met"
added_at = 2026-12-15
evidence_kind = "query"
evidence = "2026-12-15 14:08 UTC: ha_manage_app proxy GET /pair on tunnel port 8766 -> nginx 404; GET https://whatsapp.chrisman.io/pair from a non-Anthropic IP -> 403 (Cloudflare rule); Ingress GET /pair -> 200 pairing page with /api/hassio_ingress/<token>/pair/reset form action"
met_at = 2026-12-15
met_ts = "2026-12-15T15:09:39+01:00"
met_by = "claude-code"
met_commit = "fa730cfc6e0a123fb1c1c93f8c355353691eeb20"

[[acceptance]]
id = "AC-3"
text = "A pairing attempt that expires or fails leaves the app waiting for pairing, with no force_repair needed to try again"
owner = "agent"
phase = "pre-review"
state = "met"
added_at = 2026-12-15
evidence_kind = "commit"
evidence = "e6b26ea"
met_at = 2026-12-15
met_ts = "2026-12-15T15:09:39+01:00"
met_by = "claude-code"
met_commit = "fa730cfc6e0a123fb1c1c93f8c355353691eeb20"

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
state = "met"
added_at = 2026-12-15
evidence_kind = "commit"
evidence = "e6b26ea"
met_at = 2026-12-15
met_ts = "2026-12-15T15:09:39+01:00"
met_by = "claude-code"
met_commit = "fa730cfc6e0a123fb1c1c93f8c355353691eeb20"

[[sessions]]
host = "claude-code"
ref = "b60086b3-ee30-4655-924c-0489a7733f78"
model_family = "claude"
started = 2026-12-15
role = "author"
started_at = "2026-12-15T12:03:56+00:00"
orchestrator = "f8de704a-180e-4e73-a043-2b7060ea0349"

[[sessions]]
host = "claude-code"
ref = "e8d71fa2-5804-438b-8b55-a96087bbdd0a"
model_family = "claude"
started = 2026-12-15
role = "author"
started_at = "2026-12-15T12:18:11+00:00"
orchestrator = "f8de704a-180e-4e73-a043-2b7060ea0349"

[[sessions]]
host = "claude-code"
ref = "20261215-132600-direct-e6b26ea"
model_family = "claude"
started = 2026-12-15
role = "author"
started_at = "2026-12-15T12:28:27+00:00"
orchestrator = "f8de704a-180e-4e73-a043-2b7060ea0349"

[[reviews]]
run_id = "b3f6be1e-0138-4839-bdc3-99674b0d67c1"
model_family = "codex"
verdict = "fail"
reviewed_commit = "ba7461a46c225d555cc786c178fe99eddb1c3929"
reviewed_paths = ["whatsapp_mcp/run.sh", "whatsapp_mcp/nginx.conf.tpl", "whatsapp_mcp/config.yaml", "whatsapp_mcp/README.md"]
recorded_at = "2026-12-15T12:17:26+00:00"

[[reviews]]
run_id = "7c9989ca-fa6b-4c80-83b0-7dcbf541df79"
model_family = "codex"
verdict = "fail"
reviewed_commit = "bb61e30054fc525d84b55efc0f73bd2b26fb9170"
reviewed_paths = ["whatsapp_mcp/run.sh", "whatsapp_mcp/nginx.conf.tpl", "whatsapp_mcp/config.yaml", "whatsapp_mcp/README.md"]
recorded_at = "2026-12-15T12:22:41+00:00"

[[reviews]]
run_id = "960ad49c-2e15-4813-939b-8661d7d15bc8"
model_family = "codex"
verdict = "fail"
reviewed_commit = "bb61e30054fc525d84b55efc0f73bd2b26fb9170"
reviewed_paths = ["whatsapp_mcp/run.sh", "whatsapp_mcp/nginx.conf.tpl", "whatsapp_mcp/config.yaml", "whatsapp_mcp/README.md"]
recorded_at = "2026-12-15T12:26:07+00:00"

[[reviews]]
run_id = "42d56ec3-f0cf-4faf-813a-90f34db05041"
model_family = "codex"
verdict = "pass"
reviewed_commit = "e6b26ea"
reviewed_paths = ["whatsapp_mcp/run.sh", "whatsapp_mcp/nginx.conf.tpl", "whatsapp_mcp/config.yaml", "whatsapp_mcp/README.md"]
recorded_at = "2026-12-15T12:28:34+00:00"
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


## Verification (2026-12-15)

- The app updated to 0.9.0-3 in place. Its log shows "Successfully authenticated" and "Connected to WhatsApp" with no new pairing, so the existing session survived the update (AC-4 is still the operator's to sign off).
- **Open Web UI:** the operator opened it and saw "Already paired" with a Force re-pair button.
  - Fetched through Ingress, `/pair` returns 200, and the reset form posts to `/api/hassio_ingress/<token>/pair/reset`, so the prefix rewrite works.
- **AC-2:** pairing is not reachable outside Ingress.
  - `/pair` on the tunnel port 8766 returns nginx 404.
  - The public `https://whatsapp.chrisman.io/pair` returns 403 from a non-Anthropic IP: the Cloudflare rule refuses before the origin.
  - From an allowlisted IP the tunnel would reach port 8766, which returns 404. The AC's "404" therefore holds at the origin, and the edge answers 403 first.
- **AC-3:** met on the reviewed code (e6b26ea, codex pass 42d56ec3), not by a live expiry test, which would have meant unlinking the working session.
  - run.sh no longer runs a login step that exits on failure.
  - The daemon stays up and waits for pairing.
  - "Start a new pairing session" on /pair starts a new attempt without force_repair.
