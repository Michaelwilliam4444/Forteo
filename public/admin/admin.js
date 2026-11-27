const $ = (id) => document.getElementById(id);
let rows = [];

async function load() {
  const r = await fetch('/api/admin/sessions?q=' + encodeURIComponent($('q').value));
  if (r.status === 401) { show(false); return; }
  if (!r.ok) { $('login-err').textContent = (await r.json()).error; show(false); return; }
  rows = (await r.json()).rows; show(true); render();
}
function show(authed) { $('login').hidden = authed; $('panel').hidden = !authed; $('logout').hidden = !authed; }
function render() {
  const f = $('filter').value;
  const list = rows.filter(r => f === 'all' || (f === 'completed' && r.status === 'completed') || (f === 'incomplete' && r.status !== 'completed') || (f === 'interrupted' && r.interrupted))
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
  $('count').textContent = `${list.length} session(s). Ranked = completed sessions only, by score then answer time.`;
  const tb = $('rows'); tb.innerHTML = '';
  for (const r of list) {
    const tr = document.createElement('tr');
    const cells = [r.rank ?? '—', r.doctor_name, r.mobile, `${r.score} / 140`, `${r.stages_completed} / 5`, `${r.backups_used} / 3`,
      `${(r.total_answer_ms / 1000).toFixed(1)} s`, null, r.interrupted ? `YES (${r.resume_count})` : 'no', r.completed_cairo || '—', r.session_id];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      if (i === 8) { const s = document.createElement('span'); s.className = 'pill ' + r.status; s.textContent = r.status.replace('_', ' '); td.appendChild(s); }
      else { td.textContent = c; if (i === 9 && r.interrupted) td.className = 'flag'; }
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault(); $('login-err').textContent = '';
  const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('pw').value }) });
  if (!r.ok) { $('login-err').textContent = (await r.json()).error; return; }
  $('pw').value = ''; load();
});
$('logout').addEventListener('click', async () => { await fetch('/api/admin/logout', { method: 'POST' }); show(false); });
$('q').addEventListener('input', () => { clearTimeout(window.__t); window.__t = setTimeout(load, 250); });
$('filter').addEventListener('change', render);
load();
