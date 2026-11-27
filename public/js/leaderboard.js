// Leaderboard: most correct first, then fastest (same rule as the admin ranking and Excel export).
// Online: the server's ranking across every device. Offline or preview: results finished on this device.
// Only names and results are shown; email and mobile never appear here.
import { rankSessions } from '../shared/ranking.js';

const LOCAL = 'fh.local-results.v1';
const read = () => { try { return JSON.parse(localStorage.getItem(LOCAL) || '[]'); } catch { return []; } };

export function recordLocal({ sessionId, name, score, steps, answerMs }) {
  try {
    const all = read().filter(r => r.sessionId !== sessionId);
    all.push({ sessionId, name, score, steps, answerMs });
    localStorage.setItem(LOCAL, JSON.stringify(all.slice(-500)));
  } catch { /* storage unavailable: server leaderboard still works */ }
}

function localBoard(sessionId, limit) {
  const ranked = rankSessions(read().map(r => ({ ...r, totalAnswerMs: r.answerMs })));
  const row = (r) => ({ rank: r.rank, name: r.name, score: r.score, steps: r.steps, answerMs: r.answerMs, you: r.sessionId === sessionId });
  const top = ranked.slice(0, limit).map(row);
  const mine = sessionId && !top.some(r => r.you) ? ranked.find(r => r.sessionId === sessionId) : null;
  return { source: 'device', total: ranked.length, top, you: mine ? row(mine) : null };
}

export async function loadLeaderboard({ sessionId = '', limit = 10, preview = false } = {}) {
  if (!preview) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
      const res = await fetch(`api/leaderboard?limit=${limit}&session=${encodeURIComponent(sessionId)}`, { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (res.ok) {
        const data = await res.json();
        // a result still waiting to sync is shown from this device so the doctor sees their place at once
        if (sessionId && !data.top.some(r => r.you) && !data.you) { const l = localBoard(sessionId, limit); if (l.you || l.top.some(r => r.you)) return { ...l, source: 'device' }; }
        return { source: 'server', ...data };
      }
    } catch { /* offline: fall through */ }
  }
  return localBoard(sessionId, limit);
}

/** Reset (team use after demo runs): starts a new leaderboard round on the server and clears this device's list. */
export async function resetLeaderboard({ password = '', preview = false } = {}) {
  if (!preview) {
    const res = await fetch('api/leaderboard/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Reset failed (${res.status}).`);
  }
  try { localStorage.removeItem(LOCAL); } catch { /* ignore */ }
  return true;
}

const fmtTime = (ms) => { if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`; const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };

export function renderLeaderboard(el, data, { total = 5 } = {}) {
  el.replaceChildren();
  const rows = [...data.top]; if (data.you) rows.push({ ...data.you, gap: true });
  if (!rows.length) { const p = document.createElement('li'); p.className = 'lb-empty'; p.textContent = 'No completed challenges yet. Be the first!'; el.append(p); return; }
  for (const r of rows) {
    const li = document.createElement('li'); li.className = 'lb-row' + (r.you ? ' you' : '') + (r.gap ? ' gap' : '') + (r.rank <= 3 ? ` top${r.rank}` : '');
    const rank = document.createElement('span'); rank.className = 'lb-rank'; rank.textContent = r.rank;
    const name = document.createElement('span'); name.className = 'lb-name'; name.textContent = r.name + (r.you ? ' (you)' : '');
    const correct = document.createElement('span'); correct.className = 'lb-correct'; correct.textContent = `${r.steps}/${total} correct`;
    const score = document.createElement('span'); score.className = 'lb-score'; score.textContent = r.score;
    const time = document.createElement('span'); time.className = 'lb-time'; time.textContent = fmtTime(r.answerMs);
    li.append(rank, name, correct, score, time); el.append(li);
  }
}
