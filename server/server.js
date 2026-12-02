import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, getRound, resetLeaderboard } from './db.js';
import { buildAnswersWorkbook, buildWorkbook, rankedCompleted } from './export.js';
import { replay, summary, validateConfig } from '../shared/engine.js';
import { cairoTimestamp } from '../shared/ranking.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- question configs (all versions kept for validation) ----------
export function loadConfigs(dir = path.join(ROOT, 'public/config')) {
  const map = new Map();
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
    const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const errs = validateConfig(c);
    if (errs.length) throw new Error(`${f}: ${errs.join('; ')}`);
    map.set(c.version, c);
  }
  return map;
}

// ---------- validation ----------
const MOBILE_RE = /^\+[1-9]\d{0,3}[\s-]?\d[\d\s-]{5,16}\d$/;
export const EMAIL_RE = /^[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[A-Za-z]{2,24}$/;
export function validateParticipant(p) {
  const errors = {};
  const name = String(p?.name ?? '').normalize('NFC').trim();
  const email = String(p?.email ?? '').normalize('NFC').trim().toLowerCase(); // optional since 26 Nov (form asks name + mobile only)
  const mobile = String(p?.mobile ?? '').trim();
  if (name.length < 2 || name.length > 120) errors.name = 'Name is required (2–120 characters).';
  if (email && (email.length > 160 || !EMAIL_RE.test(email))) errors.email = 'Email address is not valid.';
  if (!MOBILE_RE.test(mobile)) errors.mobile = 'Mobile must include the country code, e.g. +20 100 123 4567.';
  if (p?.consent !== true) errors.consent = 'Consent is required.';
  return { ok: Object.keys(errors).length === 0, errors, value: { name, email, mobile } };
}

// ---------- tiny signed-cookie admin auth ----------
function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const exp = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  if (mac.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(exp))) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

