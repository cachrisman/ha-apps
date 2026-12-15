# Kinder Portal

A captive portal for a UniFi guest network. Before a child's tablet gets internet access, the child enters a parent's phone number. The challenge adapts to the child's level (1 copy, 2 partial recall, 3 full recall), every attempt is logged to SQLite, and each child works through their own curriculum.

## Install

1. Add this repository to Home Assistant and install **Kinder Portal** from the app store.
2. Fill in the Configuration tab: UniFi host, a local UniFi admin username and password, the portal's own admin password, and a long random session secret. `ha_webhook_url` is optional (see below).
3. Start the app. On first start it seeds `/config/kinder-portal/kids.json` from `kids.json.example`. Edit it with each tablet's MAC and the real phone numbers, then restart.
4. Do the one-time UniFi setup below.
5. Manage kids from the **Kinder Portal** panel in the sidebar, or at `http://<HA IP>/admin`.

## kids.json

Keyed by tablet MAC. Each kid has a `level`, an `accentColor`, a getting-started window (`getting_started`, `getting_started_start`, `getting_started_days`) and a `curriculum` list. The active challenge is the one with the latest `active_from` that is on or before today. Non-digits in an `answer` are ignored, so `+49 176 1234567` and `01761234567` both match.

Turn off MAC randomisation on each tablet for the portal network and for every other SSID it might join.

## UniFi setup (manual, one time)

1. Create a guest SSID with guest isolation on.
2. Enable a guest portal on it and set **External Portal Server** to the Home Assistant host's bare LAN IP. That field takes no scheme and no port and always targets port 80, which is why this app publishes port 80.
3. Set the guest session length to 8 hours (the portal authorises a device for 480 minutes).
4. Optionally add a block-mode MAC filter for the tablets on every other SSID, so they can only join the portal network.

## Admin

The dashboard shows each kid's active challenge, getting-started status and recent sessions, with analytics per kid. **Test [name]'s flow** previews a kid's screen without touching UniFi. **Debug mode** grants short leases (`debug_lease_minutes`) for testing on a real tablet.

When a kid meets all four advancement signals, the portal POSTs `{ "kid": "<id>", "signal": "ready_to_advance" }` to `ha_webhook_url` (a Home Assistant webhook trigger URL). `POST /api/revoke-all` revokes every authorised tablet, for example from a nightly automation.

## Data

- `kids.json` lives in `/config/kinder-portal/`, so it survives updates and reinstalls and can be edited with the File editor.
- Attempt history, keystrokes and dashboard settings live in the app's own `/data` (`portal.db`), which is kept across updates but not across an uninstall.
