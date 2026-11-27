// Browser acceptance tests (revised brief, 9 Nov 2026).
// Usage: BASE=http://localhost:3000 ADMIN_PASSWORD=... node tests/e2e.mjs
// Writes screenshots, recordings and results to docs/evidence/.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.ADMIN_PASSWORD;
const OUT = path.resolve('docs/evidence'); fs.mkdirSync(OUT, { recursive: true });
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const results = [];
const check = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const run = (id) => !ONLY || ONLY.has(id);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const config = await (await fetch(`${BASE}/config/questions.json`)).json();
const Q = Object.fromEntries([...config.primaryQuestions, ...config.backupQuestions].map(q => [q.id, q]));
const INVITE = 'Help the lady in her journey from Fracture to Prevention';

async function newPage(opts = {}) {
  const vp = opts.viewport || { width: 1366, height: 768 };
  const ctx = await browser.newContext({ viewport: vp, reducedMotion: opts.reducedMotion || 'no-preference', ...(opts.video ? { recordVideo: { dir: OUT, size: vp } } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('  pageerror:', e.message));
  if (opts.block) await page.route(opts.block, r => r.abort());
  await page.goto(BASE + '/' + (opts.query || ''));
  await page.waitForFunction(() => window.__ready || window.__bootError, null, { timeout: 120000 });
  await page.evaluate(() => { // count every time the family intro becomes visible
    window.__familyShows = document.getElementById('scr-family').hidden ? 0 : 1; const el = document.getElementById('scr-family'); let vis = !el.hidden;
    new MutationObserver(() => { if (!el.hidden && !vis) window.__familyShows++; vis = !el.hidden; }).observe(el, { attributes: true });
  });
  return { ctx, page };
}
const st = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__fh.state)));
const sceneParams = (page) => page.evaluate(() => ({ gap: window.__fh.scene.gap, pore: window.__fh.scene.pore, visual: window.__fh.scene.visual }));
const visible = (page, id) => page.evaluate((id) => { const e = document.getElementById(id); if (!e || e.hidden) return false; let n = e; while (n) { if (n.hidden || getComputedStyle(n).visibility === 'hidden' || getComputedStyle(n).display === 'none') return false; n = n.parentElement; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }, id);
const rect = (page, id) => page.evaluate((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom }; }, id);
const score = (s) => s.stageAwarded.filter(Boolean).length * 28;
const GAP = [1, 0.8, 0.6, 0.4, 0.2, 0], PORE = [1, 0.8, 0.6, 0.4, 0.2, 0];

async function register(page, name = 'Dr. Test') {
  if (!(await visible(page, 'invitation'))) await page.click('#btn-skip-intro');
  await page.waitForSelector('#invitation:not([hidden])');
  await page.click('#btn-begin');
  await page.fill('#f-name', name); await page.fill('#f-mobile', '+20 0100 555 1234');
  await page.check('#f-consent'); await page.click('#btn-start');
  await page.waitForFunction(() => window.__fh.state?.phase === 'QUESTION_PRIMARY');
}
async function waitQuestionReady(page) { await page.waitForFunction(() => { const b = document.querySelector('#q-options .opt'); return b && !b.disabled && /QUESTION/.test(window.__fh.phase); }, null, { timeout: 60000 }); }

