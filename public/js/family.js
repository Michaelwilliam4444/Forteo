// FAMILY_INTRO: layered animation of the brochure family (PDF page 3 cover photo).
// Each person is a separate cut-out layer; the grandfather's waving arm is its own
// limb layer. Faces are never warped: motion is rigid transforms of whole layers only.
// The grandmother and granddaughter are animated as a hand-holding pair (rotations
// pivot on their joined hands so the grip never separates).
const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const seg = (t, a, b) => ease((t - a) / (b - a));
const TAU = Math.PI * 2;

export const STORY = { playEnd: 6.2, stopEnd: 6.6, eventEnd: 9.6, inviteAt: 10.2, total: 12.0 };

export class FamilyIntro {
  constructor(canvas, base = 'assets/family/') { this.canvas = canvas; this.base = base; this.t = 0; this._raf = 0; this.inviteShown = false; this.inviteSide = true; }

  async load() {
    this.meta = await fetch(this.base + 'family.json').then(r => r.json());
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('missing ' + src)); i.src = this.base + src; });
    this.plate = await load('garden-plate.jpg');
    this.img = {};
    await Promise.all(Object.entries(this.meta.layers).map(async ([k, l]) => { this.img[k] = await load(l.file); }));
    this.stillImg = await load('family-still.jpg').catch(() => null); // the untouched brochure photograph (static landing page)
    this.ready = true;
  }

  /** Plays from the start. onInvite fires once when the invitation should appear. */
  play({ onInvite, reducedMotion = false } = {}) {
    this.stop(); this.onInvite = onInvite; this.inviteShown = false;
    if (reducedMotion) return this.skip();
    const t0 = performance.now();
    const loop = (now) => {
      this.t = (now - t0) / 1000;
      if (this.t >= STORY.inviteAt && !this.inviteShown) { this.inviteShown = true; this.onInvite?.(); }
      this.draw(this.t);
      if (this.t < STORY.total + 30) this._raf = requestAnimationFrame(loop); // keep breathing gently behind the invitation
    };
    this._raf = requestAnimationFrame(loop);
  }
  skip() { this.stop(); this.t = STORY.total; this.draw(this.t); if (!this.inviteShown) { this.inviteShown = true; this.onInvite?.(); } }
  stop() { cancelAnimationFrame(this._raf); }
  /** Static landing page: the original photograph, no motion, invitation panel shown at once. */
  showStill({ onInvite } = {}) { this.stop(); this.still = true; this.t = STORY.total; this.draw(this.t); this.inviteShown = true; onInvite?.(); }

  // ---------- pose at time t (seconds) ----------
  pose(t) {
    const P = this.meta.pivots;
    if (this.still) { const r = (cx, cy) => ({ cx, cy, rot: 0, tx: 0, ty: 0 }); return { pair: r(0, 0), grandma: r(0, 0), girl: r(0, 0), grandpa: r(0, 0), grandpaArm: r(0, 0), boy: r(0, 0), hip: 0, inset: 0, zoom: 1, invite: 1 }; }
    const play = 1 - seg(t, STORY.playEnd, STORY.stopEnd);           // play amplitude, stops suddenly
    const ev = seg(t, STORY.playEnd, STORY.playEnd + 0.5);              // event onset
    const help = seg(t, 7.0, 8.6);                                      // family responds
    const settle = 1 - seg(t, 8.8, 10.0);
    const swing = Math.sin(TAU * t / 2.4);
    const wob = Math.sin(TAU * (t - STORY.playEnd) / 0.75) * Math.exp(-Math.max(0, t - STORY.playEnd) * 1.1);
    const J = P.girlHand; // the joined hands
    return {
      pair: { cx: J[0], cy: J[1], rot: (2.4 * swing * play) * Math.PI / 180, tx: 0, ty: -5 * Math.abs(Math.sin(TAU * t / 1.2)) * play + 6 * ev * settle + 3 * ev },
      grandma: { cx: J[0], cy: J[1], rot: (2.2 * wob * ev) * Math.PI / 180, tx: 0, ty: -3 * Math.sin(TAU * t / 0.6) * play },
      girl: { cx: J[0], cy: J[1], rot: -1.2 * ev * Math.PI / 180, tx: 0, ty: 0 },
      grandpa: { cx: P.grandpaFeet[0], cy: P.grandpaFeet[1], rot: (2.6 * help) * Math.PI / 180, tx: 18 * help, ty: -4 * Math.abs(Math.sin(TAU * t / 1.2)) * play },
      grandpaArm: { cx: P.grandpaShoulder[0], cy: P.grandpaShoulder[1], rot: (11 * Math.sin(TAU * t / 1.1) * play - 14 * help) * Math.PI / 180 },
      boy: { cx: P.boyFeet[0], cy: P.boyFeet[1], rot: (1.5 * help) * Math.PI / 180, tx: 12 * help, ty: -22 * Math.max(0, Math.sin(TAU * t / 0.9)) * play },
      hip: seg(t, 6.5, 7.1) * (1 - seg(t, 11.0, 11.8) * 0.6),
      inset: seg(t, 7.3, 7.9) * (1 - seg(t, 9.8, 10.4)),
      zoom: 1 + 0.14 * seg(t, 6.4, 7.6) * (1 - seg(t, 9.4, 10.4)),
      invite: seg(t, STORY.inviteAt - 0.4, STORY.inviteAt + 0.6),
    };
  }

  draw(t) {
    if (!this.ready) return;
    const c = this.canvas, dpr = Math.min(devicePixelRatio || 1, 2);
    const vw = c.clientWidth, vh = c.clientHeight; if (!vw || !vh) return;
    if (c.width !== Math.round(vw * dpr) || c.height !== Math.round(vh * dpr)) { c.width = Math.round(vw * dpr); c.height = Math.round(vh * dpr); }
    const g = c.getContext('2d'); const [W, H] = this.meta.size; const P = this.meta.pivots; const p = this.pose(t);
    const portrait = vh > vw;
    // Landscape: show the WHOLE family (contain) over a blurred, cover-fitted extension of the same garden.
    // Portrait: cover-fit centred on the grandmother and granddaughter.
    let s = portrait ? Math.min((vw / W) * 1.12, vh / H) : Math.min(vw / W, vh / H);
    if (!portrait && this.inviteSide) s = Math.min(s, vw * 0.56 / W) + (Math.min(vw / W, vh / H) - Math.min(s, vw * 0.56 / W)) * (1 - p.invite);
    s *= p.zoom;
    const z = (p.zoom - 1) / 0.14;
    const focus = [lerp(W / 2, P.grandmaHip[0], z), lerp(H / 2, P.grandmaHip[1], z)];
    const fx = portrait ? 0.5 : lerp(0.5, 0.29, p.invite), fy = portrait ? lerp(0.42, 0.3, p.invite) : 0.5;
    let ox = vw * fx - focus[0] * s, oy = vh * fy - focus[1] * s;
    if (W * s >= vw) ox = Math.min(0, Math.max(vw - W * s, ox));
    if (H * s >= vh) oy = Math.min(0, Math.max(vh - H * s, oy));
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, vw, vh);
    { // blurred garden extension behind (cached per size)
      const key = vw + 'x' + vh;
      if (this._bgKey !== key) {
        const o = document.createElement('canvas'); o.width = Math.ceil(vw / 4); o.height = Math.ceil(vh / 4); const og = o.getContext('2d');
        const cs = Math.max(o.width / W, o.height / H); og.filter = 'blur(6px)'; og.drawImage(this.plate, (o.width - W * cs) / 2, (o.height - H * cs) / 2, W * cs, H * cs);
        this._bg = o; this._bgKey = key;
      }
      g.drawImage(this._bg, 0, 0, vw, vh);
    }
    g.save(); g.translate(ox, oy); g.scale(s, s);
    const still = this.still && this.stillImg;
    if (this._featherStill !== !!still) this._feather = null;
    if (!this._feather) { // plate with feathered edges so it melts into the blurred extension
      this._featherStill = !!still;
      const o = document.createElement('canvas'); o.width = W; o.height = H; const og = o.getContext('2d'); og.drawImage(still ? this.stillImg : this.plate, 0, 0, W, H);
      og.globalCompositeOperation = 'destination-in';
      const lg = og.createLinearGradient(0, 0, W, 0); lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(0.06, '#000'); lg.addColorStop(0.94, '#000'); lg.addColorStop(1, 'rgba(0,0,0,0)');
      og.fillStyle = lg; og.fillRect(0, 0, W, H);
      const vg = og.createLinearGradient(0, 0, 0, H); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(0.07, '#000'); vg.addColorStop(0.95, '#000'); vg.addColorStop(1, 'rgba(0,0,0,0)');
      og.fillStyle = vg; og.fillRect(0, 0, W, H); this._feather = o;
    }
    g.drawImage(this._feather, 0, 0, W, H);
    const L = this.meta.layers;
    const put = (name, ...tr) => {
      g.save();
      for (const x of tr) { if (!x) continue; g.translate((x.tx || 0) + x.cx, (x.ty || 0) + x.cy); g.rotate(x.rot || 0); g.translate(-x.cx, -x.cy); }
      g.drawImage(this.img[name], L[name].x, L[name].y); g.restore();
    };
    if (still) { g.restore(); if (p.invite > 0) { g.fillStyle = `rgba(249,247,234,${0.18 * p.invite})`; g.fillRect(0, 0, vw, vh); } return; }
    put('boy', p.boy);
    put('grandpaArm', p.grandpa, p.grandpaArm);
    put('grandpa', p.grandpa);
    put('girl', p.pair, p.girl);
    put('grandma', p.pair, p.grandma);

    // hip highlight (non-graphic): soft brand-yellow glow + pulsing ring at her hip
    if (p.hip > 0) {
      const hip = applyTr(P.grandmaHip, p.pair, p.grandma);
      const pulse = 0.5 + 0.5 * Math.sin(TAU * t / 1.1);
      g.save(); g.globalAlpha = p.hip;
      const rg = g.createRadialGradient(hip[0], hip[1], 4, hip[0], hip[1], 120);
      rg.addColorStop(0, 'rgba(236,179,1,0.55)'); rg.addColorStop(1, 'rgba(236,179,1,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(hip[0], hip[1], 120, 0, TAU); g.fill();
      g.strokeStyle = 'rgba(236,179,1,0.95)'; g.lineWidth = 5; g.beginPath(); g.arc(hip[0], hip[1], 46 + 26 * pulse, 0, TAU); g.stroke();
      g.restore();
      if (p.inset > 0) this._drawInset(g, hip, p.inset);
    }
    g.restore();
    // calm veil behind the invitation
    if (p.invite > 0) {
      g.fillStyle = `rgba(249,247,234,${0.18 * p.invite})`; g.fillRect(0, 0, vw, vh);
    }
  }

  // Brief internal cutaway: a simplified proximal femur outline with a fracture line.
  _drawInset(g, hip, a) {
    const cx = hip[0] + 190, cy = hip[1] - 120, r = 105;
    g.save(); g.globalAlpha = a;
    g.strokeStyle = 'rgba(39,51,138,0.6)'; g.lineWidth = 3; g.setLineDash([6, 6]);
    g.beginPath(); g.moveTo(hip[0] + 30, hip[1] - 20); g.lineTo(cx - r * 0.7, cy + r * 0.7); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(255,255,255,0.94)'; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
    g.strokeStyle = '#27338a'; g.lineWidth = 4; g.stroke();
    g.save(); g.beginPath(); g.arc(cx, cy, r - 6, 0, TAU); g.clip();
    g.translate(cx - 10, cy + 10); g.scale(1.05, 1.05);
    // femur: head, neck, trochanter, shaft (glassy line art)
    g.fillStyle = 'rgba(214,226,240,0.9)'; g.strokeStyle = '#27338a'; g.lineWidth = 3;
    g.beginPath(); g.arc(-38, -46, 26, 0, TAU); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(-22, -30); g.quadraticCurveTo(0, -8, 22, -32); g.quadraticCurveTo(40, -46, 44, -24); g.lineTo(34, 8); g.lineTo(26, 120); g.lineTo(-4, 120); g.lineTo(-6, 18); g.quadraticCurveTo(-18, 6, -40, -22); g.closePath(); g.fill(); g.stroke();
    // trabecular dots
    g.fillStyle = 'rgba(39,51,138,0.25)'; for (let i = 0; i < 26; i++) { const x = -4 + (i * 37 % 34), y = -10 + (i * 53 % 120); g.beginPath(); g.arc(x, y, 2.5, 0, TAU); g.fill(); }
    // fracture line across the neck, brand yellow
    g.strokeStyle = '#ecb301'; g.lineWidth = 5; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(-26, -6); g.lineTo(-16, -20); g.lineTo(-8, -10); g.lineTo(2, -26); g.lineTo(10, -16); g.stroke();
    g.restore(); g.restore();
  }
}

function lerp(a, b, t) { return a + (b - a) * Math.max(0, Math.min(1, t)); }
function applyTr(pt, ...trs) { // apply transforms in the same order as drawing
  let [x, y] = pt;
  for (let i = trs.length - 1; i >= 0; i--) { const tr = trs[i]; const c = Math.cos(tr.rot || 0), s = Math.sin(tr.rot || 0); const dx = x - tr.cx, dy = y - tr.cy; x = tr.cx + dx * c - dy * s + (tr.tx || 0); y = tr.cy + dx * s + dy * c + (tr.ty || 0); }
  return [x, y];
}
