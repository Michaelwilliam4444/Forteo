// Forteo Hip Challenge — deterministic game engine.
// Pure functions only: no DOM, no timers, no network. Shared by the browser
// (live play) and the server (replay-based score validation).
//
// Scoring is derived ONLY from stageAwarded[]. Rendering state
// (displayedVisualStep / targetVisualStep) is derived from awards and can
// never add points.

export const STAGES = 5;
export const STAGE_POINTS = 28;
export const MAX_SCORE = STAGES * STAGE_POINTS; // 140
export const MAX_VISUAL_STEP = 5;

// FAMILY_INTRO and REGISTER happen before a participant session exists; they
// are app-level phases. A session (created by Start Quiz) begins at QUESTION_PRIMARY.
export const PHASE = Object.freeze({
  FAMILY_INTRO: 'FAMILY_INTRO',
  REGISTER: 'REGISTER',
  QUESTION_PRIMARY: 'QUESTION_PRIMARY',
  QUESTION_BACKUP: 'QUESTION_BACKUP',
  BONE_RESULT: 'BONE_RESULT',   // correct answers only: full-viewport repair animation
  MILESTONE: 'MILESTONE',       // "Step N done in her journey" after the animation
  FEEDBACK: 'FEEDBACK',         // incorrect answers only: inline, stacked layout
  RESULTS: 'RESULTS',
});

// Art-direction targets per visual state 0..5 (NOT clinical values; never shown as data).
export const GAP_TARGETS = Object.freeze([1.0, 0.8, 0.6, 0.4, 0.2, 0.0]);
// Pores shrink every step and close completely when the fracture heals at step 5 (client request, 9 Nov).
export const PORE_TARGETS = Object.freeze([1.0, 0.8, 0.6, 0.4, 0.2, 0.0]);
export const visualParams = (step) => ({ gap: GAP_TARGETS[step], pore: PORE_TARGETS[step] });

export const OUTCOME = Object.freeze({ CORRECT: 'CORRECT', INCORRECT: 'INCORRECT' });

const QUESTION_PHASES = new Set([PHASE.QUESTION_PRIMARY, PHASE.QUESTION_BACKUP]);

// Allowed transitions. FAMILY_INTRO is reachable only on first load or New Participant.
export const TRANSITIONS = Object.freeze({
  FAMILY_INTRO: ['REGISTER'],
  REGISTER: ['QUESTION_PRIMARY'],
  QUESTION_PRIMARY: ['BONE_RESULT', 'FEEDBACK'],
  QUESTION_BACKUP: ['BONE_RESULT', 'FEEDBACK'],
  BONE_RESULT: ['MILESTONE'],
  MILESTONE: ['QUESTION_PRIMARY', 'RESULTS'],
  FEEDBACK: ['QUESTION_PRIMARY', 'QUESTION_BACKUP', 'RESULTS'],
  RESULTS: ['FAMILY_INTRO'], // New Participant only
});

export function validateConfig(config) {
  const errors = [];
  if (!config || typeof config !== 'object') return ['config missing'];
  if (!config.version) errors.push('version missing');
  const p = config.primaryQuestions, b = config.backupQuestions;
  if (!Array.isArray(p) || p.length !== STAGES) errors.push(`primaryQuestions must have ${STAGES} items`);
  if (!Array.isArray(b) || b.length !== 3) errors.push('backupQuestions must have 3 items');
  const ids = new Set();
  for (const q of [...(p || []), ...(b || [])]) {
    if (!q.id) { errors.push('question without id'); continue; }
    if (ids.has(q.id)) errors.push(`duplicate question id ${q.id}`);
    ids.add(q.id);
    if (!q.text) errors.push(`${q.id}: text missing`);
    if (!Array.isArray(q.options) || q.options.length !== 4) errors.push(`${q.id}: needs 4 options`);
    else {
      const oids = new Set(q.options.map(o => o.id));
      if (oids.size !== 4) errors.push(`${q.id}: option ids must be unique`);
      if (!oids.has(q.correctOptionId)) errors.push(`${q.id}: correctOptionId not among options`);
    }
  }
  return errors;
}