async function answer(page, correct, { mode = 'skip', thinkMs = 0, checks = true, label = '' } = {}) {
  await waitQuestionReady(page);
  const before = await st(page); const pBefore = await sceneParams(page);
  const q = Q[before.presentedQuestionId];
  const opt = correct ? q.correctOptionId : q.options.find(o => o.id !== q.correctOptionId).id;
  if (thinkMs) await page.waitForTimeout(thinkMs);
  await page.evaluate(() => { // record what is on screen at every phase change (robust to slow renderers)
    window.__animStarted = null; window.__phaseLog = [];
    const app = document.getElementById('app');
    new MutationObserver(() => { const r = document.getElementById('bone-stage').getBoundingClientRect();
      window.__phaseLog.push({ phase: app.dataset.phase, full: app.classList.contains('bone-full'), milestone: !document.getElementById('milestone').hidden,
        panelHidden: getComputedStyle(document.getElementById('panel')).visibility === 'hidden', family: !document.getElementById('scr-family').hidden, w: r.width, h: r.height }); })
      .observe(app, { attributes: true, attributeFilter: ['data-phase'] });
  });
  await page.click(`#q-options .opt[data-id="${opt}"]`);
  await page.click('#btn-submit');
  await page.waitForFunction(() => ['BONE_RESULT', 'MILESTONE', 'FEEDBACK'].includes(window.__fh.phase));
  if (correct) {
    await page.waitForFunction(() => window.__animStarted || window.__fh.phase === 'MILESTONE', null, { timeout: 60000 });
    if (mode === 'skip') await page.evaluate(() => document.getElementById('btn-skip-anim').click());
    await page.waitForFunction(() => window.__fh.phase === 'MILESTONE', null, { timeout: 90000 });
    if (checks) {
      const vp = page.viewportSize(); const log = await page.evaluate(() => window.__phaseLog);
      const br = log.find(e => e.phase === 'BONE_RESULT'), mi = log.findIndex(e => e.phase === 'MILESTONE'), bi = log.findIndex(e => e.phase === 'BONE_RESULT');
      check(`${label} correct: question UI gone, hip fills viewport, no family, milestone only after the animation`,
        br && br.full && br.panelHidden && !br.family && !br.milestone && Math.abs(br.w - vp.width) < 1 && Math.abs(br.h - vp.height) < 1 && bi >= 0 && mi > bi, JSON.stringify(log));
    }
    if (checks && mode !== 'skip') {
      const tr = await page.evaluate(() => window.__fh.scene.trace || []);
      const a = before.displayedVisualStep, b = a + 1, first = tr[0] || [], last = tr[tr.length - 1] || [];
      // the timeline's own interpolation at fixed fractions (independent of how fast the test GPU renders)
      const curve = await page.evaluate(([a, b]) => [0.3, 0.5, 0.65, 0.8, 0.95].map(t => window.__fh.scene.paramsAt(a, b, t)), [a, b]);
      const cv = [[GAP[a], PORE[a]], ...curve.map(c => [+c.gap.toFixed(4), +c.pore.toFixed(4)]), [GAP[b], PORE[b]]];
      const isMono = (arr) => arr.every((v, i) => i === 0 || (v[0] <= arr[i - 1][0] + 1e-6 && v[1] <= arr[i - 1][1] + 1e-6));
      const mid = [...tr, ...cv].filter(([g, p]) => g < GAP[a] - 1e-3 && g > GAP[b] + 1e-3 && p < PORE[a] - 1e-3 && p > PORE[b] + 1e-3).length;
      const mono = isMono(tr) && isMono(cv); // rendered frames and the timeline curve each move one way only
      check(`${label} correct: gap AND pores interpolate together from the previous state (${GAP[a]}/${PORE[a]} → ${GAP[b]}/${PORE[b]})`,
        first[0] === GAP[a] && first[1] === PORE[a] && Math.abs(last[0] - GAP[b]) < 1e-3 && Math.abs(last[1] - PORE[b]) < 1e-3 && mid >= 1 && mono,
        `${tr.length} rendered frames + ${curve.length} timeline samples, ${mid} intermediate, first ${JSON.stringify(first)}, last ${JSON.stringify(last)}`);
    }
  } else {
    await page.waitForFunction(() => window.__fh.phase === 'FEEDBACK');
    if (checks) {
      const pAfter = await sceneParams(page); const full = await page.evaluate(() => document.getElementById('app').classList.contains('bone-full'));
      check(`${label} wrong: inline feedback, no full-screen repair, gap and pores unchanged, no step message`, !full && !(await visible(page, 'milestone')) && (await visible(page, 'fb-box')) && pAfter.gap === pBefore.gap && pAfter.pore === pBefore.pore && !(await page.evaluate(() => window.__animStarted)) && !/done in her journey/.test(await page.textContent('#fb-box')),
        `before ${JSON.stringify(pBefore)} after ${JSON.stringify(pAfter)}`);
    }
  }
  const after = await st(page);
  const msg = correct ? await page.textContent('#ms-title') : null;
  return { before, after, q, delta: score(after) - score(before), msg };
}
async function cont(page) {
  await page.waitForTimeout(450);
  const ph = await page.evaluate(() => window.__fh.phase);
  await page.click(ph === 'MILESTONE' ? '#btn-ms-continue' : '#btn-fb-continue');
  await page.waitForFunction((ph) => window.__fh.phase !== ph, ph);
}
async function playPlan(page, plan, opts = {}) { const out = []; for (const c of plan) { out.push(await answer(page, c, opts)); await cont(page); } return out; }

