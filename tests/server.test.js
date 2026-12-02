import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createApp } from '../server/server.js';
import { safeText } from '../server/export.js';

const app = createApp({ dbFile: ':memory:', adminPassword: 'test-pass-123', sessionSecret: 'x'.repeat(32) });
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const cfg = await (await fetch(`${base}/config/questions.json`)).json();
const P = cfg.primaryQuestions, B = cfg.backupQuestions;
const wrong = (q) => q.options.find(o => o.id !== q.correctOptionId).id;

function attemptsFor(seq) { // seq: [[question, correct, ms], ...]
  return seq.map(([q, ok, ms], i) => ({ seq: i, questionId: q.id, optionId: ok ? q.correctOptionId : wrong(q), answerMs: ms, correct: true, points: 28 }));
}
async function put(id, body) {
  const r = await fetch(`${base}/api/sessions/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}
const participant = (name, mobile = '+20 0100 123 4567') => ({ name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`, mobile, consent: true, consentAt: '2026-11-08T09:00:00Z' });
const body = (name, atts, extra = {}) => ({ configVersion: cfg.version, participant: participant(name, extra.mobile), attempts: atts, status: 'completed', completedAt: '2026-11-08T10:00:00Z', createdAt: '2026-11-08T09:59:00Z', ...extra });

let cookie = '';

test('submits are scored server-side (tampered points ignored) and idempotent', async () => {
  const atts = attemptsFor([[P[0], 1, 1000], [P[1], 0, 2000], [B[0], 0, 1500], [P[2], 1, 1000], [P[3], 1, 1000], [P[4], 1, 1000]]);
  const r1 = await put('sess-aaaa-0001', body('د. منى عبد الله', atts));
  assert.equal(r1.status, 200); assert.equal(r1.body.summary.score, 112);
  const r2 = await put('sess-aaaa-0001', body('د. منى عبد الله', atts));
  assert.equal(r2.status, 200); assert.equal(r2.body.duplicate, true);
  const r3 = await put('sess-aaaa-0001', body('x', attemptsFor([[P[0], 0, 1]])));
  assert.equal(r3.status, 422); // name too short -> rejected, record untouched
});

test('history cannot be rewritten; partial then full works', async () => {
  const part = attemptsFor([[P[0], 1, 1000]]);
  assert.equal((await put('sess-bbbb-0002', { ...body('Dr. Zoë Ørsted', part), status: 'in_progress' })).status, 200);
  const changed = attemptsFor([[P[0], 0, 1000]]);
  assert.equal((await put('sess-bbbb-0002', { ...body('Dr. Zoë Ørsted', changed), status: 'in_progress' })).status, 409);
  const full = attemptsFor([[P[0], 1, 1000], [P[1], 1, 1000], [P[2], 1, 1000], [P[3], 1, 1000], [P[4], 1, 1000]]);
  const r = await put('sess-bbbb-0002', body('Dr. Zoë Ørsted', full, { interrupted: true, resumeCount: 1 }));
  assert.equal(r.body.summary.score, 140);
});

test('rejects unfinished "completed", wrong order and unknown versions', async () => {
  assert.equal((await put('sess-cccc-0003', body('Dr Who', attemptsFor([[P[0], 1, 1]])))).status, 422);
  assert.equal((await put('sess-cccc-0003', body('Dr Who', attemptsFor([[P[1], 1, 1]])))).status, 422);
  assert.equal((await put('sess-cccc-0003', { ...body('Dr Who', []), configVersion: 'nope' })).status, 409);
  assert.equal((await put('sess-cccc-0003', body('Dr Who', [], { mobile: '0100123' }))).status, 422);
});

