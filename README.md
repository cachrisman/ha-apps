# ha-apps

Home Assistant app repository for my own apps.

## Install

Settings > Apps > App store > ⋮ > Repositories, add `https://github.com/cachrisman/ha-apps`, then install the app from the store.

## Apps

- [whatsapp_mcp](whatsapp_mcp/README.md): WhatsApp MCP server for Claude, reached through the Cloudflared app.
- [kinder_portal](kinder_portal/README.md): UniFi captive portal that has kids enter a parent's phone number before their tablet gets internet.

## Releasing a change

1. Change the app's files and bump `version` in its `config.yaml`. Home Assistant only offers an update when the version changes.
2. Commit and push to `main`.
3. In Home Assistant, App store > ⋮ > Check for updates, then update the app. The image is built on the Home Assistant host from the app's `Dockerfile`.