// ---------- 1. Opening story → invitation → registration → stacked quiz ----------
if (run('story')) {
  const { ctx, page } = await newPage({ video: true });
  check('Landing page opens on FAMILY_INTRO with the family photograph', (await page.evaluate(() => window.__fh.phase)) === 'FAMILY_INTRO' && (await page.evaluate(() => Object.keys(window.__fh.family.img || {}).length)) === 5);
  await page.waitForSelector('#invitation:not([hidden])', { timeout: 5000 });
  check('Landing page is static: invitation shown at once, no skip button, no animation frames running', await page.evaluate(async () => {
    const c = document.getElementById('family-canvas'), a = c.toDataURL(); await new Promise(r => setTimeout(r, 1500));
    return a === c.toDataURL() && document.getElementById('btn-skip-intro').hidden && window.__fh.family.still === true; }));
  check('States the lady is suffering from an osteoporotic fracture', (await page.textContent('#invite-statement')).trim() === 'The lady is suffering from an Osteoporotic Fracture.');
  check('Home page words each start with a capital letter', await page.evaluate(() => ['invite-statement', 'invite-text'].every(id => getComputedStyle(document.getElementById(id)).textTransform === 'capitalize')));
  check('Invitation shows the exact text and Begin Her Journey', (await page.textContent('#invite-text')).trim() === INVITE && (await page.textContent('#btn-begin')).trim() === 'Begin Her Journey');
  await page.screenshot({ path: `${OUT}/02-invitation.png` });
  await page.click('#btn-begin');
  check('Begin Her Journey opens registration', await visible(page, 'scr-register'));
  await page.screenshot({ path: `${OUT}/03-register.png` });
  await page.fill('#f-name', 'Dr. Story'); await page.fill('#f-mobile', '+20 100 555 1234'); await page.check('#f-consent'); await page.click('#btn-start');
  await waitQuestionReady(page);
  const bone = await rect(page, 'bone-stage'), qb = await rect(page, 'q-box'), vp = page.viewportSize();
  check('Start Quiz → question 1 with the damaged hip above it (stacked, both visible), no intro replay',
    bone.b <= qb.y + 1 && bone.h > vp.height * 0.35 && (await visible(page, 'q-box')) && !(await visible(page, 'scr-family')) && (await sceneParams(page)).gap === 1, `bone ${bone.y}-${bone.b}, question from ${qb.y}`);
  await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/04-quiz-stacked.png` });
  const vpath = await page.video().path(); await ctx.close(); fs.renameSync(vpath, `${OUT}/rec-opening-story.webm`);
}

// ---------- 2. First success (recorded), successful backup (recorded), fifth step (recorded) ----------
if (run('record')) {
  const { ctx, page } = await newPage({ video: true });
  await register(page, 'Dr. Recording');
  const r1 = await answer(page, true, { mode: 'natural', label: 'First success' });
  check('First success: +28 once, milestone "Step 1 done in her journey" only after animation', r1.delta === 28 && r1.msg === 'Step 1 done in her journey' && r1.after.displayedVisualStep === 1);
  await page.waitForTimeout(800); await page.screenshot({ path: `${OUT}/05-milestone-step1.png` });
  await cont(page);
  check('After the milestone the stacked quiz returns at the new state', (await visible(page, 'q-box')) && !(await page.evaluate(() => document.getElementById('app').classList.contains('bone-full'))) && (await sceneParams(page)).pore === 0.8 && (await sceneParams(page)).gap === 0.8);
  const w = await answer(page, false, { label: 'Primary wrong' });
  await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/06-feedback-wrong-inline.png` });
  await cont(page);
  const sb = await st(page);
  check('Backup offered for the same step', sb.phase === 'QUESTION_BACKUP' && sb.primaryStageIndex === 1 && sb.backupCursor === 1);
  const b = await answer(page, true, { mode: 'natural', label: 'Successful backup' });
  check('Successful backup: completes the same step without duplicate points, "Step 2 done in her journey"', b.delta === 28 && b.msg === 'Step 2 done in her journey' && score(b.after) === 56);
  await cont(page);
  await answer(page, true, { checks: false }); await cont(page);
  await answer(page, true, { checks: false }); await cont(page);
  const f = await answer(page, true, { mode: 'natural', label: 'Fifth step' });
  check('Fifth step: "Step 5 done in her journey", 140, state 5 (gap 0, pores closed)', f.msg === 'Step 5 done in her journey' && score(f.after) === 140 && f.after.displayedGap === 0 && f.after.displayedPore === 0);
  await page.waitForTimeout(800); await page.screenshot({ path: `${OUT}/07-milestone-step5.png` });
  const heal = await page.evaluate(() => { const sc = window.__fh.scene; return { healed: sc.healed, intact: sc.parts.rIntact.pivot.visible, broken: ['rBase', 'wedge', 'chip'].some(n => sc.parts[n].pivot.visible), debris: sc.debris.material.opacity }; });
  check('After the fifth step the fracture is fully healed: one intact femur, no fragments, no debris', heal.healed && heal.intact && !heal.broken && heal.debris === 0, JSON.stringify(heal));
  const streamSeen = await page.evaluate(() => (window.__fh.scene.trace || []).length > 0);
  check('Pen repair stream ran during the fifth-step animation', streamSeen);
  await cont(page);
  await page.waitForTimeout(800); await page.screenshot({ path: `${OUT}/08-results.png` });
  check('Family appeared only on the landing page', (await page.evaluate(() => window.__familyShows)) === 1);
  const vpath = await page.video().path(); await ctx.close(); fs.renameSync(vpath, `${OUT}/rec-first-backup-fifth.webm`);
}