test('ties + formula injection + leading zeros rows', async () => {
  const five = attemptsFor([[P[0], 1, 1000], [P[1], 1, 1000], [P[2], 1, 1000], [P[3], 1, 1000], [P[4], 1, 1000]]);
  await put('sess-dddd-0004', body('=HYPERLINK("http://x","y")', five, { mobile: '+20 0012 345 678' }));
  await put('sess-eeee-0005', { ...body('Dr Incomplete', attemptsFor([[P[0], 1, 500]])), status: 'in_progress' });
});

test('admin endpoints require auth', async () => {
  assert.equal((await fetch(`${base}/api/admin/sessions`)).status, 401);
  assert.equal((await fetch(`${base}/api/admin/export.xlsx`)).status, 401);
  const bad = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) });
  assert.equal(bad.status, 401);
  const ok = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-pass-123' }) });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
  const list = await (await fetch(`${base}/api/admin/sessions?q=zo`, { headers: { cookie } })).json();
  assert.equal(list.rows.length, 1); assert.equal(list.rows[0].doctor_name, 'Dr. Zoë Ørsted');
});

test('real xlsx export: ranking, types, unicode, text mobile, injection neutralised, incomplete excluded', async () => {
  const r = await fetch(`${base}/api/admin/export.xlsx`, { headers: { cookie } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK'); // zip container = real xlsx
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('Results');
  const rows = []; ws.eachRow((row, i) => { if (i > 1) rows.push(row.values.slice(1)); });
  assert.equal(rows.length, 3); // incomplete excluded
  assert.deepEqual(rows.map(x => [x[0], x[3]]), [[1, 140], [1, 140], [3, 112]]); // exact tie shares rank 1
  const names = rows.map(x => x[1]);
  assert.ok(names.includes('د. منى عبد الله')); assert.ok(names.includes('Dr. Zoë Ørsted'));
  assert.ok(names.includes(`'=HYPERLINK("http://x","y")`));
  const mob = rows.find(x => x[1].startsWith("'=")); assert.equal(typeof mob[2], 'string'); assert.equal(mob[2], '+20 0012 345 678');
  assert.equal(typeof rows[0][6], 'number');
  assert.match(rows[0][8], /Africa\/Cairo/);
  const intr = rows.find(x => x[1] === 'Dr. Zoë Ørsted'); assert.match(intr[11], /YES/);
  const att = wb.getWorksheet('Attempts'); assert.equal(att.rowCount - 1, 6 + 5 + 5 + 1);
  const log = wb.getWorksheet('Operator log'); const logIds = []; log.eachRow((row, i) => { if (i > 1) logIds.push(row.values[1]); });
  assert.ok(logIds.includes('sess-eeee-0005'));
});

test('safeText', () => {
  assert.equal(safeText('+1'), "'+1"); assert.equal(safeText('@x'), "'@x"); assert.equal(safeText('Dr A'), 'Dr A');
});

test('email is optional (form asks name + mobile only); a malformed one is still refused', async () => {
  const five = attemptsFor([[P[0], 1, 1000], [P[1], 1, 1000], [P[2], 1, 1000], [P[3], 1, 1000], [P[4], 1, 1000]]);
  const none = body('Dr No Mail', five); delete none.participant.email;
  assert.equal((await put('sess-mail-0001', none)).status, 200);
  const bad = body('Dr Bad Mail', five); bad.participant.email = 'not-an-email';
  assert.equal((await put('sess-mail-0002', bad)).status, 422);
});

test('public leaderboard: most correct first, then fastest; never exposes email or mobile', async () => {
  const run = (oks, ms) => { // oks: correctness of P1..P5, wrong answers use backups
    const seq = []; let b = 0;
    oks.forEach((ok, i) => { seq.push([P[i], ok, ms]); if (!ok && b < 3) seq.push([B[b++], 0, ms]); });
    return attemptsFor(seq);
  };
  await put('sess-lb-fast4', body('Dr Fast Four', run([1, 1, 1, 1, 0], 500), { mobile: '+20 0111 222 3333' }));
  await put('sess-lb-slow5', body('Dr Slow Five', run([1, 1, 1, 1, 1], 9000)));
  await put('sess-lb-quick5', body('Dr Quick Five', run([1, 1, 1, 1, 1], 700)));
  const r = await fetch(`${base}/api/leaderboard?limit=50&session=sess-lb-fast4`); const lb = await r.json();
  assert.equal(r.status, 200);
  const names = lb.top.map(x => x.name);
  assert.ok(names.indexOf('Dr Quick Five') < names.indexOf('Dr Slow Five'), 'same score: faster first');
  assert.ok(names.indexOf('Dr Slow Five') < names.indexOf('Dr Fast Four'), 'more correct beats faster');
  assert.ok(lb.top.find(x => x.name === 'Dr Fast Four').you);
  assert.ok(lb.top.every(x => x.steps >= 0 && typeof x.answerMs === 'number'));
  const raw = JSON.stringify(lb);
  assert.ok(!/@example\.com|0111 222 3333|mobile|email/i.test(raw), 'no contact details in the public leaderboard');
  assert.ok(!names.includes('Dr Incomplete'), 'only completed challenges are ranked');
  const top1 = await (await fetch(`${base}/api/leaderboard?limit=1&session=sess-lb-fast4`)).json();
  assert.equal(top1.top.length, 1); assert.equal(top1.you.name, 'Dr Fast Four');
});

test('old databases with an affiliation column migrate and keep their rows', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const Database = (await import('better-sqlite3')).default; const { openDb } = await import('../server/db.js');
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fh-')), 'old.db');
  const old = new Database(f);
  old.exec(`CREATE TABLE sessions (session_id TEXT PRIMARY KEY, doctor_name TEXT NOT NULL, affiliation TEXT NOT NULL, mobile TEXT NOT NULL, consent_at TEXT NOT NULL, config_version TEXT NOT NULL, device_id TEXT, status TEXT NOT NULL DEFAULT 'in_progress', score INTEGER NOT NULL DEFAULT 0, stages_completed INTEGER NOT NULL DEFAULT 0, backups_used INTEGER NOT NULL DEFAULT 0, total_answer_ms INTEGER NOT NULL DEFAULT 0, visual_step INTEGER NOT NULL DEFAULT 0, interrupted INTEGER NOT NULL DEFAULT 0, resume_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, completed_at TEXT, received_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE attempts (session_id TEXT NOT NULL REFERENCES sessions(session_id), seq INTEGER NOT NULL, stage INTEGER NOT NULL, kind TEXT NOT NULL, question_id TEXT NOT NULL, option_id TEXT NOT NULL, correct INTEGER NOT NULL, points INTEGER NOT NULL, answer_ms INTEGER NOT NULL, PRIMARY KEY (session_id, seq));
    INSERT INTO sessions VALUES ('s1','Dr Old','Cairo Univ','+20 100 000 0000','2026-11-01T00:00:00Z','v',NULL,'completed',140,5,0,5000,5,0,0,'2026-11-01T00:00:00Z','2026-11-01T00:01:00Z','2026-11-01T00:01:00Z','2026-11-01T00:01:00Z');
    INSERT INTO attempts VALUES ('s1',0,1,'primary','P1','A',1,28,1000);`);
  old.close();
  const db = openDb(f);
  const cols = db.prepare('PRAGMA table_info(sessions)').all().map(c => c.name);
  assert.ok(cols.includes('email') && !cols.includes('affiliation'));
  assert.equal(db.prepare('SELECT doctor_name FROM sessions').get().doctor_name, 'Dr Old');
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  db.prepare("INSERT INTO sessions (session_id, doctor_name, email, mobile, consent_at, config_version, created_at, received_at, updated_at) VALUES ('s2','Dr New','a@b.co','+20 1','x','v','x','x','x')").run();
  db.close();
});

test('Reset: password-protected; leaderboard starts from zero; results kept in the export', async () => {
  const five = () => attemptsFor([[P[0], 1, 800], [P[1], 1, 800], [P[2], 1, 800], [P[3], 1, 800], [P[4], 1, 800]]);
  await put('sess-demo-team1', body('Eva Demo Tester', five()));
  const post = (password) => fetch(`${base}/api/leaderboard/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal((await post('wrong')).status, 401);
  assert.ok((await (await fetch(`${base}/api/leaderboard?limit=50`)).json()).top.some(r => r.name === 'Eva Demo Tester'));
  const ok = await post('test-pass-123'); assert.equal(ok.status, 200);
  const after = await (await fetch(`${base}/api/leaderboard?limit=50`)).json();
  assert.equal(after.total, 0); assert.equal(after.top.length, 0);
  await put('sess-real-doc01', body('Dr Real Congress', five()));
  const live = await (await fetch(`${base}/api/leaderboard?limit=50`)).json();
  assert.deepEqual(live.top.map(r => [r.rank, r.name]), [[1, 'Dr Real Congress']]);
  // re-syncing an old demo session after the reset must not bring it back
  await put('sess-demo-team1', body('Eva Demo Tester', five()));
  assert.equal((await (await fetch(`${base}/api/leaderboard?limit=50`)).json()).total, 1);
  // export: current round on Results, demo on "Before reset"
  const login = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-pass-123' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await (await fetch(`${base}/api/admin/export.xlsx`, { headers: { cookie } })).arrayBuffer()));
  const names = (ws) => ws.getColumn(2).values.slice(2);
  assert.deepEqual(names(wb.getWorksheet('Results')), ['Dr Real Congress']);
  assert.ok(names(wb.getWorksheet('Before reset')).includes('Eva Demo Tester'));
});

test('Download answers: password-protected Excel of every doctor and what they answered', async () => {
  const run = attemptsFor([[P[0], 1, 1200], [P[1], 0, 2100], [B[0], 1, 900], [P[2], 1, 800], [P[3], 1, 700], [P[4], 1, 600]]);
  await put('sess-answers-01', body('Dr Answers Check', run, { mobile: '+20 0122 333 4444' }));
  const post = (password) => fetch(`${base}/api/leaderboard/answers.xlsx`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal((await post('wrong')).status, 401);
  const r = await post('test-pass-123'); assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /forteo-doctors-answers-.*\.xlsx/);
  const ExcelJS = (await import('exceljs')).default; const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
  const ws = wb.getWorksheet('Answers by doctor'); const head = ws.getRow(1).values.slice(1);
  const row = ws.getSheetValues().slice(2).find(v => v && v[2] === 'Dr Answers Check');
  assert.ok(row, 'doctor listed by name'); assert.equal(row[3], '+20 0122 333 4444');
  const col = (h) => head.findIndex(x => String(x).startsWith(h)) + 1;
  assert.match(String(row[col('Q1:')]), /^[A-D]\. /); assert.match(String(row[col('Q1 result')]), /^✓ 1\.2 s/);
  assert.match(String(row[col('Q2 result')]), /^✗/); assert.match(String(row[col('Backup 1 result')]), /^✓/);
  const long = wb.getWorksheet('All answers').getSheetValues().slice(2).filter(v => v && v[2] === 'Dr Answers Check');
  assert.equal(long.length, 6);
  assert.ok(wb.getWorksheet('Questions').rowCount >= 9);
});

test('Download answers via a plain form post (no fetch): file on the right password, readable page on a wrong one', async () => {
  const form = (password) => fetch(`${base}/api/leaderboard/answers.xlsx`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password }) });
  const bad = await form('wrong'); assert.equal(bad.status, 401); assert.match(bad.headers.get('content-type'), /html/); assert.match(await bad.text(), /Wrong admin password/);
  const ok = await form('test-pass-123'); assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition'), /attachment; filename="forteo-doctors-answers-/);
  assert.ok((await ok.arrayBuffer()).byteLength > 2000);
});
