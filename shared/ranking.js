// Ranking: score DESC, then total answer time ASC. Exact score+time ties share
// rank (standard competition ranking: 1, 1, 3).
export function rankSessions(rows) {
  const sorted = [...rows].sort((a, b) => (b.score - a.score) || (a.totalAnswerMs - b.totalAnswerMs));
  let prev = null, rank = 0;
  return sorted.map((r, i) => {
    if (!prev || prev.score !== r.score || prev.totalAnswerMs !== r.totalAnswerMs) rank = i + 1;
    prev = r;
    return { ...r, rank };
  });
}

export function cairoTimestamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d).reduce((o, p) => (o[p.type] = p.value, o), {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} (Africa/Cairo)`;
}