// ---------- 3. Scoring + message numbering ----------
if (run('scoring')) {
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Perfect');
    const rs = await playPlan(page, [1, 1, 1, 1, 1], { checks: false }); const s = await st(page);
    check('Five primary correct → 140, five advances, zero backups, messages Step 1..5', score(s) === 140 && s.backupCursor === 0 && rs.map(r => r.msg).join('|') === [1, 2, 3, 4, 5].map(n => `Step ${n} done in her journey`).join('|'));
    await page.click('#btn-new'); await page.waitForFunction(() => window.__fh.phase === 'FAMILY_INTRO');
    const text = await page.evaluate(() => document.body.innerText + [...document.querySelectorAll('input')].map(i => i.value).join('|'));
    check('New Participant returns to FAMILY_INTRO and clears personal data', !text.includes('Dr. Perfect') && !text.includes('555 1234') && (await page.evaluate(() => localStorage.getItem('fh.active.v2'))) === null);
    await ctx.close(); }
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Recovery');
    const rs = await playPlan(page, [1, 1, 0, 1, 1, 1], { checks: false }); const s = await st(page);
    check('4 primary + 1 recovery → 140, 5 advances, 1 backup, 6 attempts', score(s) === 140 && s.backupCursor === 1 && s.attempts.length === 6 && rs.filter(r => r.msg).map(r => r.msg.slice(5, 6)).join('') === '12345');
    await ctx.close(); }
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Lost Step');
    const rs = await playPlan(page, [1, 1, 0, 0, 1, 1], { checks: false }); const s = await st(page);
    check('4 primary + failed recovery → 112, 4 advances; messages numbered by successes (1,2,3,4)', score(s) === 112 && s.targetVisualStep === 4 && rs.filter(r => r.msg).map(r => r.msg.slice(5, 6)).join('') === '1234');
    await page.waitForTimeout(600);
    check('Results show actual steps completed out of five', (await page.textContent('#r-stages')).trim() === '4 / 5');
    await ctx.close(); }
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Zero');
    await playPlan(page, [0, 0, 0, 0, 0, 0, 0, 0], { checks: false }); const s = await st(page);
    const ids = s.attempts.map(a => a.questionId);
    check('All wrong → 0, bone unchanged, 8 attempts, no repeats, backups exhausted for steps 4–5', score(s) === 0 && s.displayedGap === 1 && s.displayedPore === 1 && s.attempts.length === 8 && new Set(ids).size === 8 && s.attempts.slice(6).every(a => a.kind === 'primary'));
    await ctx.close(); }
}

