/* portal.js — keypad, hints, timing and submission for the Kinder portal.
   All per-level configuration is read from data-* attributes on #portal. */
(function () {
  'use strict';

  var root = document.getElementById('portal');
  if (!root) return;

  // Prefixes every fetch() below. Needed when this page loads inside HA's
  // ingress iframe (Settings/sidebar -> "Kinder Portal" -> Test flow): a
  // bare fetch('/submit') would resolve against the iframe's origin root,
  // not the ingress-proxied path, and hit HA's own frontend instead of us.
  // Empty string for direct LAN access (the real kid-facing flow), so
  // behavior there is unchanged. Confirmed 2026-07-04 as the actual cause
  // of "something went wrong" on every test-flow submit.
  var BASE_PATH = root.dataset.basePath || '';

  var LEVEL = parseInt(root.dataset.level, 10);
  var ANSWER = (root.dataset.answer || '').split(''); // expected digits, in order
  var LEN = parseInt(root.dataset.answerLength, 10) || ANSWER.length;
  var HIDDEN = JSON.parse(root.dataset.hidden || '[]');
  var SESSION_ID = root.dataset.sessionId;
  var RETURN_URL = root.dataset.returnUrl || '';
  var HINTS_UNLIMITED = root.dataset.unlimited === 'true';
  var HINTS_MAX = root.dataset.hintsMax ? parseInt(root.dataset.hintsMax, 10) : 0;
  var INITIAL_REVEAL = root.dataset.initialReveal === 'true';
  var KEYPAD = (root.dataset.digits || '1,2,3,4,5,6,7,8,9,,0,').split(',');

  var displayEl = document.getElementById('display');
  var entryEl = document.getElementById('entry');
  var keypadEl = document.getElementById('keypad');
  var hintBtn = document.getElementById('hint-btn');
  var submitBtn = document.getElementById('submit-btn');
  var celebrationEl = document.getElementById('celebration');
  var parentHelpEl = document.getElementById('parent-help');

  var entered = [];          // entered digit chars, in order
  var pageLoadTime = Date.now();
  var firstKeypressTime = null;
  var hintsUsed = 0;
  var hintsRemaining = HINTS_MAX;
  var hintActive = false;
  var submitting = false;

  /* ---------- Block back navigation ---------- */
  history.pushState(null, '', location.href);
  window.addEventListener('popstate', function () {
    history.pushState(null, '', location.href);
  });

  /* ---------- Keypad ---------- */
  function buildKeypad() {
    KEYPAD.forEach(function (token) {
      var cell;
      if (token === '') {
        cell = document.createElement('div');
        cell.className = 'key key-spacer';
      } else if (token === 'BKSP') {
        cell = document.createElement('button');
        cell.className = 'key key-action';
        cell.type = 'button';
        cell.textContent = '⌫';
        cell.setAttribute('aria-label', 'Delete');
        cell.addEventListener('click', backspace);
      } else {
        cell = document.createElement('button');
        cell.className = 'key';
        cell.type = 'button';
        cell.textContent = token;
        cell.addEventListener('click', function () { onDigit(token); });
      }
      keypadEl.appendChild(cell);
    });
  }

  function entryBox(pos) {
    return entryEl ? entryEl.querySelector('[data-pos="' + pos + '"]') : null;
  }
  function displayChar(pos) {
    return displayEl ? displayEl.querySelector('[data-pos="' + pos + '"]') : null;
  }

  /* ---------- Digit entry ---------- */
  function onDigit(digit) {
    if (submitting) return;
    if (entered.length >= LEN) return;

    var now = Date.now();
    if (firstKeypressTime === null) firstKeypressTime = now;
    var pos = entered.length;

    postKeystroke(pos, digit, now - firstKeypressTime);

    if (LEVEL === 1) {
      handleLevel1(digit, pos);
    } else {
      handleLevelN(digit, pos);
    }
  }

  // Level 1: copy mode — only correct digits advance; wrong digits shake and clear.
  function handleLevel1(digit, pos) {
    var isCorrect = digit === ANSWER[pos];
    var box = entryBox(pos);
    if (!box) return;
    box.textContent = digit;
    if (isCorrect) {
      box.classList.remove('error', 'shake');
      box.classList.add('correct', 'bounce');
      entered.push(digit);
      if (entered.length === LEN) {
        setTimeout(submit, 250);
      }
    } else {
      box.classList.add('error', 'shake');
      setTimeout(function () {
        box.textContent = '';
        box.classList.remove('error', 'shake');
      }, 400);
    }
  }

  // Level 2 + 3: fill boxes left to right; validation happens on submit.
  function handleLevelN(digit, pos) {
    var box = entryBox(pos);
    if (box) {
      box.textContent = digit;
      box.classList.add('filled');
    }
    entered.push(digit);
    updateSubmitVisibility();
  }

  function backspace() {
    if (submitting || entered.length === 0) return;
    entered.pop();
    var box = entryBox(entered.length);
    if (box) {
      box.textContent = '';
      box.classList.remove('filled', 'error', 'shake');
    }
    updateSubmitVisibility();
  }

  function updateSubmitVisibility() {
    if (!submitBtn) return;
    submitBtn.hidden = entered.length !== LEN;
  }

  function clearEntry() {
    entered = [];
    if (entryEl) {
      entryEl.querySelectorAll('[data-pos]').forEach(function (b) {
        b.textContent = '';
        b.classList.remove('filled', 'correct', 'error', 'shake', 'bounce');
      });
    }
    updateSubmitVisibility();
  }

  /* ---------- Hints (Level 2 + 3) ---------- */
  function revealHidden(show, revealDigits) {
    HIDDEN.forEach(function (pos) {
      var el = displayChar(pos);
      if (!el) return;
      if (show) {
        el.textContent = (revealDigits && revealDigits[pos]) || '?';
        el.classList.add('revealed');
        el.classList.remove('hidden');
      } else {
        el.textContent = '●';
        el.classList.remove('revealed');
        el.classList.add('hidden');
      }
    });
  }

  function onHint() {
    if (hintActive) return;
    if (!HINTS_UNLIMITED && hintsRemaining <= 0) return;
    hintActive = true; hintsUsed += 1;
    if (!HINTS_UNLIMITED) hintsRemaining -= 1;
    hintBtn.disabled = true; hintBtn.textContent = '💡…';
    fetch(BASE_PATH + '/api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        revealHidden(true, data.revealDigits);
        var seconds = 5;
        hintBtn.textContent = '💡 ' + seconds + 's…';
        var timer = setInterval(function () {
          seconds -= 1;
          if (seconds > 0) {
            hintBtn.textContent = '💡 ' + seconds + 's…';
          } else {
            clearInterval(timer);
            revealHidden(false, {});
            hintActive = false;
            resetHintLabel();
          }
        }, 1000);
      })
      .catch(function () {
        hintsUsed -= 1; if (!HINTS_UNLIMITED) hintsRemaining += 1;
        hintActive = false; resetHintLabel();
      });
  }

  function resetHintLabel() {
    if (!hintBtn) return;
    if (HINTS_UNLIMITED) {
      hintBtn.textContent = '💡 Hint';
      hintBtn.disabled = false;
    } else if (hintsRemaining > 0) {
      hintBtn.textContent = '💡 Hint (' + hintsRemaining + ' left)';
      hintBtn.disabled = false;
    } else {
      hintBtn.textContent = '💡 Hint (none left)';
      hintBtn.disabled = true;
    }
  }

  /* ---------- Initial reveal (Level 3, getting started) ---------- */
  function runInitialReveal() {
    fetch(BASE_PATH + '/api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        revealHidden(true, data.revealDigits);
        setTimeout(function () { revealHidden(false, {}); }, 3000);
      })
      .catch(function () {});
  }

  /* ---------- Networking ---------- */
  function postKeystroke(position, digit, elapsedMs) {
    try {
      fetch(BASE_PATH + '/api/keystroke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: SESSION_ID,
          position: position,
          digit: digit,
          elapsedMs: elapsedMs,
        }),
        keepalive: true,
      }).catch(function () {});
    } catch (e) { /* fire-and-forget */ }
  }

  function submit() {
    if (submitting) return;
    submitting = true;
    var now = Date.now();
    var firstKp = firstKeypressTime || now;

    fetch(BASE_PATH + '/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        digits: entered.join(''),
        hintsUsed: hintsUsed,
        timeToFirstKeypress: firstKp - pageLoadTime,
        totalTime: now - firstKp,
        sessionId: SESSION_ID,
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data && data.correct) {
          if (data.authorized === false) {
            showParentHelp();
          } else {
            celebrate(data.returnUrl || RETURN_URL);
          }
        } else if (data && data.error) {
          // A session/technical failure (e.g. no_session, unknown_device) --
          // distinct from a genuinely wrong answer. Showing "Not quite" here
          // would be actively misleading (confirmed 2026-07-04: this is what
          // happened when the session cookie didn't survive HA's ingress
          // iframe navigation -- looked exactly like a wrong answer).
          submitting = false;
          showTechnicalError();
        } else {
          submitting = false;
          showRetry(data && data.wrongPositions);
        }
      })
      .catch(function () {
        submitting = false;
        showTechnicalError();
      });
  }

  function showTechnicalError() {
    var msg = document.getElementById('message');
    if (msg) msg.textContent = 'Something went wrong — ask a parent to reload the page.';
  }

  function showRetry(wrongPositions) {
    var msg = document.getElementById('message');
    if (msg) msg.textContent = 'Not quite — try again!';
    if (LEVEL >= 2 && wrongPositions && wrongPositions.length > 0) {
      wrongPositions.forEach(function (pos) {
        var box = entryBox(pos);
        if (box) box.classList.add('error', 'shake');
      });
      setTimeout(function () { clearEntry(); }, 450);
    } else {
      root.classList.add('try-again');
      setTimeout(function () { root.classList.remove('try-again'); }, 600);
      clearEntry();
    }
  }

  /* ---------- Celebration / UniFi failure ---------- */
  function showParentHelp() {
    submitting = false;
    if (parentHelpEl) parentHelpEl.hidden = false;
  }

  function celebrate(url) {
    if (celebrationEl) {
      celebrationEl.hidden = false;
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduce) spawnConfetti();
    }
    var delay = 1800;
    setTimeout(function () {
      window.location.href = url || '/success';
    }, delay);
  }

  function spawnConfetti() {
    var colors = ['#FF6B6B', '#4ECDC4', '#FFB347', '#FFD93D', '#6BCB77', '#fff'];
    for (var i = 0; i < 60; i++) {
      var piece = document.createElement('div');
      piece.className = 'confetti';
      piece.style.left = Math.random() * 100 + 'vw';
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = (Math.random() * 0.6) + 's';
      piece.style.transform = 'rotate(' + (Math.random() * 360) + 'deg)';
      celebrationEl.appendChild(piece);
    }
  }

  /* ---------- Init ---------- */
  buildKeypad();
  if (hintBtn) {
    resetHintLabel();
    hintBtn.addEventListener('click', onHint);
  }
  if (submitBtn) {
    submitBtn.hidden = true;
    submitBtn.addEventListener('click', submit);
  }
  if (INITIAL_REVEAL) runInitialReveal();
})();
