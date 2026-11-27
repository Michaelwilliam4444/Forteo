// 2D bone fallback used when WebGL is unavailable. Shows the SAME progress
// state (gap + porosity) — never the patient profile.
export class Fallback2D {
  constructor(host) {
    this.host = host; this.canvas = document.createElement('canvas'); this.canvas.className = 'bone-canvas';
    this.canvas.setAttribute('role', 'img'); this.canvas.setAttribute('aria-label', 'Hip bone illustration (2D fallback)');
    host.appendChild(this.canvas); this.visual = 0; this.ready = true; this._resolve = null; this._raf = 0; this.poseName = 'quiz'; this.timeline = null;
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); // fixed: pores never re-randomise
    this.pores = Array.from({ length: 420 }, () => ({ x: rnd(), y: rnd(), r: 0.4 + rnd() }));
  }
  async init() {}
  waitVisible() { return Promise.resolve(this.resize()); }
  resize() { const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return false; const d = Math.min(devicePixelRatio || 1, 2); this.canvas.width = w * d; this.canvas.height = h * d; this.draw(); return true; }
  start() {} stop() {}
  cancel() { cancelAnimationFrame(this._raf); const r = this._resolve; this._resolve = null; r && r('cancelled'); }
  showStatic(step) { this.cancel(); this.visual = step; this.draw(); }
  setPose(n) { this.poseName = n; }
  finishNow(step) { cancelAnimationFrame(this._raf); this.visual = step; this.glow = 0; this.draw(); const r = this._resolve; this._resolve = null; r && r('done'); }
  _animate(from, to, ms, glow) {
    this.cancel();
    return new Promise((res) => { this._resolve = res; const t0 = performance.now();
      const f = (now) => { const t = Math.min(1, (now - t0) / ms); this.visual = from + (to - from) * t; this.glow = glow ? Math.sin(Math.PI * t) : 0; this.draw(); if (t < 1) this._raf = requestAnimationFrame(f); else this.finishNow(to); };
      this._raf = requestAnimationFrame(f); });
  }
  playCorrect(from, to, { durationMs = 4000 } = {}) { return this._animate(from, to, durationMs, true); }
  playIncorrect(step, { durationMs = 1500 } = {}) { return this._animate(step, step, durationMs, false); }
  snapshot() { return this.canvas.toDataURL('image/png'); }
  draw() {
    const c = this.canvas, g = c.getContext('2d'), W = c.width, H = c.height; if (!W) return;
    const bg = g.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H / 2, Math.max(W, H) * 0.7);
    bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, '#efecdc'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const s = Math.min(W / 3.2, H / 3.4), cx = W / 2 + s * 0.4, cy = H * 0.42;
    const k = 1 - this.visual / 5, health = this.visual / 5;
    g.save(); g.translate(cx, cy); g.scale(s, s); g.lineJoin = 'round';
    const ivory = '#e6dac2';
    const femur = (dx, dy, rot) => {
      g.save(); g.translate(dx, dy); g.rotate(rot);
      g.beginPath(); g.arc(-0.55, -0.55, 0.22, 0, Math.PI * 2); g.moveTo(-0.45, -0.45); g.lineTo(-0.1, -0.2); g.lineTo(0.05, -0.45); g.lineTo(0.18, -0.2); g.lineTo(0.1, 1.6); g.lineTo(-0.15, 1.6); g.lineTo(-0.2, 0.1); g.closePath();
      g.fillStyle = ivory; g.fill(); g.restore();
    };
    femur(0, 0, 0);
    // gap / separated piece
    g.save(); g.translate(-0.25 - 0.35 * k, -0.32 - 0.12 * k); g.rotate(-0.4 * k);
    g.beginPath(); g.moveTo(-0.1, -0.12); g.lineTo(0.12, -0.08); g.lineTo(0.08, 0.14); g.lineTo(-0.14, 0.1); g.closePath(); g.fillStyle = ivory; g.fill(); g.restore();
    // pores
    g.fillStyle = 'rgba(70,60,50,0.8)';
    for (const p of this.pores) { const x = -0.2 + p.x * 0.3, y = -0.2 + p.y * 1.7; g.beginPath(); g.arc(x, y, 0.014 * p.r * (1 - 0.5 * health), 0, Math.PI * 2); g.fill(); }
    if (this.glow) { const gr = g.createRadialGradient(-0.2, -0.25, 0, -0.2, -0.25, 0.8); gr.addColorStop(0, `rgba(255,190,100,${0.5 * this.glow})`); gr.addColorStop(1, 'rgba(255,190,100,0)'); g.fillStyle = gr; g.fillRect(-1, -1, 2, 2); }
    if (this.visual > 0 || this.glow) { g.save(); g.translate(-1.15, -0.1); g.rotate(-0.45); g.fillStyle = '#f2f4f7'; g.fillRect(-0.08, -0.7, 0.16, 0.42); g.fillStyle = '#3f7cc0'; g.fillRect(-0.09, -0.28, 0.18, 0.62); g.fillStyle = '#15171c'; g.fillRect(-0.07, 0.34, 0.14, 0.09); g.restore(); }
    g.restore();
  }
}
