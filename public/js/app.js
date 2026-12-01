// Forteo Hip Challenge — UI controller. All game rules live in shared/engine.js.
// App-level phases before a session exists: FAMILY_INTRO → REGISTER. Start Quiz
// creates the session at QUESTION_PRIMARY. FAMILY_INTRO is reachable only on first
// load or via New Participant.
import { newSession, reduce, PHASE, OUTCOME, findQuestion, score, summary, STAGES, MAX_SCORE } from '../shared/engine.js';
import { Sync } from './sync.js';
import { Fallback2D } from './fallback2d.js';
import { FamilyIntro } from './family.js';
import { downloadBadge } from './badge.js';
import { loadLeaderboard, renderLeaderboard, recordLocal, resetLeaderboard } from './leaderboard.js';

const $ = (id) => document.getElementById(id);
const PREVIEW = !!window.FH_PREVIEW;
const LS_ACTIVE = 'fh.active.v2';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOBILE_RE = /^\+[1-9]\d{0,3}[\s-]?\d[\d\s-]{5,16}\d$/;
const QUIZ_PHASES = new Set([PHASE.QUESTION_PRIMARY, PHASE.QUESTION_BACKUP, PHASE.BONE_RESULT, PHASE.MILESTONE, PHASE.FEEDBACK]);

let config, scene, sync, family;
let state = null;              // engine state (single source of truth once a session exists)
let appPhase = PHASE.FAMILY_INTRO; // used only while state === null
let gen = 0;                   // participant generation: cancels stale async callbacks
let renderedToken = null, selected = null, qShownAt = 0, inputLocked = true, continueShownAt = 0;

const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const persist = () => state && ls.set(LS_ACTIVE, state);
const twoFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

// ---------- boot ----------
async function boot() {
  config = window.FH_CONFIG || await fetch('config/questions.json', { cache: 'no-cache' }).then(r => r.json());
  sync = new Sync({ preview: PREVIEW, onStatus: renderSync });
  const cc = config.clinicalCopy;
  $('edu-note').textContent = cc.educationalNote;
  $('r-note').textContent = cc.educationalNote;
  $('r-closing').textContent = cc.closingLine;
  $('invite-text').textContent = cc.invitation || $('invite-text').textContent;
  $('invite-statement').textContent = cc.patientStatement || $('invite-statement').textContent;
  wireUi();

  family = new FamilyIntro($('family-canvas'));
  const famLoad = family.load().catch(e => { console.warn('Family artwork unavailable:', e.message); window.__familyMissing = true; });

  const host = $('bone-host');
  try {
    if (new URLSearchParams(location.search).has('force2d')) throw new Error('2D fallback forced');
    const { HipScene } = await import('./scene.js');
    const stage = new URLSearchParams(location.search).get('stage') || (location.hash === '#dark-stage' ? 'dark' : location.hash === '#light-stage' ? 'light' : null) || config.visual?.boneStage || 'light';
    document.getElementById('app').dataset.stage = stage;
    scene = new HipScene(host, { assetBase: 'assets/', reducedMotion, stage });
    await scene.init();
  } catch (e) {
    console.warn('3D unavailable, using 2D bone fallback:', e.message);
    host.innerHTML = ''; scene = new Fallback2D(host); window.__fallback = true;
  }
  await famLoad;

  const saved = ls.get(LS_ACTIVE);
  if (saved && saved.v === 2 && saved.configVersion === config.version && saved.participant) {
    state = saved.phase === PHASE.RESULTS ? saved : reduce(saved, { type: 'RESUME' }, config).state;
    persist(); sync.queue(state);
  }
  $('btn-start').disabled = false; $('btn-start').textContent = 'Start quiz';
  $('loading').hidden = true;
  window.__ready = true;
  enter(location.hash === '#leaderboard' && !state ? 'LEADERBOARD' : undefined); // #leaderboard: booth screen
}

function dispatch(action) {
  const r = reduce(state, action, config);
  if (!r.ok) return false;
  state = r.state;
  persist();
  if (action.type === 'SUBMIT' || state.phase === PHASE.RESULTS) sync.queue(state);
  enter();
  return true;
}

const currentPhase = () => (state ? state.phase : appPhase);

