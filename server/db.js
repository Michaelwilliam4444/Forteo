import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  session_id        TEXT PRIMARY KEY,
  doctor_name       TEXT NOT NULL,
  email             TEXT NOT NULL DEFAULT '',
  mobile            TEXT NOT NULL,           -- always text (keeps + and leading zeros)
  consent_at        TEXT NOT NULL,           -- UTC ISO
  config_version    TEXT NOT NULL,
  device_id         TEXT,
  status            TEXT NOT NULL DEFAULT 'in_progress',  -- in_progress | completed
  score             INTEGER NOT NULL DEFAULT 0,           -- server-computed
  stages_completed  INTEGER NOT NULL DEFAULT 0,
  backups_used      INTEGER NOT NULL DEFAULT 0,
  total_answer_ms   INTEGER NOT NULL DEFAULT 0,
  visual_step       INTEGER NOT NULL DEFAULT 0,
  interrupted       INTEGER NOT NULL DEFAULT 0,
  resume_count      INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,           -- UTC ISO (client)
  completed_at      TEXT,                    -- UTC ISO (client clock at completion)
  received_at       TEXT NOT NULL,           -- UTC ISO (server)
  updated_at        TEXT NOT NULL,
  lb_round          INTEGER NOT NULL DEFAULT 1   -- leaderboard round the session was completed in (Reset starts a new round)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (
  session_id   TEXT NOT NULL REFERENCES sessions(session_id),
  seq          INTEGER NOT NULL,
  stage        INTEGER NOT NULL,
  kind         TEXT NOT NULL,               -- primary | backup
  question_id  TEXT NOT NULL,
  option_id    TEXT NOT NULL,
  correct      INTEGER NOT NULL,            -- server-computed
  points       INTEGER NOT NULL,            -- server-computed
  answer_ms    INTEGER NOT NULL,
  PRIMARY KEY (session_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);
`;

export function getRound(db) { return Number(db.prepare("SELECT value FROM settings WHERE key = 'leaderboard_round'").get()?.value || 1); }
export function resetLeaderboard(db) {
  return db.transaction(() => {
    const next = getRound(db) + 1, at = new Date().toISOString();
    const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    put.run('leaderboard_round', String(next)); put.run('leaderboard_reset_at', at);
    return { round: next, resetAt: at };
  })();
}
export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // Migration (23 Nov): registration asks for email instead of affiliation. Rebuild old tables
  // so the retired NOT NULL affiliation column no longer blocks inserts; existing rows are kept.
  const cols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  if (cols.includes('affiliation')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => { // SQLite's documented table-rebuild order keeps the attempts foreign key intact
      const ddl = SCHEMA.match(/CREATE TABLE IF NOT EXISTS sessions \(([\s\S]*?)\n\);/)[1];
      db.exec(`CREATE TABLE sessions_new (${ddl}\n)`);
      const keep = db.prepare('PRAGMA table_info(sessions_new)').all().map(c => c.name).filter(c => cols.includes(c));
      db.exec(`INSERT INTO sessions_new (${keep.join(',')}) SELECT ${keep.join(',')} FROM sessions`);
      db.exec('DROP TABLE sessions'); db.exec('ALTER TABLE sessions_new RENAME TO sessions'); db.exec(SCHEMA);
    })();
    db.pragma('foreign_keys = ON');
  }
  const cols2 = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  if (!cols2.includes('lb_round')) db.exec('ALTER TABLE sessions ADD COLUMN lb_round INTEGER NOT NULL DEFAULT 1');
  return db;
}
