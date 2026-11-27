// Builds a static, server-less preview (for review links). Results stay on the device.
import fs from 'node:fs'; import path from 'node:path';
const OUT = process.argv[2] || 'dist-preview';
fs.rmSync(OUT, { recursive: true, force: true });
const cp = (src, dst = src) => { fs.mkdirSync(path.dirname(path.join(OUT, dst)), { recursive: true }); fs.cpSync(src.startsWith('shared') ? src : path.join('public', src), path.join(OUT, dst), { recursive: true }); };
for (const p of ['js/app.js', 'js/scene.js', 'js/sync.js', 'js/fallback2d.js', 'js/family.js', 'js/badge.js', 'js/leaderboard.js', 'vendor', 'config/questions.json', 'assets/logo-forteo.png', 'assets/logo-eva.png', 'assets/family', 'assets/pen', 'assets/model', 'fonts']) cp(p);
cp('shared/engine.js'); cp('shared/ranking.js');
for (const b of ['hip-meshes.bin', 'hip-volumes.bin']) { const p = path.join(OUT, 'assets/model', b); fs.writeFileSync(p + '.txt', fs.readFileSync(p).toString('base64')); fs.rmSync(p); }
let html = fs.readFileSync('public/index.html', 'utf8');
const css = fs.readFileSync('public/css/app.css', 'utf8').replaceAll("url('../fonts/", "url('fonts/");
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace('<button id="btn-start" class="btn-primary" type="submit" disabled>Preparing the hip model…</button>', '<button id="btn-start" class="btn-primary" type="submit" disabled>Preparing the hip model…</button>\n        <p class="hcp preview-note">Review preview: no server is attached, so results stay on this device. Admin and Excel export run on the full server build.</p>')
  .replace('<script type="module" src="js/app.js"></script>', '<script>window.FH_PREVIEW = true; window.FH_BIN_B64 = true;</script>\n<script type="module" src="js/app.js"></script>');
const page = `<title>Forteo Hip Challenge</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}
.preview-note { color: var(--blue); font-weight: 600; }
</style>
${body}`;
fs.writeFileSync(path.join(OUT, 'index.html'), page);
const list = []; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : list.push(path.relative(OUT, p)); } }; walk(OUT);
fs.writeFileSync(path.join(OUT, 'files.json'), JSON.stringify(list.filter(f => f !== 'index.html' && f !== 'files.json')));
console.log(list.length, 'files');