function showOnly(view) {
  const quiz = QUIZ_PHASES.has(view);
  $('scr-family').hidden = view !== PHASE.FAMILY_INTRO;
  $('scr-register').hidden = view !== PHASE.REGISTER;
  $('scr-quiz').hidden = !quiz;
  $('scr-results').hidden = view !== PHASE.RESULTS;
  $('scr-review').hidden = view !== 'REVIEW';
  $('scr-leaderboard').hidden = view !== 'LEADERBOARD';
  if (view !== 'LEADERBOARD') clearInterval(lbTimer);
  $('app').classList.toggle('bone-full', view === PHASE.BONE_RESULT || view === PHASE.MILESTONE);
  $('app').dataset.phase = view;
  if (view !== PHASE.FAMILY_INTRO) family?.stop();
  if (!quiz) scene?.stop();
}

function enter(view) {
  const v = view || currentPhase();
  showOnly(v);
  switch (v) {
    case PHASE.FAMILY_INTRO: return enterFamily();
    case PHASE.REGISTER: return $('f-name').focus({ preventScroll: true });
    case PHASE.QUESTION_PRIMARY: case PHASE.QUESTION_BACKUP: return enterQuestion();
    case PHASE.BONE_RESULT: return enterBone();
    case PHASE.MILESTONE: return enterMilestone();
    case PHASE.FEEDBACK: return enterFeedback();
    case PHASE.RESULTS: return enterResults();
    case 'REVIEW': return enterReview();
    case 'LEADERBOARD': return enterLeaderboard();
  }
}

// ---------- FAMILY_INTRO ----------
function enterFamily() {
  $('invitation').hidden = true; $('btn-skip-intro').hidden = true;
  window.__familyStartedAt = performance.now(); window.__inviteAt = null;
  if (window.__familyMissing) return showInvite();
  family.showStill({ onInvite: showInvite }); // static photograph (client request, 9 Nov): no motion
}
function showInvite() {
  if (appPhase !== PHASE.FAMILY_INTRO || state) return;
  $('invitation').hidden = false; $('btn-skip-intro').hidden = true; family?.draw?.(family.t);
  window.__inviteAt = performance.now();
  setTimeout(() => $('btn-begin').focus({ preventScroll: true }), 600);
}

