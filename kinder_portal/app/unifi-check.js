// unifi-check.js — read-only checks against the UniFi controller, validating
// the one-time manual setup documented in HOME_ASSISTANT.md. Never writes to
// UniFi (see "Why UniFi setup isn't automated" there for why) — only reports
// what's missing or wrong so the user can fix it in the UniFi console.
//
// UniFi's local-controller API is undocumented and some field names/units
// have varied across controller versions. Where a field isn't reliably
// known, a check reports 'unknown' with the raw value found rather than a
// possibly-wrong pass/fail — a confident but incorrect check is worse than
// an honest "couldn't verify, please check manually".
const unifi = require('./unifi');
const config = require('./config');

const EXPECTED_SSID = 'Kinder-WiFi';
const EXPECTED_SESSION_MINUTES = 480; // 8h, matches AUTHORIZE_MINUTES in routes/portal.js
// Confirmed 2026-07-04 by reading a real UDM Pro's raw guest_access object:
// `expire` is the authoritative field, already in minutes. `expire_number`
// + `expire_unit` are just a UI-friendly decomposition of the same value
// (expire_number * expire_unit == expire, e.g. 8 * 60 == 480) — don't check
// expire_number directly, it's not self-describing without expire_unit too.

function allKidMacs() {
  return config.getAllKids().map((k) => k.mac.toLowerCase());
}

