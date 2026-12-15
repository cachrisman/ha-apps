// db.js — SQLite setup and all queries (better-sqlite3, synchronous).
const Database = require('better-sqlite3');
const config = require('./config');

const db = new Database(config.DB_FILE);
db.pragma('journal_mode = WAL');

function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id                        INTEGER PRIMARY KEY AUTOINCREMENT,
      kid_id                    TEXT        NOT NULL,
      timestamp                 DATETIME    DEFAULT CURRENT_TIMESTAMP,
      challenge_id              TEXT        NOT NULL,
      phase                     INTEGER     NOT NULL DEFAULT 1,
      is_getting_started        INTEGER     NOT NULL,
      level                     INTEGER     NOT NULL,
      hints_used                INTEGER     DEFAULT 0,
      attempt_number            INTEGER     DEFAULT 1,
      result                    TEXT,
      time_to_first_keypress_ms INTEGER,
      total_time_ms             INTEGER,
      revealed_positions        TEXT
    );

    CREATE TABLE IF NOT EXISTS keystrokes (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id    INTEGER     REFERENCES sessions(id),
      position      INTEGER     NOT NULL,
      digit_entered TEXT        NOT NULL,
      is_correct    INTEGER     NOT NULL,
      elapsed_ms    INTEGER     NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_kid ON sessions(kid_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_keystrokes_session ON keystrokes(session_id);

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  // Idempotent migration: add is_test to sessions if an older DB predates it.
  const cols = db.prepare(`PRAGMA table_info(sessions)`).all();
  if (!cols.some((c) => c.name === 'is_test')) {
    db.exec(`ALTER TABLE sessions ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0`);
  }

  console.log(`SQLite ready at ${config.DB_FILE}`);
}

// --- Prepared statements (built lazily after init) ---
const stmt = {};
function prepare() {
  stmt.createPending = db.prepare(`
    INSERT INTO sessions (kid_id, challenge_id, phase, is_getting_started, level, revealed_positions, is_test)
    VALUES (@kid_id, @challenge_id, @phase, @is_getting_started, @level, @revealed_positions, @is_test)
  `);
  stmt.markSuccess = db.prepare(`
    UPDATE sessions
       SET result = 'success', hints_used = @hints_used,
           time_to_first_keypress_ms = @time_to_first_keypress_ms,
           total_time_ms = @total_time_ms
     WHERE id = @id
  `);
  stmt.markFailure = db.prepare(`
    UPDATE sessions
       SET result = 'failure', attempt_number = attempt_number + 1,
           hints_used = MAX(hints_used, @hints_used)
     WHERE id = @id
  `);
  stmt.insertKeystroke = db.prepare(`
    INSERT INTO keystrokes (session_id, position, digit_entered, is_correct, elapsed_ms)
    VALUES (@session_id, @position, @digit_entered, @is_correct, @elapsed_ms)
  `);
  stmt.getSession = db.prepare(`SELECT * FROM sessions WHERE id = ?`);
  // Analytics/display only consider completed, non-test sessions. Abandoned page
  // loads (result IS NULL) and admin test previews (is_test=1) are excluded so
  // they never pollute advancement signals or the session tables.
  stmt.lastSessions = db.prepare(`
    SELECT * FROM sessions
     WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
     ORDER BY id DESC LIMIT ?
  `);
  stmt.pagedSessions = db.prepare(`
    SELECT * FROM sessions
     WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
     ORDER BY id DESC LIMIT ? OFFSET ?
  `);
  stmt.countSessions = db.prepare(`
    SELECT COUNT(*) AS n FROM sessions
     WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
  `);
  // Average elapsed_ms per digit position across the most recent N real sessions.
  stmt.positionAvg = db.prepare(`
    SELECT k.position AS position, AVG(k.elapsed_ms) AS avg_ms, COUNT(*) AS n
      FROM keystrokes k
      JOIN (SELECT id FROM sessions
              WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
              ORDER BY id DESC LIMIT ?) s
        ON s.id = k.session_id
     GROUP BY k.position
     ORDER BY k.position
  `);

  stmt.hintsByDay = db.prepare(`
    SELECT strftime('%Y-%m-%d', timestamp) AS date, SUM(hints_used) AS total_hints
      FROM sessions
     WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
       AND timestamp >= datetime('now', '-' || ? || ' days')
     GROUP BY strftime('%Y-%m-%d', timestamp)
     ORDER BY date ASC
  `);

  stmt.lastRevealedPositions = db.prepare(`
    SELECT revealed_positions FROM sessions
     WHERE kid_id = ? AND result IS NOT NULL AND is_test = 0
     ORDER BY id DESC LIMIT 1
  `);

  stmt.getSetting = db.prepare(`SELECT value FROM settings WHERE key = ?`);
  stmt.setSetting = db.prepare(`
    INSERT INTO settings (key, value) VALUES (@key, @value)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  stmt.markTest = db.prepare(`UPDATE sessions SET is_test = 1 WHERE id = ?`);
}

function createPendingSession(o) {
  const info = stmt.createPending.run({
    kid_id: o.kid_id,
    challenge_id: o.challenge_id,
    phase: o.phase ?? 1,
    is_getting_started: o.is_getting_started ? 1 : 0,
    level: o.level,
    revealed_positions: o.revealed_positions ? JSON.stringify(o.revealed_positions) : null,
    is_test: o.is_test ? 1 : 0,
  });
  return info.lastInsertRowid;
}

function markSuccess(id, { hints_used = 0, time_to_first_keypress_ms = null, total_time_ms = null }) {
  stmt.markSuccess.run({ id, hints_used, time_to_first_keypress_ms, total_time_ms });
}

function markFailureAttempt(id, { hints_used = 0 } = {}) {
  stmt.markFailure.run({ id, hints_used });
}

function insertKeystroke(o) {
  stmt.insertKeystroke.run({
    session_id: o.session_id,
    position: o.position,
    digit_entered: String(o.digit_entered),
    is_correct: o.is_correct ? 1 : 0,
    elapsed_ms: o.elapsed_ms,
  });
}

const getSession = (id) => stmt.getSession.get(id);
const getLastSessions = (kidId, limit = 10) => stmt.lastSessions.all(kidId, limit);
const getSessionsPaged = (kidId, limit, offset) => stmt.pagedSessions.all(kidId, limit, offset);
const countSessions = (kidId) => stmt.countSessions.get(kidId).n;
const getRecentSessions = (kidId, n = 10) => stmt.lastSessions.all(kidId, n);
const positionAvgElapsed = (kidId, n = 10) => stmt.positionAvg.all(kidId, n);
const getHintsByDay = (kidId, days = 30) => stmt.hintsByDay.all(kidId, days);
const markTest = (id) => stmt.markTest.run(id);

// Get the most recent completed session's revealed_positions for a kid
const getLastRevealedPositions = (kidId) => {
  const row = stmt.lastRevealedPositions.get(kidId);
  if (!row || !row.revealed_positions) return null;
  try { return JSON.parse(row.revealed_positions); } catch (_) { return null; }
};

function getSetting(key, fallback = null) {
  const row = stmt.getSetting.get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  stmt.setSetting.run({ key, value: String(value) });
}

module.exports = {
  db,
  init: () => {
    init();
    prepare();
  },
  createPendingSession,
  markSuccess,
  markFailureAttempt,
  insertKeystroke,
  getSession,
  getLastSessions,
  getSessionsPaged,
  countSessions,
  getRecentSessions,
  positionAvgElapsed,
  getHintsByDay,
  markTest,
  getSetting,
  setSetting,
  getLastRevealedPositions,
};