export function createApp({ dbFile = process.env.DB_FILE || path.join(ROOT, 'data/forteo.db'),
  adminPassword = process.env.ADMIN_PASSWORD, sessionSecret = process.env.SESSION_SECRET, configs = loadConfigs() } = {}) {
  const db = openDb(dbFile);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '200kb' }));
  app.use('/api/leaderboard/answers.xlsx', express.urlencoded({ extended: false, limit: '4kb' }));
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; worker-src 'self' blob:",
    });
    next();
  });

  // Public leaderboard: completed sessions only, most correct then fastest. Names and results only —
  // email and mobile never leave the admin area.
  app.get('/api/leaderboard', (req, res) => {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
    const round = getRound(db), ranked = rankedCompleted(db, { round });
    const me = String(req.query.session || '');
    const row = (r) => ({ rank: r.rank, name: r.doctor_name, score: r.score, steps: r.stages_completed, answerMs: r.total_answer_ms, you: r.session_id === me });
    const top = ranked.slice(0, limit).map(row);
    const mine = me && !top.some(r => r.you) ? ranked.find(r => r.session_id === me) : null;
    res.set('Cache-Control', 'no-store').json({ round, total: ranked.length, top, you: mine ? row(mine) : null });
  });
  // Reset (Eva Pharma team, after demo runs): starts a new leaderboard round. Nothing is deleted —
  // earlier sessions stay in the admin export on a "Before reset" sheet. Needs the admin password
  // (or an admin login) so a participant cannot wipe the board.
  // Team actions from the leaderboard screen: admin cookie, or the admin password in the request body.
  function teamAuth(req, res, what) {
    if (!adminEnabled) { res.status(503).json({ error: `${what} needs ADMIN_PASSWORD and SESSION_SECRET on the server.` }); return false; }
    if (verify(cookies(req).fh_admin, sessionSecret)) return true;
    const ip = req.ip, f = loginFails.get(ip) || { n: 0, t: 0 };
    if (f.n >= 5 && Date.now() - f.t < 5 * 60_000) { res.status(429).json({ error: 'Too many attempts — wait 5 minutes.' }); return false; }
    const given = crypto.createHash('sha256').update(String(req.body?.password || '')).digest();
    const want = crypto.createHash('sha256').update(adminPassword).digest();
    if (!crypto.timingSafeEqual(given, want)) { loginFails.set(ip, { n: f.n + 1, t: Date.now() }); res.status(401).json({ error: 'Wrong admin password.' }); return false; }
    loginFails.delete(ip); return true;
  }
  // Every doctor's answers (current leaderboard round) as Excel. Contains mobile numbers, so admin password required.
  // The leaderboard button posts a plain HTML form, so the browser downloads the file itself (no fetch/blob,
  // which some kiosk browsers block). Errors for form posts come back as a small readable page.
  app.post('/api/leaderboard/answers.xlsx', async (req, res) => {
    const isForm = req.is('application/x-www-form-urlencoded');
    const fail = (status, msg) => isForm
      ? res.status(status).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Download answers</title><body style="font:18px system-ui,sans-serif;padding:32px;color:#1b1f3b;background:#f9f7ea"><h1 style="color:#27338a">Could not download the answers</h1><p>${msg}</p><p><a href="/#leaderboard" style="color:#27338a">← Back to the leaderboard</a></p></body>`)
      : res.status(status).json({ error: msg });
    const json = res.json.bind(res);
    if (isForm) res.json = (body) => fail(res.statusCode || 400, body?.error || 'Request refused.');
    const ok = teamAuth(req, res, 'Downloading answers');
    res.json = json; if (!ok) return;
    try {
      const wb = await buildAnswersWorkbook(db, configs);
      const buf = await wb.xlsx.writeBuffer();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="forteo-doctors-answers-${stamp}.xlsx"`, 'Cache-Control': 'no-store', 'Content-Length': buf.length });
      res.end(Buffer.from(buf));
    } catch (e) {
      console.error('[answers.xlsx]', e);
      fail(500, 'The server could not build the file. Please tell the Claude session the time this happened.');
    }
  });
  // Same file for a signed-in admin (cookie from /admin), as a plain link.
  app.get('/api/leaderboard/answers.xlsx', requireAdmin, async (req, res) => {
    try {
      const buf = await (await buildAnswersWorkbook(db, configs)).xlsx.writeBuffer();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="forteo-doctors-answers-${stamp}.xlsx"`, 'Cache-Control': 'no-store' });
      res.end(Buffer.from(buf));
    } catch (e) { console.error('[answers.xlsx]', e); res.status(500).json({ error: 'could not build the file' }); }
  });
  app.post('/api/leaderboard/reset', (req, res) => {
    if (!teamAuth(req, res, 'Reset')) return;
    const r = resetLeaderboard(db);
    console.log(`[leaderboard] reset → round ${r.round} at ${r.resetAt}`);
    res.json({ ok: true, ...r });
  });
  app.get('/api/health', (req, res) => res.json({ ok: true, configVersions: [...configs.keys()] }));

  // Idempotent full-snapshot sync. The client may send the same snapshot many
  // times (offline queue, retries); the server replays attempts against the
  // configured question version and stores only server-computed results.
  const getSession = db.prepare('SELECT * FROM sessions WHERE session_id = ?');
  const getAttempts = db.prepare('SELECT * FROM attempts WHERE session_id = ? ORDER BY seq');
  const upsertSession = db.prepare(`INSERT INTO sessions (session_id, doctor_name, email, mobile, consent_at, config_version, device_id,
      status, score, stages_completed, backups_used, total_answer_ms, visual_step, interrupted, resume_count, created_at, completed_at, received_at, updated_at, lb_round)
    VALUES (@session_id, @doctor_name, @email, @mobile, @consent_at, @config_version, @device_id,
      @status, @score, @stages_completed, @backups_used, @total_answer_ms, @visual_step, @interrupted, @resume_count, @created_at, @completed_at, @now, @now, @lb_round)
    ON CONFLICT(session_id) DO UPDATE SET status=@status, score=@score, stages_completed=@stages_completed, backups_used=@backups_used,
      total_answer_ms=@total_answer_ms, visual_step=@visual_step, interrupted=MAX(interrupted, @interrupted), resume_count=MAX(resume_count, @resume_count),
      lb_round=CASE WHEN sessions.status <> 'completed' AND @status = 'completed' THEN @lb_round ELSE sessions.lb_round END,
      completed_at=COALESCE(completed_at, @completed_at), updated_at=@now`);
  const insAttempt = db.prepare(`INSERT OR IGNORE INTO attempts (session_id, seq, stage, kind, question_id, option_id, correct, points, answer_ms)
    VALUES (@session_id, @seq, @stage, @kind, @question_id, @option_id, @correct, @points, @answer_ms)`);

  app.put('/api/sessions/:id', (req, res) => {
    const id = req.params.id;
    if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return res.status(400).json({ error: 'bad session id' });
    const b = req.body || {};
    const cfg = configs.get(b.configVersion);
    if (!cfg) return res.status(409).json({ error: `unknown question version ${b.configVersion}` });
    const v = validateParticipant(b.participant);
    if (!v.ok) return res.status(422).json({ error: 'invalid participant', fields: v.errors });
    const attempts = Array.isArray(b.attempts) ? b.attempts.slice(0, 8) : [];
    const completedAt = b.status === 'completed' ? (b.completedAt || new Date().toISOString()) : null;
    const r = replay(cfg, id, attempts.map(a => ({ seq: a.seq, questionId: a.questionId, optionId: a.optionId, answerMs: Math.min(Math.max(0, a.answerMs | 0), 3_600_000) })), { completedAt });
    if (!r.ok) return res.status(422).json({ error: r.error });
    if (b.status === 'completed' && !r.completed) return res.status(422).json({ error: 'session not finished' });

    const existing = getSession.get(id);
    if (existing && existing.status === 'completed') {
      return res.json({ ok: true, duplicate: true, summary: { score: existing.score } });
    }
    // Existing stored attempts must be a prefix of the new list (no rewriting history).
    const prev = getAttempts.all(id);
    for (const p of prev) {
      const a = r.state.attempts[p.seq];
      if (!a || a.questionId !== p.question_id || a.optionId !== p.option_id) return res.status(409).json({ error: `attempt ${p.seq} conflicts with stored record` });
    }
    const s = summary(r.state);
    const now = new Date().toISOString();
    db.transaction(() => {
      upsertSession.run({
        lb_round: getRound(db), session_id: id, doctor_name: v.value.name, email: v.value.email, mobile: v.value.mobile,
        consent_at: String(b.participant.consentAt || now), config_version: cfg.version, device_id: String(b.deviceId || '').slice(0, 64),
        status: r.completed ? 'completed' : 'in_progress', score: s.score, stages_completed: s.stagesCompleted,
        backups_used: s.backupsUsed, total_answer_ms: s.totalAnswerMs, visual_step: s.visualStep,
        interrupted: b.interrupted ? 1 : 0, resume_count: b.resumeCount | 0, created_at: String(b.createdAt || now),
        completed_at: r.completed ? completedAt : null, now,
      });
      for (const a of r.state.attempts) insAttempt.run({ session_id: id, seq: a.seq, stage: a.stage, kind: a.kind, question_id: a.questionId,
        option_id: a.optionId, correct: a.correct ? 1 : 0, points: a.points, answer_ms: a.answerMs });
    })();
    res.json({ ok: true, summary: s, status: r.completed ? 'completed' : 'in_progress' });
  });

  // ---------- admin ----------
  const adminEnabled = !!(adminPassword && sessionSecret && sessionSecret.length >= 16);
  const loginFails = new Map();
  function requireAdmin(req, res, next) {
    if (!adminEnabled) return res.status(503).json({ error: 'admin disabled: set ADMIN_PASSWORD and SESSION_SECRET' });
    if (!verify(cookies(req).fh_admin, sessionSecret)) return res.status(401).json({ error: 'unauthorized' });
    next();
  }
  app.post('/api/admin/login', (req, res) => {
    if (!adminEnabled) return res.status(503).json({ error: 'admin disabled: set ADMIN_PASSWORD and SESSION_SECRET' });
    const ip = req.ip, f = loginFails.get(ip) || { n: 0, t: 0 };
    if (f.n >= 5 && Date.now() - f.t < 5 * 60_000) return res.status(429).json({ error: 'too many attempts, wait 5 minutes' });
    const given = crypto.createHash('sha256').update(String(req.body?.password || '')).digest();
    const want = crypto.createHash('sha256').update(adminPassword).digest();
    if (!crypto.timingSafeEqual(given, want)) { loginFails.set(ip, { n: f.n + 1, t: Date.now() }); return res.status(401).json({ error: 'wrong password' }); }
    loginFails.delete(ip);
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.set('Set-Cookie', `fh_admin=${sign({ exp: Date.now() + 8 * 3600_000 }, sessionSecret)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure ? '; Secure' : ''}`);
    res.json({ ok: true });
  });
  app.post('/api/admin/logout', (req, res) => { res.set('Set-Cookie', 'fh_admin=; Path=/; Max-Age=0'); res.json({ ok: true }); });

  app.get('/api/admin/sessions', requireAdmin, (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    const ranked = new Map(rankedCompleted(db).map(r => [r.session_id, r.rank]));
    const rows = db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all()
      .filter(r => !q || [r.doctor_name, r.email, r.mobile, r.session_id].some(x => String(x).toLowerCase().includes(q)))
      .map(r => ({ ...r, rank: ranked.get(r.session_id) ?? null, completed_cairo: cairoTimestamp(r.completed_at) }));
    res.json({ rows });
  });

  app.get('/api/admin/export.xlsx', requireAdmin, async (req, res) => {
    const wb = await buildWorkbook(db);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="forteo-hip-results-${stamp}.xlsx"`, 'Cache-Control': 'no-store' });
    await wb.xlsx.write(res);
    res.end();
  });

  app.get('/admin', (req, res) => res.sendFile(path.join(ROOT, 'public/admin/index.html')));
  app.use('/shared', express.static(path.join(ROOT, 'shared'), { maxAge: '1h' }));
  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'], maxAge: '1h' }));
  app.locals.db = db;
  return app;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.set('trust proxy', 1);
  app.listen(port, () => console.log(`Forteo Hip Challenge on http://localhost:${port}  (admin: /admin)`));
}
