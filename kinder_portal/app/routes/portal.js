// routes/portal.js — the kid-facing captive portal: challenge page, submit, keystroke logging.
const express = require('express');
const config = require('../config');
const db = require('../db');
const unifi = require('../unifi');

const router = express.Router();

const AUTHORIZE_MINUTES = 480; // 8 hours
const DEBUG_LEASE_MINUTES = Number(process.env.DEBUG_LEASE_MINUTES) || 2;
const HINTS_MAX = 3;

function sanitizeReturnUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? rawUrl : '/success';
  } catch (_) {
    // Reject protocol-relative URLs (//evil.com) — they bypass the URL() parser.
    if (rawUrl.startsWith('/') && !rawUrl.startsWith('//')) return rawUrl;
    return '/success';
  }
}

// Global debug mode is toggled by the admin and persisted in the settings table.
function isDebug() {
  return db.getSetting('debug_mode', '0') === '1';
}

function digitsOf(answer) {
  return String(answer || '').replace(/\D/g, '').split('');
}

// Notify Home Assistant of kid advancement readiness (fire-and-forget, non-fatal).
function notifyHA(kid) {
  const webhookUrl = process.env.HA_WEBHOOK_URL;
  if (!webhookUrl) return;
  try {
    const last10 = db.getRecentSessions(kid.id, 10);
    const last5 = last10.slice(0, 5);
    const zeroHints5 = last5.length >= 5 && last5.every((s) => (s.hints_used || 0) === 0);
    const timed = last10.filter((s) => s.total_time_ms != null);
    const avgTime = timed.length ? timed.reduce((a, s) => a + s.total_time_ms, 0) / timed.length : null;
    const threshold = { 1: 30000, 2: 20000, 3: 12000 }[kid.level] || 30000;
    const fastEnough = avgTime != null && avgTime < threshold;
    const firstWins = last10.filter((s) => s.result === 'success' && s.attempt_number === 1).length;
    const firstAttempt90 = last10.length >= 1 && (firstWins / last10.length) >= 0.9;
    const posAvg = db.positionAvgElapsed(kid.id, 10);
    const noSlowPos = posAvg.length > 0 && posAvg.every((p) => p.avg_ms <= 3000);
    if (!zeroHints5 || !fastEnough || !firstAttempt90 || !noSlowPos) return;

    const u = new URL(webhookUrl);
    const body = JSON.stringify({ kid: kid.id, signal: 'ready_to_advance' });
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + (u.search || ''), method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, () => {});
    req.on('error', (e) => console.error('HA webhook error:', e.message));
    req.write(body);
    req.end();
    console.log(`HA webhook fired for ${kid.id} (all signals green)`);
  } catch (e) {
    console.error('HA webhook error:', e.message);
  }
}

// Choose which positions are hidden for Level 2 after getting started:
// 3–6 hidden, always including the first and last digit.
function randomHidden(len) {
  const target = Math.min(len, 3 + Math.floor(Math.random() * 4)); // 3..6
  const set = new Set([0, len - 1]);
  while (set.size < target) {
    set.add(Math.floor(Math.random() * len));
  }
  return [...set].sort((a, b) => a - b);
}

function buildChallengeView(kid) {
  const challenge = kid.activeChallenge;
  const digits = digitsOf(challenge.answer);
  const len = digits.length;
  const level = kid.level;
  const gs = kid.isGettingStarted;

  let hiddenPositions = [];
  if (level === 2) {
    if (gs) {
      hiddenPositions = [];
    } else {
      hiddenPositions = randomHidden(len);
      const prev = db.getLastRevealedPositions(kid.id);
      if (prev && prev.join(',') === hiddenPositions.join(',')) {
        hiddenPositions = randomHidden(len);
      }
    }
  } else if (level === 3) {
    hiddenPositions = Array.from({ length: len }, (_, i) => i); // all hidden
  }

  return {
    kid,
    challenge,
    accentColor: kid.accentColor || '#FF6B6B',
    isGettingStarted: gs,
    digits, // array of digit chars (client validates per-keystroke + hint reveal)
    answerLength: len,
    hiddenPositions,
    // Hint config (Level 2 + 3 only)
    hintsUnlimited: gs,
    hintsMax: gs ? null : HINTS_MAX,
    initialReveal: level === 3 && gs, // show 3s then fade
  };
}

