// unifi.js — UniFi local-API wrapper. Authorises / unauthorises guest device MACs.
// Self-signed cert on the controller requires rejectUnauthorized:false.
//
// Targets UniFi OS consoles (UDM, UDM Pro, UDM SE, etc.) — these run the
// Network application behind UniFi OS's own reverse proxy, which uses a
// different login endpoint (/api/auth/login, not classic /api/login) and
// requires every site API call to be prefixed with /proxy/network. Hitting
// the classic paths against a UniFi OS console returns 401/404 even with
// correct credentials — confirmed directly against a UDM Pro on 2026-07-03.
const https = require('https');
const { URL } = require('url');

let cookieJar = [];
let csrfToken = null;
let lastLogin = 0;
const LOGIN_TIMEOUT = 5 * 60 * 1000; // 5 minutes

function request(path, body = null, extraHeaders = {}, method = 'POST') {
  const host = process.env.UNIFI_HOST;
  const port = Number(process.env.UNIFI_PORT) || 443;

  const options = {
    hostname: host,
    port,
    path,
    method,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
    rejectUnauthorized: false,
  };

  if (cookieJar.length > 0) {
    options.headers.Cookie = cookieJar.map((c) => c.split(';')[0]).join('; ');
  }

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.headers['set-cookie']) {
          cookieJar = res.headers['set-cookie'];
        }
        if (res.headers['x-csrf-token']) {
          csrfToken = res.headers['x-csrf-token'];
        }
        let parsed = null;
        try { parsed = data ? JSON.parse(data) : null; } catch (_) {}
        resolve({ statusCode: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function login() {
  cookieJar = [];
  csrfToken = null;
  const { statusCode, body } = await request('/api/auth/login', {
    username: process.env.UNIFI_USERNAME,
    password: process.env.UNIFI_PASSWORD,
  });
  if (statusCode !== 200 || (body && body.meta && body.meta.rc === 'error')) {
    throw new Error(`UniFi login failed (${statusCode}): ${JSON.stringify(body)}`);
  }
  lastLogin = Date.now();
}

async function ensureLogin() {
  if (cookieJar.length === 0 || Date.now() - lastLogin > LOGIN_TIMEOUT) {
    await login();
  }
}

function siteCmd(cmd, mac, extraFields = {}) {
  const site = process.env.UNIFI_SITE || 'default';
  const headers = csrfToken ? { 'X-Csrf-Token': csrfToken } : {};
  return request(`/proxy/network/api/s/${site}/cmd/stamgr`, { cmd, mac, ...extraFields }, headers);
}

// Read-only GET against a /rest/ or /get/ endpoint, e.g. siteGet('rest/wlanconf').
// ensureLogin() must be called by the caller first (used by unifi-check.js,
// which needs to run several reads under one session).
function siteGet(subpath) {
  const site = process.env.UNIFI_SITE || 'default';
  const headers = csrfToken ? { 'X-Csrf-Token': csrfToken } : {};
  return request(`/proxy/network/api/s/${site}/${subpath}`, null, headers, 'GET');
}

// Authorise a MAC for `minutes`. Non-fatal: logs and returns false if the
// controller is unreachable, so the portal still functions in dev / outages.
async function authorize(mac, minutes) {
  try {
    await ensureLogin();
    let { statusCode, body } = await siteCmd('authorize-guest', mac, { minutes });
    if (statusCode === 401) {
      await login();
      ({ statusCode, body } = await siteCmd('authorize-guest', mac, { minutes }));
    }
    if (statusCode !== 200) throw new Error(`status ${statusCode}: ${JSON.stringify(body)}`);
    console.log(`UniFi: authorised ${mac} for ${minutes} min`);
    return true;
  } catch (err) {
    console.error(`UniFi authorize failed for ${mac} (${minutes} min):`, err.message || err);
    return false;
  }
}

// Unauthorise a list of MACs (used by the nightly revoke in Phase D).
async function unauthorizeAll(macs) {
  const results = [];
  try {
    await ensureLogin();
  } catch (err) {
    console.error('UniFi unauthorizeAll login failed:', err.message || err);
    return macs.map((mac) => ({ mac, ok: false, error: 'login failed' }));
  }
  for (const mac of macs) {
    try {
      let { statusCode, body } = await siteCmd('unauthorize-guest', mac);
      if (statusCode === 401) {
        await login();
        ({ statusCode, body } = await siteCmd('unauthorize-guest', mac));
      }
      if (statusCode !== 200) throw new Error(`status ${statusCode}: ${JSON.stringify(body)}`);
      console.log(`UniFi: unauthorised ${mac}`);
      results.push({ mac, ok: true });
    } catch (err) {
      console.error(`UniFi unauthorize failed for ${mac}:`, err.message || err);
      results.push({ mac, ok: false, error: err.message || String(err) });
    }
  }
  return results;
}

module.exports = { authorize, unauthorizeAll, ensureLogin, siteGet, login };
