// routes/admin.js — password-protected admin dashboard (Phase B).
const express = require('express');
const config = require('../config');
const db = require('../db');
const unifiCheck = require('../unifi-check');

const router = express.Router();

// Average total_time_ms threshold (ms) for the "fast enough" advancement signal, by level.
const TIME_THRESHOLD_MS = { 1: 30000, 2: 20000, 3: 12000 };
const POSITION_HESITATION_MS = 3000;

// --- Auth ---
router.use((req, res, next) => {
  if (req.path === '/login' || req.path === '/logout') return next();
  if (req.session && req.session.isAdmin) return next();
  return res.redirect(req.ingressPath + '/admin/login');
});

router.get('/login', (req, res) => {
  res.render('admin/login', { error: null });
});

router.post('/login', (req, res) => {
  const expected = process.env.ADMIN_PASSWORD;
  if (req.body.password === expected) {
    req.session.isAdmin = true;
    return res.redirect(req.ingressPath + '/admin');
  }
  res.status(401).render('admin/login', { error: 'Incorrect password.' });
});

router.post('/logout', (req, res) => {
  req.session.isAdmin = false;
  res.redirect(req.ingressPath + '/admin/login');
});

// --- Helpers ---
function gettingStartedStatus(kid) {
  if (!kid.gettingStartedFlag) return { label: 'Off', state: 'off' };
  if (kid.isGettingStarted) {
    return { label: 'Active', state: 'active', remaining: kid.gettingStartedRemaining };
  }
  return { label: 'Expired', state: 'expired' };
}

function curriculumPhase(kid) {
  // 1-based index of the active challenge within the curriculum, plus the next pending item.
  const active = kid.activeChallenge;
  const idx = active ? kid.curriculum.findIndex((c) => c.id === active.id) : -1;
  const next = kid.curriculum.find((c) => !c.active_from) || null;
  return {
    activeIndex: idx >= 0 ? idx + 1 : null,
    total: kid.curriculum.length,
    activeId: active ? active.id : null,
    nextId: next ? next.id : null,
  };
}

// Compute the four advancement signals from §8.3.
function advancementSignals(kid) {
  const last10 = db.getRecentSessions(kid.id, 10);
  const last5 = last10.slice(0, 5);

  // 1. Zero hints used for the last 5 sessions.
  const zeroHints5 = last5.length >= 5 && last5.every((s) => (s.hints_used || 0) === 0);

  // 2. Average total_time_ms over last 10 (with timing) under the level threshold.
  const timed = last10.filter((s) => s.total_time_ms != null);
  const avgTime = timed.length ? timed.reduce((a, s) => a + s.total_time_ms, 0) / timed.length : null;
  const threshold = TIME_THRESHOLD_MS[kid.level] || 30000;
  const fastEnough = avgTime != null && avgTime < threshold;

  // 3. First-attempt success rate >= 90% over last 10.
  const firstAttemptWins = last10.filter((s) => s.result === 'success' && s.attempt_number === 1).length;
  const firstAttemptRate = last10.length ? firstAttemptWins / last10.length : 0;
  const firstAttempt90 = last10.length >= 1 && firstAttemptRate >= 0.9;

  // 4. No digit position averaging > 3000ms over last 10 (skip if no keystroke data).
  const posAvg = db.positionAvgElapsed(kid.id, 10);
  const noSlowPosition = posAvg.length === 0 ? null : posAvg.every((p) => p.avg_ms <= POSITION_HESITATION_MS);

  const signals = [
    { key: 'zero_hints', label: 'Zero hints for last 5 sessions', pass: zeroHints5 },
    {
      key: 'fast_enough',
      label: `Avg time under ${threshold / 1000}s (last 10)`,
      pass: fastEnough,
      detail: avgTime != null ? `${(avgTime / 1000).toFixed(1)}s` : 'no data',
    },
    {
      key: 'first_attempt',
      label: 'First-attempt success ≥ 90% (last 10)',
      pass: firstAttempt90,
      detail: `${Math.round(firstAttemptRate * 100)}%`,
    },
    {
      key: 'no_slow_position',
      label: 'No position averaging > 3000ms (last 10)',
      pass: noSlowPosition,
      detail: noSlowPosition === null ? 'no keystroke data yet' : 'ok',
      skipped: noSlowPosition === null,
    },
  ];

  const allGreen = signals.every((s) => s.pass === true);
  return { signals, allGreen, avgTime, firstAttemptRate };
}

