+++
uid = "01a279a0-006f-732a-ad24-149c7a9ae0b9"
key = "HA-002"
title = "Move Kinder Portal into ha-apps and drop the token-bearing repository"
status = "in-progress"
kind = "code"
source = "human"
created = 2026-12-15
updated = 2026-12-15
touched = 2026-12-15
tags = ["kinder_portal"]

[[acceptance]]
id = "AC-1"
text = "kinder_portal/ in ha-apps contains no family data: no kids' names, tablet MACs or real phone numbers"
owner = "agent"
phase = "pre-review"
state = "met"
added_at = 2026-12-15
evidence_kind = "commit"
evidence = "bb61e30"
met_at = 2026-12-15
met_ts = "2026-12-15T13:14:40+01:00"
met_by = "claude-code"
met_commit = "bb61e30054fc525d84b55efc0f73bd2b26fb9170"

[[acceptance]]
id = "AC-2"
text = "Kinder Portal runs from ha-apps with the old options: the portal answers on host port 80 and the admin panel loads through Ingress"
owner = "agent"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-3"
text = "The old app is uninstalled and the token-bearing kinder-portal repository is removed from Home Assistant"
owner = "agent"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-4"
text = "The old GitHub token used in the kinder-portal repository URL is revoked"
owner = "operator"
phase = "pre-review"
state = "open"
added_at = 2026-12-15

[[acceptance]]
id = "AC-5"
text = "A kid's tablet on Kinder-WiFi gets the portal and is let through after a correct answer"
owner = "operator"
phase = "post-deploy"
state = "open"
added_at = 2026-12-15

[[sessions]]
host = "claude-code"
ref = "20261215-131500-direct-bb61e30"
model_family = "claude"
started = 2026-12-15
role = "author"
started_at = "2026-12-15T12:14:34+00:00"
orchestrator = "f8de704a-180e-4e73-a043-2b7060ea0349"
+++

## Intent

Install Kinder Portal from the public ha-apps repository instead of its private `cachrisman/kinder-portal` repository, which Home Assistant could only read through a GitHub token embedded in the repository URL. That token sits in Home Assistant's config and backups and showed up in tool output.

## Approach (operator's choices, 2026-12-15)

- **Scrubbed copy.** The private repo holds the kids' names, their tablet MACs and both parents' phone numbers in `kids.json.example` (built into the image) and in about nine design and history docs. Only the runtime files move: `Dockerfile`, `config.yaml`, `run.sh`, `app/`, `translations/`, `.dockerignore`, plus a made-up `kids.json.example` and a new short README. The private repo keeps the docs and history and stops being a Home Assistant repository.
- **Start fresh.** The new app gets a new slug, so its `/data` (`portal.db`: attempts, keystrokes, dashboard settings) starts empty. `kids.json` in `/config/kinder-portal/` carries over untouched.

## Cutover

1. Install `cf08bb7d_kinder_portal` and copy the old app's options.
2. Stop the old app (it holds host port 80), start the new one, and check the portal answers on port 80 and the admin panel works through Ingress.
3. Uninstall the old app and remove the `927d1334` repository from Home Assistant.
4. The operator revokes the old GitHub token.

No Home Assistant config references the old app's hostname. The `Kinder Portal Webhook` automation is triggered by the portal, so it is unaffected.

AC-1 check (2026-12-15): `git grep` at bb61e30 over `kinder_portal/` for the kids' names, both parents' numbers, the surname and the three real tablet MACs finds nothing.


## Switch to the ha-apps app (2026-12-15)

- `cf08bb7d_kinder_portal` 1.0.10 is installed from ha-apps. It has the old app's options copied over unchanged (UniFi host and credentials, admin password, session secret, debug lease, webhook URL), plus boot auto, watchdog on and auto-update on.
- At 15:07 the old `927d1334_kinder_portal` was stopped and the new app started. The old app is set to boot manual with the watchdog off, so it cannot take port 80 back on a reboot. It is still installed, and its repository is still registered, until the operator approves the uninstall (AC-3).
- New app log: `Loaded kids.json from /config/kinder-portal/kids.json (4 kids)`, `SQLite ready at /data/portal.db`, `Kinder portal listening on :3000`. Attempt history starts empty, as agreed.
- Through Ingress, `/admin` returns 302 to `/api/hassio_ingress/<token>/admin/login`. On the container port, `/admin/login` returns 200, the Admin login page. The app's network map is `3000/tcp -> 80`.
- AC-2 is still open. The agent could not reach host port 80 from the LAN: the sandbox blocks LAN connections, and running outside it was refused. It needs one look at `http://<HA IP>/admin/login` from a LAN device, or the tablet check in AC-5.
- The new app's Ingress panel is not yet shown in the sidebar (`ingress_panel: false`; the old one was true). ha-mcp cannot set that flag, so it is a toggle on the app's Info page.
