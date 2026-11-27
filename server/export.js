import { getRound } from './db.js';
import ExcelJS from 'exceljs';
import { rankSessions, cairoTimestamp } from '../shared/ranking.js';

// Neutralise spreadsheet formula injection in user-entered text.
export function safeText(v) {
  const s = String(v ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function rowsFromDb(db) {
  return db.prepare('SELECT * FROM sessions').all().map(r => ({
    ...r, score: r.score, totalAnswerMs: r.total_answer_ms,
  }));
}

export function rankedCompleted(db, { round } = {}) {
  return rankSessions(rowsFromDb(db).filter(r => r.status === 'completed' && (round == null || r.lb_round === round)));
}

function styleHeader(ws) {
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF23307E' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

export async function buildWorkbook(db, { includeIncompleteInRanking = false } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Forteo Hip Challenge';
  wb.created = new Date();

  const all = rowsFromDb(db);
  const round = getRound(db);
  // Results = the current leaderboard round; sessions from before a Reset (e.g. team demos) go to their own sheet.
  const ranked = rankSessions(all.filter(r => (r.status === 'completed' || includeIncompleteInRanking) && r.lb_round === round));
  const earlier = rankSessions(all.filter(r => r.status === 'completed' && r.lb_round !== round));

  const ws = wb.addWorksheet('Results');
  ws.columns = [
    { header: 'Rank', key: 'rank', width: 7 },
    { header: 'Doctor name', key: 'name', width: 28 },
    { header: 'Mobile (text)', key: 'mobile', width: 18, style: { numFmt: '@' } },
    { header: 'Score (/140)', key: 'score', width: 12 },
    { header: 'Stages completed (/5)', key: 'stages', width: 12 },
    { header: 'Backups used (/3)', key: 'backups', width: 12 },
    { header: 'Total answer time (s)', key: 'secs', width: 14, style: { numFmt: '0.000' } },
    { header: 'Completed (UTC ISO)', key: 'utc', width: 24 },
    { header: 'Completed (Africa/Cairo)', key: 'cairo', width: 32 },
    { header: 'Session ID', key: 'sid', width: 38 },
    { header: 'Completion status', key: 'status', width: 14 },
    { header: 'Interrupted / resumed', key: 'intr', width: 12 },
  ];
  for (const r of ranked) {
    const row = ws.addRow({
      rank: r.rank, name: safeText(r.doctor_name), mobile: String(r.mobile),
      score: r.score, stages: r.stages_completed, backups: r.backups_used,
      secs: r.total_answer_ms / 1000, utc: r.completed_at || '', cairo: cairoTimestamp(r.completed_at),
      sid: r.session_id, status: r.status, intr: r.interrupted ? `YES (${r.resume_count})` : 'NO',
    });
    row.getCell('mobile').value = String(r.mobile); // force string cell
  }
  styleHeader(ws);
  if (earlier.length) {
    const we = wb.addWorksheet('Before reset');
    we.columns = ws.columns.map(c => ({ header: c.header, key: c.key, width: c.width, style: c.style })).concat([{ header: 'Leaderboard round', key: 'round', width: 10 }]);
    for (const r of earlier) {
      const row = we.addRow({ rank: r.rank, name: safeText(r.doctor_name), mobile: String(r.mobile), score: r.score, stages: r.stages_completed, backups: r.backups_used,
        secs: r.total_answer_ms / 1000, utc: r.completed_at || '', cairo: cairoTimestamp(r.completed_at), sid: r.session_id, status: r.status, intr: r.interrupted ? `YES (${r.resume_count})` : 'NO', round: r.lb_round });
      row.getCell('mobile').value = String(r.mobile);
    }
    styleHeader(we);
  }

  const wa = wb.addWorksheet('Attempts');
  wa.columns = [
    { header: 'Session ID', key: 'sid', width: 38 },
    { header: 'Seq', key: 'seq', width: 6 },
    { header: 'Stage', key: 'stage', width: 7 },
    { header: 'Primary/Backup', key: 'kind', width: 14 },
    { header: 'Question ID', key: 'qid', width: 14 },
    { header: 'Selected option', key: 'opt', width: 10 },
    { header: 'Correct', key: 'correct', width: 9 },
    { header: 'Points awarded', key: 'pts', width: 10 },
    { header: 'Answer time (s)', key: 'secs', width: 12, style: { numFmt: '0.000' } },
  ];
  for (const a of db.prepare('SELECT * FROM attempts ORDER BY session_id, seq').all()) {
    wa.addRow({ sid: a.session_id, seq: a.seq, stage: a.stage, kind: a.kind, qid: a.question_id, opt: a.option_id,
      correct: a.correct ? 'YES' : 'NO', pts: a.points, secs: a.answer_ms / 1000 });
  }
  styleHeader(wa);

  const wl = wb.addWorksheet('Operator log');
  wl.columns = [
    { header: 'Session ID', key: 'sid', width: 38 },
    { header: 'Doctor name', key: 'name', width: 28 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Score so far', key: 'score', width: 10 },
    { header: 'Attempts', key: 'n', width: 9 },
    { header: 'Interrupted', key: 'intr', width: 11 },
    { header: 'Resume count', key: 'rc', width: 10 },
    { header: 'Created (Africa/Cairo)', key: 'created', width: 32 },
    { header: 'Last update (UTC)', key: 'upd', width: 24 },
  ];
  const cnt = db.prepare('SELECT COUNT(*) n FROM attempts WHERE session_id = ?');
  for (const r of all.filter(r => r.status !== 'completed' || r.interrupted)) {
    wl.addRow({ sid: r.session_id, name: safeText(r.doctor_name), status: r.status, score: r.score, n: cnt.get(r.session_id).n,
      intr: r.interrupted ? 'YES' : 'NO', rc: r.resume_count, created: cairoTimestamp(r.created_at), upd: r.updated_at });
  }
  styleHeader(wl);
  return wb;
}