export function findQuestion(config, id) {
  return config.primaryQuestions.find(q => q.id === id) || config.backupQuestions.find(q => q.id === id) || null;
}

const clone = (s) => JSON.parse(JSON.stringify(s));
const awardedCount = (s) => s.stageAwarded.filter(Boolean).length;

export function score(state) { return awardedCount(state) * STAGE_POINTS; }
export function stagesCompleted(state) { return awardedCount(state); }
export function backupsUsed(state) { return state.backupCursor; }

function tokenFor(state) { return `${state.sessionId}:q${state.attempts.length}:b${state.backupCursor}`; }

function present(state, kind, stage, questionId) {
  state.phase = kind === 'primary' ? PHASE.QUESTION_PRIMARY : PHASE.QUESTION_BACKUP;
  state.primaryStageIndex = stage;
  state.presentedKind = kind;
  state.presentedQuestionId = questionId;
  state.questionToken = tokenFor(state);
}

// Start Quiz: a brand new participant session, opening question 1 directly.
// The family introduction has already played before registration.
export function newSession({ sessionId, participant, config, now }) {
  const s = {
    v: 2,
    sessionId,
    configVersion: config.version,
    participant: participant || null,
    phase: PHASE.QUESTION_PRIMARY,
    introPlayed: true,
    primaryStageIndex: 0,
    presentedKind: null,
    presentedQuestionId: null,
    questionToken: null,
    backupCursor: 0,
    backupIdsUsed: [],
    stageAwarded: Array(STAGES).fill(false),
    attempts: [],
    totalAnswerMs: 0,
    displayedVisualStep: 0,
    targetVisualStep: 0,
    previousVisualStep: 0,
    displayedGap: GAP_TARGETS[0],
    displayedPore: PORE_TARGETS[0],
    animationId: 0,
    pendingTransition: null,
    lastOutcome: null,
    interrupted: false,
    resumeCount: 0,
    createdAt: now || new Date().toISOString(),
    completedAt: null,
  };
  present(s, 'primary', 0, config.primaryQuestions[0].id);
  return s;
}

function commitVisual(s) {
  s.displayedVisualStep = s.targetVisualStep;
  s.displayedGap = GAP_TARGETS[s.displayedVisualStep];
  s.displayedPore = PORE_TARGETS[s.displayedVisualStep];
}

function nextAfter(stage) {
  return stage < STAGES - 1 ? { type: 'PRIMARY', stage: stage + 1 } : { type: 'RESULTS' };
}

/**
 * reduce(state, action, config) -> { state, ok, error }
 * Never mutates the input. Invalid/duplicate actions return ok:false and the
 * original state, so double taps / repeated Enter are harmless.
 */