// --- Dashboard ---
router.get('/', (req, res) => {
  const kids = config.getAllKids().map((kid) => ({
    kid,
    status: gettingStartedStatus(kid),
    phase: curriculumPhase(kid),
    sessions: db.getLastSessions(kid.id, 10),
  }));
  const debugMode = db.getSetting('debug_mode', '0') === '1';
  const debugLeaseMinutes = Number(process.env.DEBUG_LEASE_MINUTES) || 2;
  res.render('admin/dashboard', { kids, debugMode, debugLeaseMinutes });
});

// Toggle global debug mode (short UniFi leases for testing).
router.post('/debug-toggle', (req, res) => {
  const current = db.getSetting('debug_mode', '0') === '1';
  db.setSetting('debug_mode', current ? '0' : '1');
  res.redirect(req.ingressPath + '/admin');
});

// Launch a test preview of a kid's portal in the admin's own browser.
// Primes a test session, then redirects to the portal which renders it.
router.get('/test/:id', (req, res) => {
  const kid = config.getKidById(req.params.id);
  if (!kid) return res.status(404).send('Unknown kid.');
  if (!kid.activeChallenge) {
    return res.status(400).send('This kid has no active challenge to test yet.');
  }
  req.session.portal = { isTest: true, testKidId: kid.id, returnUrl: '/admin' };
  res.redirect(req.ingressPath + '/');
});

router.post('/toggle-getting-started/:id', (req, res) => {
  const kid = config.getKidById(req.params.id);
  if (kid) config.setGettingStarted(kid.id, !kid.gettingStartedFlag);
  res.redirect(req.ingressPath + '/admin');
});

router.post('/activate-next/:id', (req, res) => {
  config.activateNextChallenge(req.params.id);
  res.redirect(req.ingressPath + '/admin');
});

// --- Kids JSON editor ---
router.get('/kids-json', (req, res) => {
  res.render('admin/kids-json', {
    json: JSON.stringify(config.loadRaw(), null, 2),
    error: null,
    success: false,
  });
});

router.post('/kids-json', (req, res) => {
  try {
    config.updateKidsJson(req.body.json);
    res.render('admin/kids-json', {
      json: JSON.stringify(config.loadRaw(), null, 2),
      error: null,
      success: true,
    });
  } catch (err) {
    res.render('admin/kids-json', {
      json: req.body.json,
      error: err.message,
      success: false,
    });
  }
});

// --- UniFi setup check ---
router.get('/unifi-check', async (req, res) => {
  try {
    const result = await unifiCheck.checkSetup();
    res.render('admin/unifi-check', { ...result, error: null });
  } catch (err) {
    res.render('admin/unifi-check', { checks: [], allGreen: false, error: err.message });
  }
});

// --- Kid detail ---
router.get('/kid/:id', (req, res) => {
  const kid = config.getKidById(req.params.id);
  if (!kid) return res.status(404).send('Unknown kid.');

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const perPage = 20;
  const total = db.countSessions(kid.id);
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const sessions = db.getSessionsPaged(kid.id, perPage, (page - 1) * perPage);

  const last10 = db.getRecentSessions(kid.id, 10);
  const timed = last10.filter((s) => s.total_time_ms != null);
  const avgTime = timed.length ? Math.round(timed.reduce((a, s) => a + s.total_time_ms, 0) / timed.length) : null;
  const avgHints = last10.length
    ? (last10.reduce((a, s) => a + (s.hints_used || 0), 0) / last10.length).toFixed(1)
    : null;

  const advancement = advancementSignals(kid);

  const speedData = db.getLastSessions(kid.id, 30).slice().reverse().map((s) => ({
    t: s.timestamp,
    y: s.total_time_ms != null ? Math.round(s.total_time_ms / 100) / 10 : null,
    result: s.result,
  }));
  const hintData = db.getHintsByDay(kid.id, 30);
  const posAvg30 = db.positionAvgElapsed(kid.id, 30);
  const weakestPos = posAvg30.length
    ? posAvg30.reduce((a, p) => (p.avg_ms > a.avg_ms ? p : a), posAvg30[0])
    : null;

  res.render('admin/kid', {
    kid,
    phase: curriculumPhase(kid),
    status: gettingStartedStatus(kid),
    sessions,
    page,
    totalPages,
    total,
    avgTime,
    avgHints,
    advancement,
    speedData,
    hintData,
    posAvg30,
    weakestPos,
  });
});

module.exports = router;