async function checkSetup() {
  const checks = [];

  try {
    await unifi.ensureLogin();
    checks.push({
      key: 'connectivity',
      label: 'Connect to UniFi controller',
      status: 'pass',
      detail: `Logged in to ${process.env.UNIFI_HOST} as ${process.env.UNIFI_USERNAME}`,
    });
  } catch (err) {
    checks.push({
      key: 'connectivity',
      label: 'Connect to UniFi controller',
      status: 'fail',
      detail: err.message || String(err),
      fix: 'Check unifi_host, unifi_username, and unifi_password in the add-on Configuration tab. unifi_host should be the plain IP of your UDM Pro / controller (e.g. 192.168.1.1).',
    });
    return { checks, allGreen: false };
  }

  let wlans = [];
  try {
    const { statusCode, body } = await unifi.siteGet('rest/wlanconf');
    if (statusCode !== 200 || !body || !Array.isArray(body.data)) {
      throw new Error(`unexpected response (status ${statusCode})`);
    }
    wlans = body.data;
  } catch (err) {
    checks.push({
      key: 'ssid_lookup',
      label: 'Look up configured WiFi networks',
      status: 'fail',
      detail: err.message || String(err),
      fix: 'Could not read WLAN configuration. Verify the UniFi account has network-management permissions.',
    });
  }

  const kinderWlan = wlans.find((w) => w.name === EXPECTED_SSID);
  if (kinderWlan) {
    checks.push({
      key: 'ssid_exists',
      label: `"${EXPECTED_SSID}" SSID exists`,
      status: 'pass',
      detail: `Found. Guest network: ${kinderWlan.is_guest ? 'yes' : 'no'}. Enabled: ${kinderWlan.enabled ? 'yes' : 'no'}.`,
      fix: kinderWlan.is_guest ? null
        : 'This SSID is not flagged as a guest network. Double-check "Guest Policies"/isolation on it manually — the API has no single definitive isolation flag we can check reliably.',
    });
  } else if (wlans.length > 0) {
    checks.push({
      key: 'ssid_exists',
      label: `"${EXPECTED_SSID}" SSID exists`,
      status: 'fail',
      detail: `No WLAN named "${EXPECTED_SSID}" found. Networks present: ${wlans.map((w) => w.name).join(', ') || '(none)'}.`,
      fix: `Settings → WiFi → Add a network named exactly "${EXPECTED_SSID}" with Guest isolation enabled.`,
    });
  }

  try {
    const { statusCode, body } = await unifi.siteGet('rest/setting');
    if (statusCode !== 200 || !body || !Array.isArray(body.data)) {
      throw new Error(`unexpected response (status ${statusCode})`);
    }
    const guestSetting = body.data.find((s) => s.key === 'guest_access');
    if (!guestSetting) {
      checks.push({
        key: 'guest_portal',
        label: 'Guest portal / hotspot configured',
        status: 'unknown',
        detail: 'No "guest_access" settings entry found on the controller.',
        fix: 'Enable the Guest Portal / Hotspot feature on the Kinder-WiFi network in the UniFi console.',
      });
    } else {
      const portalOn = guestSetting.portal_enabled === true;
      checks.push({
        key: 'guest_portal',
        label: 'Guest portal / hotspot enabled',
        status: portalOn ? 'pass' : 'fail',
        detail: portalOn ? 'Guest portal is enabled.' : 'Guest portal appears to be disabled.',
        fix: portalOn ? null : 'Settings → WiFi → Kinder-WiFi → enable the Guest Portal / Hotspot.',
      });

      // "External Portal Server" in the UI is custom_ip/custom_port_http here
      // (not redirect_url — that's the separate, optional "Success Landing
      // Page: Custom URL" field, only relevant when redirect_enabled is true).
      // Confirmed 2026-07-04 by reading the raw guest_access object live.
      const customIp = guestSetting.custom_ip || null;
      const customPort = guestSetting.custom_port_http;
      const portOk = Number(customPort) === 80; // custom_port_http comes back as a string ("80"), not a number
      checks.push({
        key: 'splash_url',
        label: 'External Portal Server (splash URL)',
        status: customIp ? (portOk ? 'pass' : 'fail') : 'fail',
        detail: customIp
          ? `custom_ip = ${customIp}, custom_port_http = ${customPort} — double-check ${customIp} is this Pi's actual LAN IP.`
          : 'No custom_ip set in guest_access settings.',
        fix: (customIp && portOk) ? null
          : 'Settings → WiFi → Kinder-WiFi → Guest Portal → External Portal Server → set to this Pi\'s bare LAN IP (no http://, no port — the field only accepts a bare IPv4 address and always targets port 80).',
      });

      // expire (minutes) is the authoritative field; expire_number/expire_unit
      // are just its UI-friendly decomposition (e.g. 8 * 60 = 480).
      const expireMinutes = guestSetting.expire;
      if (typeof expireMinutes === 'number') {
        const matches = expireMinutes === EXPECTED_SESSION_MINUTES;
        checks.push({
          key: 'session_duration',
          label: 'Guest session duration = 8 hours',
          status: matches ? 'pass' : 'fail',
          detail: `Controller reports ${expireMinutes} minutes (${(expireMinutes / 60).toFixed(1)}h).`,
          fix: matches ? null : 'Settings → WiFi → Kinder-WiFi → Guest Portal → Default Expiration → set to 8 Hours.',
        });
      } else {
        checks.push({
          key: 'session_duration',
          label: 'Guest session duration = 8 hours',
          status: 'unknown',
          detail: 'Could not find a recognizable session-duration field on this controller version.',
          fix: 'Verify manually: Settings → WiFi → Kinder-WiFi → Guest Portal → session length should be 8 hours.',
        });
      }
    }
  } catch (err) {
    checks.push({
      key: 'guest_portal',
      label: 'Guest portal / hotspot configured',
      status: 'unknown',
      detail: err.message || String(err),
    });
  }

  const kidMacs = allKidMacs();
  const otherWlans = wlans.filter((w) => w.name !== EXPECTED_SSID);
  if (otherWlans.length === 0) {
    checks.push({
      key: 'mac_filter',
      label: 'Kid MACs blocked on other SSIDs',
      status: 'unknown',
      detail: 'No other WLANs found to check.',
    });
  } else {
    const perNetwork = otherWlans.map((w) => {
      const filterOn = w.mac_filter_enabled === true && w.mac_filter_policy === 'deny';
      const list = (w.mac_filter_list || []).map((m) => m.toLowerCase());
      const missing = kidMacs.filter((mac) => !list.includes(mac));
      return { name: w.name, filterOn, missing };
    });
    const allOk = perNetwork.every((n) => n.filterOn && n.missing.length === 0);
    checks.push({
      key: 'mac_filter',
      label: 'Kid MACs blocked on other SSIDs (recommended)',
      status: allOk ? 'pass' : (kidMacs.length === 0 ? 'unknown' : 'fail'),
      detail: kidMacs.length === 0
        ? 'No kid MACs configured in kids.json yet, nothing to check.'
        : perNetwork.map((n) => `${n.name}: filter ${n.filterOn ? 'on' : 'OFF'}${n.missing.length ? `, missing ${n.missing.length} kid MAC(s)` : ''}`).join(' | '),
      fix: allOk ? null
        : `Add a block-mode MAC filter listing each kid's tablet MAC on every SSID except ${EXPECTED_SSID}, so tablets can't bypass the portal by joining a different network.`,
    });
  }

  const allGreen = checks.every((c) => c.status === 'pass');
  return { checks, allGreen };
}

module.exports = { checkSetup };
