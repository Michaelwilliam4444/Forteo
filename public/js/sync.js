// Offline-tolerant result sync. Each session is stored as a single latest
// snapshot keyed by sessionId, so retries are idempotent on the server.
const OUTBOX = 'fh.outbox.v1';
const REJECTED = 'fh.rejected.v1';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

export function deviceId() {
  let id = store.get('fh.device', null);
  if (!id) { id = 'dev-' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2)); store.set('fh.device', id); }
  return id;
}

export function snapshotOf(state) {
  const p = state.participant;
  return {
    sessionId: state.sessionId, configVersion: state.configVersion, deviceId: deviceId(),
    participant: { name: p.name, mobile: p.mobile, consent: true, consentAt: p.consentAt },
    attempts: state.attempts.map(({ seq, questionId, optionId, answerMs }) => ({ seq, questionId, optionId, answerMs })),
    status: state.phase === 'RESULTS' ? 'completed' : 'in_progress',
    completedAt: state.completedAt, createdAt: state.createdAt, interrupted: state.interrupted, resumeCount: state.resumeCount,
  };
}

export class Sync {
  constructor({ preview = false, onStatus = () => {} } = {}) {
    this.preview = preview; this.onStatus = onStatus; this.busy = false;
    window.addEventListener('online', () => this.flush());
    setInterval(() => this.flush(), 15000);
  }
  pending() { return Object.keys(store.get(OUTBOX, {})).length; }
  queue(state) {
    const box = store.get(OUTBOX, {});
    box[state.sessionId] = snapshotOf(state);
    const ok = store.set(OUTBOX, box);
    this.flush();
    return ok;
  }
  status(sessionId) {
    if (this.preview) return { kind: 'preview', text: 'Preview build — no server. Results stay on this device only.' };
    const box = store.get(OUTBOX, {});
    if (sessionId && store.get(REJECTED, {})[sessionId]) return { kind: 'error', text: 'Server rejected this result — see operator log.' };
    if (sessionId ? box[sessionId] : Object.keys(box).length) return { kind: 'pending', text: navigator.onLine ? 'Saving to server…' : 'Offline — result queued, will sync automatically.' };
    return { kind: 'ok', text: 'Saved to server.' };
  }
  async flush() {
    if (this.preview || this.busy) { this.onStatus(); return; }
    this.busy = true;
    try {
      const box = store.get(OUTBOX, {});
      for (const [id, snap] of Object.entries(box)) {
        let res;
        try {
          res = await fetch(`api/sessions/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(snap) });
        } catch { break; } // network down: keep everything queued
        const cur = store.get(OUTBOX, {});
        if (res.ok) {
          if (JSON.stringify(cur[id]) === JSON.stringify(snap)) delete cur[id]; // a newer snapshot may have arrived meanwhile
          store.set(OUTBOX, cur);
        } else if (res.status === 409 || res.status === 422) {
          const rej = store.get(REJECTED, {}); rej[id] = { snap, error: await res.text(), at: new Date().toISOString() }; store.set(REJECTED, rej);
          delete cur[id]; store.set(OUTBOX, cur);
        } else break; // 5xx: retry later
      }
    } finally { this.busy = false; this.onStatus(); }
  }
}