export function reduce(state, action, config) {
  const fail = (error) => ({ state, ok: false, error });
  const s = clone(state);

  switch (action.type) {
    case 'SUBMIT': {
      if (!QUESTION_PHASES.has(s.phase)) return fail('not accepting answers');
      if (action.token !== s.questionToken) return fail('stale or duplicate submission');
      if (action.questionId !== s.presentedQuestionId) return fail('question mismatch');
      const q = findQuestion(config, s.presentedQuestionId);
      if (!q) return fail('unknown question');
      if (!q.options.some(o => o.id === action.optionId)) return fail('unknown option');
      const stage = s.primaryStageIndex;
      const correct = action.optionId === q.correctOptionId;
      const points = correct && !s.stageAwarded[stage] ? STAGE_POINTS : 0;
      const answerMs = Math.max(0, Math.round(Number(action.answerMs) || 0));
      s.attempts.push({
        seq: s.attempts.length,
        stage: stage + 1,
        kind: s.presentedKind,
        questionId: q.id,
        optionId: action.optionId,
        correct,
        points,
        answerMs,
      });
      s.totalAnswerMs += answerMs;
      s.previousVisualStep = s.displayedVisualStep;
      if (points) s.stageAwarded[stage] = true;
      s.targetVisualStep = awardedCount(s);
      if (correct) s.pendingTransition = nextAfter(stage);
      else if (s.presentedKind === 'primary' && s.backupCursor < config.backupQuestions.length)
        s.pendingTransition = { type: 'BACKUP', stage };
      else s.pendingTransition = nextAfter(stage);
      s.lastOutcome = correct ? OUTCOME.CORRECT : OUTCOME.INCORRECT;
      s.questionToken = null;
      if (correct) { s.phase = PHASE.BONE_RESULT; s.animationId += 1; } // full-screen repair
      else s.phase = PHASE.FEEDBACK;                                       // inline, bone unchanged
      return { state: s, ok: true };
    }

    case 'ANIMATION_DONE': {
      if (s.phase !== PHASE.BONE_RESULT) return fail('no animation running');
      if (action.animationId !== s.animationId) return fail('stale animation');
      commitVisual(s);
      s.phase = PHASE.MILESTONE;
      return { state: s, ok: true };
    }

    case 'CONTINUE': {
      if (s.phase !== PHASE.FEEDBACK && s.phase !== PHASE.MILESTONE) return fail('nothing to continue');
      const t = s.pendingTransition;
      s.pendingTransition = null;
      if (!t) return fail('no pending transition');
      if (t.type === 'BACKUP') {
        // Reserve + consume the backup at presentation time.
        const b = config.backupQuestions[s.backupCursor];
        s.backupCursor += 1;
        s.backupIdsUsed.push(b.id);
        present(s, 'backup', t.stage, b.id);
      } else if (t.type === 'PRIMARY') {
        present(s, 'primary', t.stage, config.primaryQuestions[t.stage].id);
      } else {
        s.phase = PHASE.RESULTS;
        s.presentedQuestionId = null;
        s.presentedKind = null;
        s.completedAt = action.now || new Date().toISOString();
      }
      return { state: s, ok: true };
    }

    case 'RESUME': {
      // Called after reload / remount. Never replays the intro.
      s.interrupted = true;
      s.resumeCount += 1;
      if (s.phase === PHASE.BONE_RESULT) { commitVisual(s); s.phase = PHASE.MILESTONE; }
      return { state: s, ok: true };
    }

    default:
      return fail(`unknown action ${action.type}`);
  }
}

/**
 * Server-side validation: rebuild the session from the submitted attempt list
 * using the configured questions. Client-claimed correctness/points are ignored.
 */
export function replay(config, sessionId, attempts, { completedAt } = {}) {
  let st = newSession({ sessionId, config, now: 'replay' });
  let r;
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    if (a.seq !== i) return { ok: false, error: `attempt ${i}: bad sequence` };
    if (a.questionId !== st.presentedQuestionId) return { ok: false, error: `attempt ${i}: expected ${st.presentedQuestionId}, got ${a.questionId}` };
    r = reduce(st, { type: 'SUBMIT', token: st.questionToken, questionId: a.questionId, optionId: a.optionId, answerMs: a.answerMs }, config);
    if (!r.ok) return { ok: false, error: `attempt ${i}: ${r.error}` };
    st = r.state.phase === PHASE.BONE_RESULT ? reduce(r.state, { type: 'ANIMATION_DONE', animationId: r.state.animationId }, config).state : r.state;
    const isLast = i === attempts.length - 1;
    if (!isLast || completedAt) st = reduce(st, { type: 'CONTINUE', now: completedAt }, config).state;
  }
  return { ok: true, state: st, completed: st.phase === PHASE.RESULTS };
}

export function summary(state) {
  return {
    score: score(state),
    stagesCompleted: stagesCompleted(state),
    backupsUsed: backupsUsed(state),
    totalAnswerMs: state.totalAnswerMs,
    visualStep: state.targetVisualStep,
    journeySteps: state.targetVisualStep,
    attempts: state.attempts.length,
  };
}
