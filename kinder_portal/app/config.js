// config.js — loads and validates kids.json + env vars, computes derived per-kid state.
// Reads kids.json fresh on each access so admin dashboard writes take effect immediately.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'portal.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

// Resolve kids.json across dev (run from repo root or app/) and container (cwd=/app).
function resolveKidsFile() {
  if (process.env.KIDS_FILE) return process.env.KIDS_FILE;
  const candidates = [
    path.join(process.cwd(), 'kids.json'),
    path.join(__dirname, 'kids.json'),
    path.join(__dirname, '..', 'kids.json'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}
const KIDS_FILE = resolveKidsFile();

function today() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

function loadRaw() {
  return JSON.parse(fs.readFileSync(KIDS_FILE, 'utf8'));
}

function save(raw) {
  fs.writeFileSync(KIDS_FILE, JSON.stringify(raw, null, 2) + '\n');
}

// Extracted per-kid/per-curriculum checks. Throws Error on failure.
function validateRaw(raw) {
  if (!raw.kids || typeof raw.kids !== 'object') {
    throw new Error('kids.json must contain a top-level "kids" object keyed by MAC address.');
  }
  for (const [mac, kid] of Object.entries(raw.kids)) {
    if (!kid.id || !kid.name || !kid.level) {
      throw new Error(`Kid for MAC ${mac} is missing required fields (id, name, level).`);
    }
    if (!Array.isArray(kid.curriculum)) {
      throw new Error(`Kid "${kid.id}" must have a curriculum array.`);
    }
    if (![1, 2, 3].includes(Number(kid.level))) {
      throw new Error(`Kid "${kid.id}" has invalid level ${kid.level} (must be 1, 2, or 3).`);
    }
    for (const item of kid.curriculum) {
      const itemType = item.type || 'number_sequence';
      if (itemType === 'number_sequence') {
        const digitStr = String(item.answer || '').replace(/\D/g, '');
        if (digitStr.length < 3) {
          throw new Error(`Kid "${kid.id}" item "${item.id || '?'}" has no valid answer — replace the placeholder in kids.json.`);
        }
      }
    }
  }
}

function updateKidsJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  validateRaw(parsed);
  save(parsed);
}

// Throws at startup if config is unusable.
function validate() {
  if (!fs.existsSync(KIDS_FILE)) {
    throw new Error(`kids.json not found (looked at ${KIDS_FILE}). Copy kids.json.example to kids.json.`);
  }
  const raw = loadRaw();
  validateRaw(raw);
  console.log(`Loaded kids.json from ${KIDS_FILE} (${Object.keys(raw.kids).length} kids).`);
}

function normalizeMac(mac) {
  return (mac || '').trim().toLowerCase();
}

// Getting started is active only when the admin flag is on AND auto-expiry hasn't elapsed.
function computeGettingStarted(kid) {
  if (!kid.getting_started) return false;
  if (!kid.getting_started_start || !kid.getting_started_days) return true;
  const start = new Date(kid.getting_started_start);
  const now = new Date();
  const diffDays = Math.floor((now - start) / (1000 * 60 * 60 * 24));
  return diffDays < kid.getting_started_days;
}

function gettingStartedDaysRemaining(kid) {
  if (!kid.getting_started_start || !kid.getting_started_days) return null;
  const start = new Date(kid.getting_started_start);
  const now = new Date();
  const diffDays = Math.floor((now - start) / (1000 * 60 * 60 * 24));
  return Math.max(0, kid.getting_started_days - diffDays);
}

// The active challenge is the curriculum item with the most recent active_from <= today.
function getActiveChallenge(kid) {
  const t = today();
  const eligible = (kid.curriculum || []).filter((c) => c.active_from && c.active_from <= t);
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => (a.active_from < b.active_from ? 1 : -1));
  return eligible[0];
}

function enrich(mac, kid) {
  return {
    ...kid,
    mac,
    isGettingStarted: computeGettingStarted(kid),
    gettingStartedRemaining: gettingStartedDaysRemaining(kid),
    gettingStartedFlag: Boolean(kid.getting_started),
    activeChallenge: getActiveChallenge(kid),
  };
}

function getKidByMac(mac) {
  const raw = loadRaw();
  const key = normalizeMac(mac);
  const entry = Object.entries(raw.kids).find(([k]) => normalizeMac(k) === key);
  return entry ? enrich(entry[0], entry[1]) : null;
}

function getKidById(id) {
  const raw = loadRaw();
  const entry = Object.entries(raw.kids).find(([, kid]) => kid.id === id);
  return entry ? enrich(entry[0], entry[1]) : null;
}

function getAllKids() {
  const raw = loadRaw();
  return Object.entries(raw.kids).map(([mac, kid]) => enrich(mac, kid));
}

// Admin mutation: force getting_started on/off and persist.
function setGettingStarted(id, value) {
  const raw = loadRaw();
  const entry = Object.entries(raw.kids).find(([, kid]) => kid.id === id);
  if (!entry) return false;
  entry[1].getting_started = Boolean(value);
  save(raw);
  return true;
}

// Admin mutation: activate the next not-yet-active curriculum item (active_from = today).
function activateNextChallenge(id) {
  const raw = loadRaw();
  const entry = Object.entries(raw.kids).find(([, kid]) => kid.id === id);
  if (!entry) return null;
  const next = (entry[1].curriculum || []).find((c) => !c.active_from);
  if (!next) return null;
  next.active_from = today();
  save(raw);
  return next;
}

module.exports = {
  DATA_DIR,
  DB_FILE,
  KIDS_FILE,
  today,
  loadRaw,
  validate,
  validateRaw,
  updateKidsJson,
  getKidByMac,
  getKidById,
  getAllKids,
  getActiveChallenge,
  computeGettingStarted,
  gettingStartedDaysRemaining,
  setGettingStarted,
  activateNextChallenge,
};