// ---------- 4. Timing, abuse, restore ----------
if (run('robust')) {
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Timing');
    const think = [1200, 800, 1500, 900, 1000, 700], plan = [1, 1, 0, 1, 1, 1];
    for (let i = 0; i < plan.length; i++) { await answer(page, plan[i], { thinkMs: think[i], mode: i === 0 ? 'natural' : 'skip', checks: false }); await page.waitForTimeout(1500); await cont(page); }
    const s = await st(page), expected = think.reduce((a, b) => a + b, 0), over = s.totalAnswerMs - expected;
    check('Answer time excludes animation, milestone and feedback', over >= 0 && over < 6 * 450, `measured ${s.totalAnswerMs} ms vs think ${expected} ms`);
    await ctx.close(); }
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Abuse'); await waitQuestionReady(page);
    const q = Q[(await st(page)).presentedQuestionId];
    await page.click(`#q-options .opt[data-id="${q.correctOptionId}"]`);
    await page.evaluate(() => { const b = document.getElementById('btn-submit'); b.click(); b.click(); b.click(); for (let i = 0; i < 6; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await page.waitForTimeout(150);
    let s = await st(page);
    check('Double-tap Submit + repeated Enter: one attempt, +28 once', s.attempts.length === 1 && score(s) === 28);
    await page.reload(); await page.waitForFunction(() => window.__ready);
    s = await st(page);
    check('Refresh mid-animation: resumes at the milestone with saved gap/pores, no family replay', s.phase === 'MILESTONE' && score(s) === 28 && s.interrupted && !(await visible(page, 'scr-family')) && (await sceneParams(page)).pore === 0.8);
    await cont(page); await waitQuestionReady(page);
    for (const vp of [{ width: 768, height: 1024 }, { width: 1366, height: 768 }]) await page.setViewportSize(vp);
    await page.waitForTimeout(400);
    const p1 = await sceneParams(page);
    check('Resize keeps the saved gap/pore state on the next question', p1.gap === 0.8 && p1.pore === 0.8);
    const q1 = Q[(await st(page)).presentedQuestionId];
    await page.click(`#q-options .opt[data-id="${q1.correctOptionId}"]`); await page.click('#btn-submit');
    await page.waitForFunction(() => window.__animStarted);
    await page.setViewportSize({ width: 768, height: 1024 }); await page.waitForTimeout(200); await page.setViewportSize({ width: 1366, height: 768 });
    await page.evaluate(() => { const b = document.getElementById('btn-skip-anim'); b.click(); b.click(); });
    await page.waitForFunction(() => window.__fh.phase === 'MILESTONE');
    s = await st(page);
    check('Resize + double Skip during animation: exact target pose, no duplicate award', score(s) === 56 && (await sceneParams(page)).pore === 0.6 && (await sceneParams(page)).gap === 0.6);
    await cont(page); await answer(page, false, { checks: false }); await cont(page);
    const sb = await st(page); await page.reload(); await page.waitForFunction(() => window.__ready);
    const sb2 = await st(page);
    check('Refresh on a backup question: same backup, none extra consumed, bone restored', sb2.presentedQuestionId === sb.presentedQuestionId && sb2.backupCursor === sb.backupCursor && (await sceneParams(page)).pore === 0.6);
    await ctx.close(); }
}

// ---------- 5. Viewports ----------
if (run('viewports')) for (const [w, h] of [[390, 844], [768, 1024], [1366, 768], [1920, 1080], [3840, 2160]]) {
  const { ctx, page } = await newPage({ viewport: { width: w, height: h } });
  await page.evaluate(() => { const f = window.__fh.family; f.stop(); f.draw(1.2); }); await page.screenshot({ path: `${OUT}/09-story-${w}x${h}.png` });
  await register(page, 'Dr. Viewport'); await waitQuestionReady(page); await page.waitForTimeout(500);
  const bone = await rect(page, 'bone-stage'), panel = await rect(page, 'panel');
  const noClip = await page.evaluate(() => { const p = document.getElementById('panel'); return p.scrollHeight <= p.clientHeight + 1 || getComputedStyle(p).overflowY === 'auto'; });
  check(`${w}×${h}: stacked quiz — hip above, question below, no overlap`, bone.b <= panel.y + 1 && bone.h > 120 && noClip, `bone ${Math.round(bone.y)}–${Math.round(bone.b)}, panel from ${Math.round(panel.y)}`);
  await page.screenshot({ path: `${OUT}/10-quiz-${w}x${h}.png` });
  const q = Q[(await st(page)).presentedQuestionId];
  await page.click(`#q-options .opt[data-id="${q.correctOptionId}"]`); await page.click('#btn-submit');
  await page.waitForFunction(() => window.__animStarted, null, { timeout: 60000 });
  await page.waitForFunction(() => { const sc = window.__fh.scene; return window.__fh.phase === 'MILESTONE' || sc.pen.position.distanceTo(sc.penHome) < 0.12; }, null, { timeout: 90000 });
  const m = await page.evaluate(() => {
    const sc = window.__fh.scene, V = sc.pen.position.constructor; const cv = sc.renderer.domElement.getBoundingClientRect(); sc.pen.updateMatrixWorld();
    const pts = [...[-0.45, 0.6].map(y => sc.pen.localToWorld(new V(0, y, 0))), new V(-1.03, -0.22, 0.02), new V(-1.43, -0.36, 0), new V(-1.3, -0.86, 0), new V(-1.25, -1.45, 0)];
    return { cv: [cv.width, cv.height], proj: pts.map(v => { const c = v.clone().project(sc.camera); return [+c.x.toFixed(2), +c.y.toFixed(2)]; }) };
  });
  check(`${w}×${h}: animation fills the viewport; fracture region and pen in frame`, Math.abs(m.cv[0] - w) < 1 && Math.abs(m.cv[1] - h) < 1 && m.proj.every(([x, y]) => Math.abs(x) <= 0.99 && Math.abs(y) <= 0.99), JSON.stringify(m.proj));
  await page.screenshot({ path: `${OUT}/11-anim-${w}x${h}.png` });
  await ctx.close();
}

// ---------- 6. Reduced motion, fallbacks, offline, admin ----------
if (run('misc')) {
  { const { ctx, page } = await newPage({ reducedMotion: 'reduce' });
    await page.waitForSelector('#invitation:not([hidden])', { timeout: 5000 }).catch(() => {});
    check('Reduced motion: lands directly on the invitation', await visible(page, 'invitation'));
    await register(page, 'Dr. Reduced');
    const r = await answer(page, true, { mode: 'natural', checks: false });
    check('Reduced motion: shortened animation still advances gap and pores one state', r.delta === 28 && r.after.displayedPore === 0.8);
    await ctx.close(); }
  { const { ctx, page } = await newPage({ query: '?force2d' });
    await register(page, 'Dr. Fallback'); const r = await answer(page, true, { checks: false });
    check('WebGL failure → 2D bone fallback at the correct state (never the family artwork)', (await page.evaluate(() => window.__fallback === true)) && r.after.displayedVisualStep === 1 && !(await visible(page, 'scr-family')));
    await page.screenshot({ path: `${OUT}/12-fallback-2d.png` }); await ctx.close(); }
  { const { ctx, page } = await newPage({ block: '**/assets/family/**' });
    await page.waitForTimeout(500);
    check('Missing family artwork: app still reaches the invitation and the quiz', await visible(page, 'invitation'));
    await register(page, 'Dr. Missing'); check('…and question 1 opens', (await st(page)).phase === 'QUESTION_PRIMARY'); await ctx.close(); }
  { const { ctx, page } = await newPage(); await register(page, 'Dr. Offline');
    await ctx.setOffline(true);
    await playPlan(page, [1, 1, 1, 1, 0, 0], { checks: false }); await page.waitForTimeout(500);
    const sid = (await st(page)).sessionId; const txt = await page.textContent('#r-sync');
    check('Offline: result queued with visible status', /queued|Offline/i.test(txt), txt);
    await ctx.setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForFunction(() => /Saved to server/.test(document.getElementById('r-sync').textContent), null, { timeout: 20000 });
    check('Back online: queued result synchronised', true);
    if (ADMIN) {
      const login = await fetch(`${BASE}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ADMIN }) });
      const cookie = login.headers.get('set-cookie').split(';')[0];
      const list = await (await fetch(`${BASE}/api/admin/sessions?q=${sid}`, { headers: { cookie } })).json();
      check('Server re-scored the synced session (112, completed)', list.rows.length === 1 && list.rows[0].score === 112 && list.rows[0].status === 'completed');
      const x = await fetch(`${BASE}/api/admin/export.xlsx`, { headers: { cookie } }); const buf = Buffer.from(await x.arrayBuffer());
      fs.writeFileSync(`${OUT}/sample-export.xlsx`, buf);
      check('Admin Excel export is a real .xlsx', x.status === 200 && buf.subarray(0, 2).toString() === 'PK');
    }
    await ctx.close(); }
}

if (run('timer')) {
  const { ctx, page } = await newPage({ viewport: { width: 1366, height: 768 } });
  await register(page, 'Dr Timer Check'); await waitQuestionReady(page);
  await page.waitForTimeout(1600);
  const running = await page.evaluate(() => parseFloat(document.getElementById('q-timer').textContent.replace(/[^\d.]/g, '')));
  check('Each question shows a running timer', running >= 1.0 && running < 30, String(running));
  await page.click('#q-options .opt'); await page.click('#btn-submit');
  await page.waitForFunction(() => !/QUESTION/.test(window.__fh.phase));
  const shown = await page.evaluate(() => ({ t: parseFloat(document.getElementById('q-timer').textContent.replace(/[^\d.]/g, '')), done: document.getElementById('q-timer').classList.contains('done'), rec: window.__fh.state.attempts.at(-1).answerMs / 1000 }));
  check('Timer stops on submit and matches the recorded answer time', shown.done && Math.abs(shown.t - shown.rec) < 0.11, JSON.stringify(shown));
  await page.screenshot({ path: `${OUT}/question-timer.png` });
  await cont(page); await waitQuestionReady(page);
  check('Timer restarts from zero on the next question', await page.evaluate(() => parseFloat(document.getElementById('q-timer').textContent.replace(/[^\d.]/g, '')) < 1.5 && !document.getElementById('q-timer').classList.contains('done')));
  await ctx.close();
}

if (run('reset')) {
  const { ctx, page } = await newPage({ viewport: { width: 1366, height: 768 } });
  const tag = Date.now().toString(36).slice(-4);
  await page.waitForSelector('#invitation:not([hidden])');
  check('Reset button on the first page', await visible(page, 'btn-reset-first'));
  await page.click('#btn-reset-first');
  check('Reset asks for confirmation with the admin password', await visible(page, 'reset-dlg') && await visible(page, 'reset-pass'));
  await page.fill('#reset-pass', 'wrong-password'); await page.click('#reset-go');
  await page.waitForFunction(() => document.getElementById('reset-err').textContent.length > 0);
  check('Wrong password is refused and nothing is reset', /wrong/i.test(await page.textContent('#reset-err')) && await visible(page, 'reset-dlg'));
  await page.click('#reset-cancel'); check('Cancel closes the dialog', !(await visible(page, 'reset-dlg')));
  await page.click('#btn-reset-first'); await page.fill('#reset-pass', ADMIN); await page.click('#reset-go');
  await page.waitForFunction(() => document.getElementById('reset-dlg').hidden);
  const lb0 = await page.evaluate(async () => (await (await fetch('api/leaderboard?limit=50')).json()).total);
  check('After Reset the leaderboard starts from zero', lb0 === 0, String(lb0));
  await page.click('#btn-lb-open'); await page.waitForFunction(() => document.getElementById('lb-list').textContent.length > 0);
  check('Admin tab shows the empty leaderboard after Reset', /No completed challenges yet/.test(await page.textContent('#lb-list')));
  await page.click('#btn-lb-back');
  await register(page, `Dr After Reset ${tag}`); await playPlan(page, [1, 1, 1, 1, 1], { checks: false });
  await page.waitForSelector('#scr-results:not([hidden])');
  await page.waitForFunction(() => /All doctors/.test(document.getElementById('r-lb-src').textContent), null, { timeout: 15000 });
  const rows = await page.$$eval('#r-lb .lb-row', els => els.map(e => e.querySelector('.lb-name').textContent));
  check('Doctors who play after Reset appear on the leaderboard', rows.length === 1 && rows[0].startsWith(`Dr After Reset ${tag}`), rows.join(' | '));
  check('Reset button on the last (results) page', await visible(page, 'btn-reset-last'));
  await page.screenshot({ path: `${OUT}/reset-results.png` });
  await page.click('#btn-reset-last'); await page.screenshot({ path: `${OUT}/reset-dialog.png` }); await page.click('#reset-cancel');
  await ctx.close();
}

if (run('leaderboard')) {
  const { ctx, page } = await newPage({ viewport: { width: 1366, height: 900 } });
  const tag = Date.now().toString(36).slice(-4);
  // registration: name and mobile only
  await page.waitForSelector('#invitation:not([hidden])'); await page.click('#btn-begin');
  check('Registration asks only for doctor name and mobile (no affiliation, no email)', await page.evaluate(() =>
    !document.getElementById('f-aff') && [...document.querySelectorAll('#reg-form input:not([type=checkbox])')].map(i => i.id).join() === 'f-name,f-mobile'));
  await page.click('#btn-lb-open').catch(() => {});
  await page.goto(BASE + '/'); await page.waitForFunction(() => window.__ready);
  const players = [[`Dr Fast Five ${tag}`, [1, 1, 1, 1, 1], 0], [`Dr Slow Five ${tag}`, [1, 1, 1, 1, 1], 1200], [`Dr Four ${tag}`, [1, 1, 1, 1], 0]];
  const sids = {};
  for (const [i, [name, plan, think]] of players.entries()) {
    await register(page, name); await playPlan(page, plan, { thinkMs: think, checks: false });
    while ((await page.evaluate(() => window.__fh.state?.phase)) !== 'RESULTS') { await answer(page, false, { checks: false }); await cont(page); }
    await page.waitForSelector('#scr-results:not([hidden])');
    sids[name] = await page.evaluate(() => window.__fh.state.sessionId);
    await page.waitForFunction(() => /All doctors|this device/.test(document.getElementById('r-lb-src').textContent), null, { timeout: 15000 });
    if (i < players.length - 1) { await page.click('#btn-new'); await page.waitForTimeout(300); }
  }
  const rows = await page.$$eval('#r-lb .lb-row', els => els.map(e => ({ name: e.querySelector('.lb-name').textContent, you: e.classList.contains('you'), correct: e.querySelector('.lb-correct').textContent })));
  const rankOf = {};
  for (const [n, sid] of Object.entries(sids)) {
    const d = await page.evaluate(async (sid) => (await fetch('api/leaderboard?limit=1&session=' + sid)).json(), sid);
    const me = d.top.find(r => r.you) || d.you; if (me) rankOf[n] = me.rank;
  }
  const at = (n) => (n in rankOf ? rankOf[n] : -1);
  check('Results leaderboard comes from the server (all devices)', /All doctors/.test(await page.textContent('#r-lb-src')));
  check('Leaderboard: same correct count → faster doctor ranks higher', at(`Dr Fast Five ${tag}`) > -1 && at(`Dr Fast Five ${tag}`) < at(`Dr Slow Five ${tag}`), `${at(`Dr Fast Five ${tag}`)} vs ${at(`Dr Slow Five ${tag}`)}`);
  check('Leaderboard: more correct answers beat a faster time', at(`Dr Slow Five ${tag}`) > -1 && at(`Dr Slow Five ${tag}`) < at(`Dr Four ${tag}`), `${at(`Dr Slow Five ${tag}`)} vs ${at(`Dr Four ${tag}`)}`);
  check('Leaderboard highlights the current doctor and shows correct answers', rows.some(r => r.you && r.name.startsWith(`Dr Four ${tag}`) && r.correct === '4/5 correct'), JSON.stringify(rows.find(r => r.you)));
  check('Leaderboard shows no email or mobile', !/@|\+20/.test(await page.textContent('#r-lb')));
  await page.screenshot({ path: `${OUT}/results-leaderboard.png`, fullPage: true });
  // booth screen
  await page.click('#btn-new'); await page.waitForTimeout(300);
  await page.evaluate(() => { location.hash = 'leaderboard'; });
  await page.waitForTimeout(300);
  check('#leaderboard opens the leaderboard screen (booth display)', await visible(page, 'scr-leaderboard'));
  await page.waitForFunction(() => document.querySelectorAll('#lb-list .lb-row').length > 0);
  await page.screenshot({ path: `${OUT}/leaderboard-screen.png` });
  await page.click('#btn-lb-back'); check('Back from the leaderboard returns to the landing page', await visible(page, 'scr-family'));
  await page.click('#btn-lb-open'); check('Landing page "View leaderboard" opens it', await visible(page, 'scr-leaderboard'));
  const p2 = await ctx.newPage(); await p2.setViewportSize({ width: 390, height: 844 }); await p2.goto(BASE + '/#leaderboard'); await p2.waitForFunction(() => window.__ready);
  await p2.waitForFunction(() => document.querySelectorAll('#lb-list .lb-row').length > 0);
  check('Leaderboard fits a phone (no horizontal scroll)', await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p2.screenshot({ path: `${OUT}/leaderboard-390.png` });
  check('No Forteo logo image on any screen', await page.evaluate(() => ![...document.images].some(i => /logo-forteo/.test(i.src))));
  await ctx.close();
}

if (run('badge')) for (const [w, h, name, plan, expect] of [[1366, 768, 'Mona Saleh', [1, 1, 1, 1, 1], 'Dr. Mona Saleh'], [390, 844, 'Dr. Karim Adel', [1, 0, 1, 1, 0, 1, 1], 'Dr. Karim Adel']]) {
  const { ctx, page } = await newPage({ viewport: { width: w, height: h } });
  await register(page, name); await playPlan(page, plan);
  await page.waitForSelector('#scr-results:not([hidden])'); await page.waitForTimeout(1500);
  const txt = await page.evaluate(() => ({ n: document.getElementById('badge-name').textContent, t: document.getElementById('badge-thanks').textContent }));
  check(`badge ${w}: shows doctor name`, txt.n === expect, txt.n);
  check(`badge ${w}: thanks doctor by name`, txt.t === `Thank you, ${expect}, for helping osteoporosis patients.`, txt.t);
  check(`badge ${w}: badge visible`, await visible(page, 'badge'));
  const sw = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  check(`badge ${w}: no horizontal scroll`, sw);
  await page.screenshot({ path: `${OUT}/results-badge-${w}.png`, fullPage: false });
  check(`badge ${w}: no "Hip Challenge" wording on the badge`, !/hip challenge/i.test(await page.textContent('#badge')));
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#btn-badge')]);
  const file = `${OUT}/badge-download-${w}.png`; await dl.saveAs(file);
  const head = fs.readFileSync(file); const pw = head.readUInt32BE(16), ph = head.readUInt32BE(20);
  check(`badge ${w}: Download badge saves a PNG (${dl.suggestedFilename()})`, head.slice(1, 4).toString() === 'PNG' && pw === 1080 && ph === 1350 && /^Forteo-thank-you-badge-.+\.png$/.test(dl.suggestedFilename()), `${pw}x${ph}`);
  await page.click('#btn-new'); await page.waitForTimeout(300);
  check(`badge ${w}: cleared for next participant`, (await page.evaluate(() => document.getElementById('badge-name').textContent)) === '');
  await ctx.close();
}

await browser.close();
const prev = fs.existsSync(`${OUT}/e2e-results.json`) && ONLY ? JSON.parse(fs.readFileSync(`${OUT}/e2e-results.json`)).results.filter(r => !results.some(n => n.name === r.name)) : [];
fs.writeFileSync(`${OUT}/e2e-results.json`, JSON.stringify({ ranAt: new Date().toISOString(), base: BASE, results: [...prev, ...results] }, null, 2));
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