// UniFi External Portal Server ALWAYS redirects guest devices to /guest/s/<site>/
// with the client MAC in query param 'id' (not 'mac'), confirmed live 2026-07-04.
function renderChallenge(req, res, { allowIngressRedirect }) {
  const debugMode = isDebug();
  const mac = req.query.mac || req.query.id;

  // Admin test preview: a test session was set up by GET /admin/test/:id.
  const primed = req.session.portal;
  const isTest = !mac && primed && primed.isTest && primed.testKidId;

  // A bare ingress visit (no mac, not a primed test session) is the HA
  // sidebar/panel opening the app fresh -- send it to the admin dashboard
  // instead of falling through to the kid-facing "unknown device" screen.
  if (!mac && !isTest && allowIngressRedirect && req.ingressPath) {
    return res.redirect(req.ingressPath + '/admin');
  }

  let kid;
  let returnUrl;
  if (isTest) {
    kid = config.getKidById(primed.testKidId);
    returnUrl = req.ingressPath + '/admin';
  } else {
    kid = mac ? config.getKidByMac(mac) : null;
    returnUrl = sanitizeReturnUrl(req.query.url);
  }

  if (!kid) {
    return res.render('unknown', { mac: mac || null });
  }
  if (!kid.activeChallenge) {
    // Recognised device but nothing active yet — treat as unknown-ish, ask a parent.
    return res.render('unknown', { mac: mac || null, noChallenge: true, kid });
  }

  const view = buildChallengeView(kid);

  // Create a pending session so keystroke posts have a session_id to reference.
  const sessionId = db.createPendingSession({
    kid_id: kid.id,
    challenge_id: view.challenge.id,
    phase: 1,
    is_getting_started: view.isGettingStarted,
    level: kid.level,
    revealed_positions: view.hiddenPositions,
    is_test: isTest,
  });

  // Fresh portal context. A real MAC visit clears any lingering test flag.
  req.session.portal = isTest
    ? { isTest: true, testKidId: kid.id, returnUrl, sessionId, challengeId: view.challenge.id, hiddenPositions: view.hiddenPositions }
    : { mac, returnUrl, sessionId, challengeId: view.challenge.id, hiddenPositions: view.hiddenPositions };

  res.render(`level${kid.level}`, { ...view, sessionId, returnUrl, debugMode, testMode: Boolean(isTest) });
}

router.get('/', (req, res) => renderChallenge(req, res, { allowIngressRedirect: true }));
router.get('/guest/s/:site', (req, res) => renderChallenge(req, res, { allowIngressRedirect: false }));

