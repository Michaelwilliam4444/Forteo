// Downloadable thank-you badge: draws the results-screen medal to a 1080×1350 PNG.
const TAU = Math.PI * 2;
const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

function wrap(g, text, maxW) {
  const words = text.split(/\s+/), lines = []; let cur = '';
  for (const w of words) { const t = cur ? cur + ' ' + w : w; if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur); return lines;
}
function fit(g, text, maxW, size, weight = 500) { let s = size; do { g.font = `${weight} ${s}px Oswald, 'Arial Narrow', sans-serif`; s -= 2; } while (g.measureText(text).width > maxW && s > 24); }

export async function drawBadge({ name, thanks, steps = 5, total = 5, assetBase = 'assets/', date = new Date() }) {
  try { await Promise.all(['400', '500', '600'].map(w => document.fonts.load(`${w} 40px Oswald`))); } catch { /* fallback fonts */ }
  const eva = await load(assetBase + 'logo-eva.png');
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  // ground
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, '#f9f7ea'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ecb301'; g.fillRect(0, 0, W, 14); g.fillRect(0, H - 14, W, 14);
  // medal
  const cx = W / 2, cy = 470, R = 330;
  g.save(); g.shadowColor = 'rgba(39,51,138,.25)'; g.shadowBlur = 50; g.shadowOffsetY = 18;
  const ring = g.createConicGradient ? g.createConicGradient(-2.2, cx, cy) : null;
  if (ring) { for (const [o, col] of [[0, '#f6d257'], [0.17, '#ecb301'], [0.33, '#c98f00'], [0.5, '#f6d257'], [0.67, '#ecb301'], [0.83, '#c98f00'], [1, '#f6d257']]) ring.addColorStop(o, col); }
  g.fillStyle = ring || '#ecb301'; g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill(); g.restore();
  g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, R - 4, 0, TAU); g.stroke();
  const inner = g.createRadialGradient(cx, cy - 110, 20, cx, cy, R - 30); inner.addColorStop(0, '#3a4ba8'); inner.addColorStop(0.6, '#27338a'); inner.addColorStop(1, '#1b2466');
  g.fillStyle = inner; g.beginPath(); g.arc(cx, cy, R - 30, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, R - 34, 0, TAU); g.stroke();
  // title (the Forteo logo was removed from the badge on 23 Nov)
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 112px Oswald, 'Arial Narrow', sans-serif`; if ('letterSpacing' in g) g.letterSpacing = '6px';
  g.fillText('THANK YOU', cx, cy - 70); if ('letterSpacing' in g) g.letterSpacing = '0px';
  // journey steps
  const dot = 30, gap = 16, sx = cx - (total * dot + (total - 1) * gap) / 2 + dot / 2;
  for (let i = 0; i < total; i++) {
    g.beginPath(); g.arc(sx + i * (dot + gap), cy + 60, dot / 2, 0, TAU);
    g.fillStyle = i < steps ? '#7ebd00' : 'rgba(255,255,255,.22)'; g.fill();
    if (i < steps) { g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 4; g.stroke(); }
  }
  g.fillStyle = 'rgba(255,255,255,.9)'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `500 28px Oswald, 'Arial Narrow', sans-serif`; if ('letterSpacing' in g) g.letterSpacing = '3px';
  g.fillText('FROM FRACTURE TO PREVENTION', cx, cy + 128);
  if ('letterSpacing' in g) g.letterSpacing = '0px';
  // ribbon with the doctor's name
  const ry = cy + R - 40, rh = 112, rw = 880, rx = cx - rw / 2;
  g.fillStyle = '#5d8f00';
  g.beginPath(); g.moveTo(rx - 70, ry + 30); g.lineTo(rx + 40, ry + 30); g.lineTo(rx + 40, ry + rh + 30); g.lineTo(rx - 70, ry + rh + 30); g.lineTo(rx - 30, ry + 30 + rh / 2); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(rx + rw + 70, ry + 30); g.lineTo(rx + rw - 40, ry + 30); g.lineTo(rx + rw - 40, ry + rh + 30); g.lineTo(rx + rw + 70, ry + rh + 30); g.lineTo(rx + rw + 30, ry + 30 + rh / 2); g.closePath(); g.fill();
  g.save(); g.shadowColor = 'rgba(0,0,0,.18)'; g.shadowBlur = 24; g.shadowOffsetY = 10;
  g.fillStyle = '#7ebd00'; g.beginPath(); g.roundRect(rx, ry, rw, rh, 12); g.fill(); g.restore();
  g.fillStyle = '#ffffff'; fit(g, name, rw - 60, 64); g.fillText(name, cx, ry + rh / 2 + 2);
  // thank-you line
  g.fillStyle = '#27338a'; g.font = `500 58px Oswald, 'Arial Narrow', sans-serif`;
  const lines = wrap(g, thanks, 900); let ty = ry + rh + 120;
  for (const l of lines) { g.fillText(l, cx, ty); ty += 74; }
  // footer
  g.fillStyle = '#5b6079'; g.font = `400 28px Oswald, 'Arial Narrow', sans-serif`;
  g.fillText(date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Cairo' }), cx, H - 200);
  if (eva) { const ew = 150, eh = ew * eva.height / eva.width; g.drawImage(eva, cx - ew / 2, H - 40 - eh, ew, eh); }
  return c;
}

export async function downloadBadge(opts) {
  const canvas = await drawBadge(opts);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const filename = `Forteo-thank-you-badge-${opts.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}.png`;
  // Inside a claude.ai artifact preview, saves go through the viewer's downloads capability.
  const dl = window.claude?.use ? await window.claude.use('downloads').catch(() => null) : null;
  if (dl) { await dl.save({ filename, data: blob }); return 'saved'; }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000); return 'saved';
}