// ---------- REGISTER ----------
function validateForm() {
  const name = $('f-name').value.normalize('NFC').trim(), mobile = $('f-mobile').value.trim();
  const e = {};
  if (name.length < 2) e.name = 'Enter your name (at least 2 characters).';
  if (!MOBILE_RE.test(mobile)) e.mobile = 'Start with + and the country code, e.g. +20 100 123 4567.';
  if (!$('f-consent').checked) e.consent = 'Please tick the box to agree before starting.';
  for (const k of ['name', 'mobile', 'consent']) $('e-' + k).textContent = e[k] || '';
  return Object.keys(e).length ? null : { name, mobile };
}
function startQuiz(ev) {
  ev.preventDefault();
  if (state) return;
  const p = validateForm(); if (!p) return;
  gen++;
  const sessionId = (crypto.randomUUID?.() || `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  state = newSession({ sessionId, config, participant: { ...p, consentAt: new Date().toISOString() } });
  renderedToken = null; selected = null;
  scene.showStatic(0, { pose: 'quiz' });
  persist(); sync.queue(state);
  enter();
}

// ---------- QUIZ: stacked hip (top) + question (bottom) ----------
function renderSteps(el, done, nowIdx = -1) {
  el.innerHTML = '';
  for (let i = 0; i < STAGES; i++) { const li = document.createElement('li'); if (i < done) li.className = 'done'; else if (i === nowIdx) li.className = 'now'; li.title = `Step ${i + 1}`; el.appendChild(li); }
  el.setAttribute('aria-label', `${done} of ${STAGES} journey steps done`);
}
function renderHud() {
  renderSteps($('steps'), state.targetVisualStep, state.targetVisualStep);
  $('hud-score').textContent = `${score(state)} / ${MAX_SCORE}`;
}
async function showQuizBone() {
  await scene.waitVisible();
  scene.start();
  if (scene.poseName !== 'quiz' || Math.abs((scene.visual ?? -1) - state.displayedVisualStep) > 1e-6 || scene.timeline) scene.showStatic(state.displayedVisualStep, { pose: 'quiz' });
}

function enterQuestion() {
  renderHud();
  $('q-box').hidden = false; $('fb-box').hidden = true; $('milestone').hidden = true; $('btn-skip-anim').hidden = true;
  showQuizBone();
  if (renderedToken === state.questionToken) return;
  renderedToken = state.questionToken; selected = null; inputLocked = true;
  const q = findQuestion(config, state.presentedQuestionId);
  $('q-stage').textContent = `Step ${state.primaryStageIndex + 1} of ${STAGES}`;
  $('q-kind').hidden = state.presentedKind !== 'backup';
  $('q-demo').hidden = !q.demo;
  $('q-text').textContent = q.text;
  const box = $('q-options'); box.innerHTML = '';
  q.options.forEach((o, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'opt'; b.dataset.id = o.id; b.disabled = true;
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
    b.innerHTML = `<span class="k">${i + 1}</span><span class="t"></span>`; b.querySelector('.t').textContent = o.label;
    b.addEventListener('click', () => select(o.id));
    box.appendChild(b);
  });
  $('btn-submit').disabled = true;
  const token = state.questionToken;
  // Timer starts only once the question and options are painted and interactive.
  cancelAnimationFrame(qTimerRaf); showQTime(0); $('q-timer').classList.remove('done');
  twoFrames().then(() => {
    if (!state || state.questionToken !== token) return;
    box.querySelectorAll('.opt').forEach(b => { b.disabled = false; });
    inputLocked = false; qShownAt = performance.now(); startQTimer();
    box.querySelector('.opt')?.focus({ preventScroll: true });
  });
}
// Visible per-question timer: same start and stop points as the recorded answer time.
let qTimerRaf = 0;
const showQTime = (ms) => { $('q-timer').textContent = `⏱ ${(ms / 1000).toFixed(1)} s`; };
function startQTimer() { cancelAnimationFrame(qTimerRaf); $('q-timer').classList.remove('done'); const tick = () => { if (inputLocked) return; showQTime(performance.now() - qShownAt); qTimerRaf = requestAnimationFrame(tick); }; tick(); }
function stopQTimer(ms) { cancelAnimationFrame(qTimerRaf); showQTime(ms); $('q-timer').classList.add('done'); }
function select(id) {
  if (inputLocked) return;
  selected = id;
  $('q-options').querySelectorAll('.opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.id === id)));
  $('btn-submit').disabled = false;
}
function submit() {
  if (inputLocked || !selected || !state?.questionToken) return;
  inputLocked = true; // lock immediately: double taps / repeated Enter are dropped
  const answerMs = performance.now() - qShownAt;
  stopQTimer(answerMs);
  $('btn-submit').disabled = true;
  $('q-options').querySelectorAll('.opt').forEach(b => { b.disabled = true; });
  dispatch({ type: 'SUBMIT', token: state.questionToken, questionId: state.presentedQuestionId, optionId: selected, answerMs });
}

// ---------- BONE_RESULT (correct only): hip stage fills the application viewport ----------
async function enterBone() {
  const myAnim = state.animationId, myGen = gen;
  $('milestone').hidden = true; $('btn-skip-anim').hidden = true;
  await twoFrames();                     // let the stage expand
  await scene.waitVisible();
  if (myGen !== gen || state?.phase !== PHASE.BONE_RESULT || state.animationId !== myAnim) return;
  scene.start();
  $('btn-skip-anim').hidden = false;
  const a = config.animation || {};
  const run = scene.playCorrect(state.previousVisualStep, state.targetVisualStep, { durationMs: a.correctDurationMs, holdMs: a.holdMs });
  window.__animStarted = { id: myAnim, at: performance.now(), from: state.previousVisualStep, to: state.targetVisualStep };
  const res = await run;
  if (res === 'done') finalize(myAnim, myGen);
}
// Shared guarded end for natural completion AND Skip.
function finalize(animId, myGen) {
  if (myGen !== gen || !state || state.phase !== PHASE.BONE_RESULT || state.animationId !== animId) return;
  scene.finishNow(state.targetVisualStep);
  dispatch({ type: 'ANIMATION_DONE', animationId: animId });
}

// ---------- MILESTONE: only after the repair animation has finished ----------
async function enterMilestone() {
  $('btn-skip-anim').hidden = true;
  await scene.waitVisible(); scene.start();
  if (Math.abs((scene.visual ?? -1) - state.displayedVisualStep) > 1e-6) scene.finishNow(state.displayedVisualStep); // after reload
  const n = state.targetVisualStep; // successful stages earned, not submissions
  $('ms-title').textContent = `Step ${n} done in her journey`;
  renderSteps($('ms-steps'), n);
  $('btn-ms-continue').textContent = state.pendingTransition?.type === 'RESULTS' ? 'See results' : 'Continue';
  $('milestone').hidden = false; continueShownAt = performance.now();
  setTimeout(() => $('btn-ms-continue').focus({ preventScroll: true }), 420);
}

// ---------- FEEDBACK (incorrect only): inline, bone unchanged ----------
function enterFeedback() {
  renderHud();
  showQuizBone();
  $('q-box').hidden = true; $('milestone').hidden = true; $('btn-skip-anim').hidden = true;
  const last = state.attempts[state.attempts.length - 1];
  const q = findQuestion(config, last.questionId);
  $('fb-kicker').textContent = `Step ${last.stage}${last.kind === 'backup' ? ' · backup' : ''} · 0 points`;
  $('fb-title').textContent = config.clinicalCopy.incorrectFeedback;
  const t = state.pendingTransition;
  const next = t?.type === 'BACKUP' ? ' A backup question gives you one more chance at this step.' : '';
  $('fb-body').textContent = (q.rationale || '') + next;
  $('fb-ref').textContent = q.reference ? `Reference: ${q.reference}` : '';
  $('btn-fb-continue').textContent = t?.type === 'RESULTS' ? 'See results' : t?.type === 'BACKUP' ? 'Backup question' : 'Next question';
  $('fb-box').hidden = false; continueShownAt = performance.now();
  setTimeout(() => $('btn-fb-continue').focus({ preventScroll: true }), 420);
}
function continueOn() {
  if (!state || (state.phase !== PHASE.FEEDBACK && state.phase !== PHASE.MILESTONE) || performance.now() - continueShownAt < 400) return;
  dispatch({ type: 'CONTINUE', now: new Date().toISOString() });
}

// ---------- RESULTS ----------
let badgeData = null, lbTimer = 0, toastT = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4000); }
const lbSource = (d) => d.source === 'server' ? `All doctors at this event · updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Results on this device (the full event leaderboard shows when the server is reachable).';
async function refreshResultsBoard() {
  const sid = state?.sessionId; if (!sid) return;
  const d = await loadLeaderboard({ sessionId: sid, preview: PREVIEW });
  if (state?.sessionId !== sid) return;
  renderLeaderboard($('r-lb'), d, { total: STAGES }); $('r-lb-src').textContent = lbSource(d);
}
async function enterLeaderboard() {
  const draw = async () => { const d = await loadLeaderboard({ sessionId: state?.sessionId || '', limit: 10, preview: PREVIEW }); renderLeaderboard($('lb-list'), d, { total: STAGES }); $('lb-src').textContent = lbSource(d); };
  $('lb-admin-link').hidden = PREVIEW; $('btn-answers').hidden = PREVIEW;
  await draw(); clearInterval(lbTimer); lbTimer = setInterval(draw, 15000);
  $('btn-lb-back').focus({ preventScroll: true });
}
function enterResults() {
  const s = summary(state);
  $('r-name').textContent = state.participant.name;
  // Thank-you badge with the doctor's name (adds "Dr." unless the name already has a title)
  const nm = state.participant.name.trim();
  const drName = /^(dr\b\.?|doctor\b|prof\b\.?|professor\b|د\.|دكتور|دكتورة|أ\.د)/i.test(nm) ? nm : `Dr. ${nm}`;
  $('badge-name').textContent = drName;
  $('badge-thanks').textContent = `Thank you, ${drName}, for helping osteoporosis patients.`;
  renderSteps($('badge-steps'), s.journeySteps);
  recordLocal({ sessionId: state.sessionId, name: state.participant.name, score: s.score, steps: s.stagesCompleted, answerMs: s.totalAnswerMs });
  renderLeaderboard($('r-lb'), { top: [], you: null }, { total: STAGES }); $('r-lb-src').textContent = 'Loading leaderboard…'; refreshResultsBoard();
  badgeData = { name: drName, thanks: $('badge-thanks').textContent, steps: s.journeySteps }; $('badge-msg').textContent = '';
  $('r-score').textContent = s.score;
  renderSteps($('r-steps'), s.journeySteps);
  $('r-stages').textContent = `${s.journeySteps} / ${STAGES}`;
  $('r-backups').textContent = `${s.backupsUsed} / ${config.backupQuestions.length}`;
  $('r-time').textContent = `${(s.totalAnswerMs / 1000).toFixed(1)} s`;
  try { const url = scene.snapshot(s.visualStep); if (url) $('r-bone').src = url; } catch (e) { console.warn(e); }
  renderSync();
}
function renderSync() {
  const el = $('r-sync'); if (!el || !state || !sync) return;
  const st = sync.status(state.sessionId); el.textContent = st.text; el.dataset.kind = st.kind;
}
function enterReview() {
  const list = $('review-list'); list.innerHTML = '';
  for (const a of state.attempts) {
    const q = findQuestion(config, a.questionId);
    const label = (id) => q.options.find(o => o.id === id)?.label ?? id;
    const li = document.createElement('li');
    li.innerHTML = `<span class="tag ${a.correct ? 'ok' : 'no'}"></span><p><b class="qt"></b></p><p class="you"></p><p class="right"></p><p class="why"></p>`;
    li.querySelector('.tag').textContent = `Step ${a.stage} · ${a.kind} · ${a.correct ? 'correct' : 'not correct'} · ${(a.answerMs / 1000).toFixed(1)} s`;
    li.querySelector('.qt').textContent = q.text;
    li.querySelector('.you').textContent = `Your answer: ${label(a.optionId)}`;
    li.querySelector('.right').textContent = `Correct answer: ${label(q.correctOptionId)}`;
    li.querySelector('.why').textContent = q.rationale || '';
    list.appendChild(li);
  }
}

// New Participant: the ONLY route back to FAMILY_INTRO once a quiz has started.
function newParticipant() {
  if (state) sync.queue(state);
  gen++;
  scene.cancel?.(); scene.showStatic?.(0, { pose: 'quiz' });
  ls.del(LS_ACTIVE);
  state = null; appPhase = PHASE.FAMILY_INTRO; renderedToken = null; selected = null; inputLocked = true;
  $('reg-form').reset();
  for (const k of ['name', 'mobile', 'consent']) $('e-' + k).textContent = '';
  for (const id of ['r-name', 'r-score', 'r-stages', 'r-backups', 'r-time', 'r-sync', 'q-text', 'ms-title', 'badge-name', 'badge-thanks', 'badge-msg']) $(id).textContent = '';
  badgeData = null;
  $('r-bone').removeAttribute('src'); $('review-list').innerHTML = ''; $('q-options').innerHTML = '';
  enter();
}

function wireUi() {
  $('reg-form').addEventListener('submit', startQuiz);
  $('btn-skip-intro').addEventListener('click', () => family.skip());
  $('btn-badge').addEventListener('click', async () => {
    if (!badgeData) return; const b = $('btn-badge'); b.disabled = true; $('badge-msg').textContent = 'Preparing your badge…';
    try { await downloadBadge(badgeData); $('badge-msg').textContent = 'Badge saved as a PNG image.'; }
    catch (e) { $('badge-msg').textContent = e?.code === 'declined' ? 'Download cancelled.' : 'The badge could not be saved on this device.'; console.warn(e); }
    finally { b.disabled = false; }
  });
  $('btn-begin').addEventListener('click', () => { if (!state) { appPhase = PHASE.REGISTER; enter(); } });
  $('btn-submit').addEventListener('click', submit);
  $('btn-skip-anim').addEventListener('click', () => state && finalize(state.animationId, gen));
  $('btn-ms-continue').addEventListener('click', continueOn);
  $('btn-fb-continue').addEventListener('click', continueOn);
  $('btn-review').addEventListener('click', () => enter('REVIEW'));
  $('btn-lb-open').addEventListener('click', () => enter('LEADERBOARD'));
  // Reset (first page and results page): password-protected on the server build
  let resetReturn = null;
  const openReset = (e) => { resetReturn = e.currentTarget; $('reset-err').textContent = ''; $('reset-pass').value = ''; $('reset-pass').hidden = $('reset-pass-label').hidden = PREVIEW; $('reset-dlg').hidden = false; (PREVIEW ? $('reset-go') : $('reset-pass')).focus(); };
  const closeReset = () => { $('reset-dlg').hidden = true; resetReturn?.focus?.(); };
  $('btn-reset-first').addEventListener('click', openReset); $('btn-reset-last').addEventListener('click', openReset);
  $('reset-cancel').addEventListener('click', closeReset);
  // Download every doctor's answers (Excel), from the leaderboard screen
  const closeAnswers = () => { $('answers-dlg').hidden = true; $('btn-answers').focus(); };
  $('btn-answers').addEventListener('click', () => { $('answers-err').textContent = ''; $('answers-pass').value = ''; $('answers-dlg').hidden = false; $('answers-pass').focus(); });
  $('answers-cancel').addEventListener('click', closeAnswers);
  $('answers-dlg').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAnswers(); });
  $('answers-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const go = $('answers-go'); go.disabled = true; $('answers-err').textContent = ''; go.textContent = 'Preparing…';
    try {
      const res = await fetch('api/leaderboard/answers.xlsx', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('answers-pass').value }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Download failed (${res.status}).`);
      const blob = await res.blob(); const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'forteo-doctors-answers.xlsx';
      const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000); closeAnswers(); toast('Answers downloaded as Excel.');
    } catch (err) { $('answers-err').textContent = err.message || 'Download failed.'; }
    finally { go.disabled = false; go.textContent = 'Download Excel'; }
  });
  $('reset-dlg').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeReset(); });
  $('reset-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const go = $('reset-go'); go.disabled = true; $('reset-err').textContent = '';
    try {
      await resetLeaderboard({ password: $('reset-pass').value, preview: PREVIEW });
      closeReset(); toast('Leaderboard reset — it starts from zero now.');
      if (!$('scr-results').hidden) refreshResultsBoard(); if (!$('scr-leaderboard').hidden) enterLeaderboard();
    } catch (err) { $('reset-err').textContent = err.message || 'Reset failed.'; }
    finally { go.disabled = false; }
  });
  window.addEventListener('hashchange', () => { if (location.hash === '#leaderboard' && !state) enter('LEADERBOARD'); });
  $('btn-lb-back').addEventListener('click', () => { clearInterval(lbTimer); if (location.hash === '#leaderboard') history.replaceState(null, '', location.pathname + location.search); enter(); });
  $('btn-review-back').addEventListener('click', () => enter());
  $('btn-new').addEventListener('click', newParticipant);
  document.addEventListener('keydown', (e) => {
    const ph = state?.phase;
    if (ph === PHASE.QUESTION_PRIMARY || ph === PHASE.QUESTION_BACKUP) {
      const map = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3 };
      const idx = map[e.key.toLowerCase()];
      if (idx !== undefined) { const o = findQuestion(config, state.presentedQuestionId).options[idx]; if (o) select(o.id); }
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    } else if ((ph === PHASE.FEEDBACK || ph === PHASE.MILESTONE) && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); continueOn(); }
    else if (ph === PHASE.BONE_RESULT && e.key === 'Escape') { finalize(state.animationId, gen); }
  });
  const fs = $('btn-fs');
  if (document.fullscreenEnabled) {
    fs.hidden = false;
    fs.addEventListener('click', async () => {
      try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
      catch { /* declined: the app still fills the viewport */ }
    });
    document.addEventListener('fullscreenchange', () => { fs.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Enter full screen'); scene?.resize?.(); });
  }
  window.addEventListener('resize', () => { if (currentPhase() === PHASE.FAMILY_INTRO && !family.inviteShown) return; family?.draw?.(family.t); });
  window.addEventListener('beforeunload', persist);
  window.__fh = { get state() { return state; }, get scene() { return scene; }, get family() { return family; }, get phase() { return currentPhase(); } };
}

boot().catch((e) => { console.error(e); $('loading').textContent = 'Could not start. Check that all assets are available and reload.'; window.__bootError = String(e); });