// POST /submit — validate the entered digits against the active challenge.
router.post('/submit', async (req, res) => {
  const portal = req.session.portal;
  if (!portal) {
    console.error(`submit: no_session (sessionID=${req.sessionID}, cookie header present=${Boolean(req.headers.cookie)}, ingressPath=${req.ingressPath || '(none)'})`);
    return res.status(400).json({ error: 'no_session' });
  }

  const kid = portal.isTest ? config.getKidById(portal.testKidId) : config.getKidByMac(portal.mac);
  if (!kid || !kid.activeChallenge) {
    console.error(`submit: unknown_device (isTest=${Boolean(portal.isTest)}, testKidId=${portal.testKidId || '(none)'}, mac=${portal.mac || '(none)'}, kidFound=${Boolean(kid)}, hasActiveChallenge=${Boolean(kid && kid.activeChallenge)})`);
    return res.status(400).json({ error: 'unknown_device' });
  }

  const expected = digitsOf(kid.activeChallenge.answer).join('');
  const entered = digitsOf(req.body.digits).join('');
  const correct = entered.length > 0 && entered === expected;

  const hintsUsed = Number(req.body.hintsUsed) || 0;

  if (!correct) {
    db.markFailureAttempt(portal.sessionId, { hints_used: hintsUsed });
    const wrongPositions = kid.level >= 2
      ? [...entered].map((d, i) => d !== expected[i] ? i : -1).filter(n => n >= 0)
      : [];
    return res.json({ correct: false, wrongPositions });
  }

  db.markSuccess(portal.sessionId, {
    hints_used: hintsUsed,
    time_to_first_keypress_ms: Number(req.body.timeToFirstKeypress) || null,
    total_time_ms: Number(req.body.totalTime) || null,
  });

  // Admin test preview: confirm the row is flagged, never touch UniFi.
  if (portal.isTest) {
    db.markTest(portal.sessionId);
    return res.json({ correct: true, returnUrl: req.ingressPath + '/admin' });
  }

  notifyHA(kid);

  // Grant internet access via UniFi (non-fatal if controller unreachable).
  // Debug mode issues a deliberately short lease so testing doesn't lock in 8h.
  const minutes = isDebug() ? DEBUG_LEASE_MINUTES : AUTHORIZE_MINUTES;
  const authorized = await unifi.authorize(portal.mac, minutes);

  res.json({ correct: true, returnUrl: portal.returnUrl || '/success', authorized });
});

// POST /api/keystroke — fire-and-forget per-digit telemetry.
router.post('/api/keystroke', (req, res) => {
  const portal = req.session.portal;
  if (!portal) return res.status(400).end();
  const sessionId = portal.sessionId;
  if (!sessionId) return res.status(400).end();

  const pos = Number(req.body.position);
  if (!Number.isInteger(pos) || pos < 0 || pos > 99) return res.status(400).end();

  try {
    const kid = portal.isTest ? config.getKidById(portal.testKidId) : config.getKidByMac(portal.mac);
    const expected = kid && kid.activeChallenge ? digitsOf(kid.activeChallenge.answer) : [];
    const isCorrect = req.body.digit === expected[pos] ? 1 : 0;
    db.insertKeystroke({
      session_id: sessionId,
      position: pos,
      digit_entered: req.body.digit,
      is_correct: isCorrect,
      elapsed_ms: Number(req.body.elapsedMs) || 0,
    });
  } catch (err) {
    console.error('keystroke insert failed:', err.message);
  }
  res.status(200).end();
});

// POST /api/reveal — return hidden digit values for the current session (for hints and L3 initial reveal).
router.post('/api/reveal', (req, res) => {
  const portal = req.session.portal;
  if (!portal) return res.status(400).json({ error: 'no_session' });
  const kid = portal.isTest ? config.getKidById(portal.testKidId) : config.getKidByMac(portal.mac);
  if (!kid || !kid.activeChallenge) return res.status(400).json({ error: 'unknown_device' });
  const answer = digitsOf(kid.activeChallenge.answer);
  const revealDigits = {};
  (portal.hiddenPositions || []).forEach((p) => { revealDigits[p] = answer[p]; });
  res.json({ revealDigits });
});

// GET /success — landing page after a correct entry; auto-redirects to the original URL.
router.get('/success', (req, res) => {
  const returnUrl = (req.session.portal && req.session.portal.returnUrl) || '';
  res.render('success', { returnUrl });
});

// POST /api/revoke-all — revoke all active sessions for this kid's MACs (local network only).
router.post('/api/revoke-all', async (req, res) => {
  const kids = config.getAllKids();
  const macs = kids.map((k) => k.mac).filter(Boolean);
  if (macs.length === 0) return res.json({ revoked: [] });
  const results = await unifi.unauthorizeAll(macs);
  console.log('revoke-all:', JSON.stringify(results));
  res.json({ revoked: results });
});

module.exports = router;
