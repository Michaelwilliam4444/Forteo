import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { newSession, reduce, replay, score, PHASE, TRANSITIONS, validateConfig, summary, GAP_TARGETS, PORE_TARGETS } from '../shared/engine.js';
import { rankSessions, cairoTimestamp } from '../shared/ranking.js';

const config = JSON.parse(fs.readFileSync(new URL('../public/config/questions.json', import.meta.url)));
const q = (id) => [...config.primaryQuestions, ...config.backupQuestions].find(x => x.id === id);
const wrongOf = (id) => q(id).options.find(o => o.id !== q(id).correctOptionId).id;

// Drive a full session. plan: array of booleans per *presented* question.
function play(plan, { ms = 1000 } = {}) {
  let s = newSession({ sessionId: 'S', config, now: '2026-11-08T10:00:00Z' });
  const phases = [s.phase];
  let introVisits = 0, milestones = [];
  let animations = 0, i = 0;
  while (s.phase !== PHASE.RESULTS) {
    assert.ok([PHASE.QUESTION_PRIMARY, PHASE.QUESTION_BACKUP].includes(s.phase), `unexpected ${s.phase}`);
    const id = s.presentedQuestionId;
    assert.ok(q(id), 'question defined');
    const right = plan[i++];
    const before = score(s), stepBefore = s.targetVisualStep;
    const r = reduce(s, { type: 'SUBMIT', token: s.questionToken, questionId: id, optionId: right ? q(id).correctOptionId : wrongOf(id), answerMs: ms }, config);
    assert.ok(r.ok, r.error);
    // duplicate submit (double tap / repeated Enter) must be rejected
    assert.equal(reduce(r.state, { type: 'SUBMIT', token: s.questionToken, questionId: id, optionId: q(id).correctOptionId, answerMs: 1 }, config).ok, false);
    s = r.state;
    assert.equal(s.phase, right ? PHASE.BONE_RESULT : PHASE.FEEDBACK); // wrong answers never enter the repair scene
    assert.equal(score(s) - before, right ? 28 : 0);
    assert.equal(s.targetVisualStep - stepBefore, right ? 1 : 0);
    if (right) {
      animations++;
      assert.equal(s.displayedVisualStep, stepBefore, 'mesh must not jump to the new state before the animation');
      s = reduce(s, { type: 'ANIMATION_DONE', animationId: s.animationId }, config).state;
      assert.equal(s.phase, PHASE.MILESTONE);
      milestones.push(s.targetVisualStep);
      assert.equal(s.displayedGap, GAP_TARGETS[s.targetVisualStep]); assert.equal(s.displayedPore, PORE_TARGETS[s.targetVisualStep]);
    } else {
      assert.equal(s.displayedGap, GAP_TARGETS[stepBefore]); assert.equal(s.displayedPore, PORE_TARGETS[stepBefore]);
    }
    s = reduce(s, { type: 'CONTINUE', now: '2026-11-08T10:05:00Z' }, config).state;
    phases.push(s.phase);
    if (s.phase === PHASE.FAMILY_INTRO || s.phase === PHASE.REGISTER) introVisits++;
  }
  return { s, animations, introVisits, presented: i, phases, milestones };
}

test('config is valid', () => assert.deepEqual(validateConfig(config), []));

test('transition table: only RESULTS (New Participant) can return to FAMILY_INTRO; wrong answers never enter BONE_RESULT', () => {
  for (const [from, to] of Object.entries(TRANSITIONS)) if (from !== 'RESULTS') assert.ok(!to.includes('FAMILY_INTRO'), from);
  assert.deepEqual(TRANSITIONS.BONE_RESULT, ['MILESTONE']);
});

test('art-direction targets: gap 1→0 and pores 1→0 (closed when healed) in six states', () => {
  assert.deepEqual([...GAP_TARGETS], [1, 0.8, 0.6, 0.4, 0.2, 0]); assert.deepEqual([...PORE_TARGETS], [1, 0.8, 0.6, 0.4, 0.2, 0]);
});

test('five primary correct → 140, five advances, zero backups, intro once', () => {
  const { s, animations, introVisits, milestones } = play([1, 1, 1, 1, 1]);
  assert.equal(score(s), 140); assert.equal(animations, 5); assert.equal(s.backupCursor, 0);
  assert.equal(s.targetVisualStep, 5); assert.equal(introVisits, 0); assert.equal(s.attempts.length, 5);
  assert.deepEqual(milestones, [1, 2, 3, 4, 5]);
});

test('four primary + one correct recovery → 140, five advances, one backup, six attempts', () => {
  const { s, animations, milestones } = play([1, 1, 0, 1, 1, 1]);
  assert.equal(score(s), 140); assert.equal(animations, 5); assert.equal(s.backupCursor, 1); assert.equal(s.attempts.length, 6);
  assert.deepEqual(milestones, [1, 2, 3, 4, 5], 'milestones count successful stages, not submissions');
  assert.equal(s.attempts[3].kind, 'backup'); assert.equal(s.attempts[3].stage, 3);
});

test('four primary + one failed recovery → 112, four advances, one backup, six attempts', () => {
  const { s, animations, milestones } = play([1, 1, 0, 0, 1, 1]);
  assert.equal(score(s), 112); assert.equal(animations, 4); assert.equal(s.backupCursor, 1); assert.equal(s.attempts.length, 6);
  assert.deepEqual(milestones, [1, 2, 3, 4], 'stage 3 lost: stage 4 success shows Step 3, not Step 4');
  assert.equal(s.targetVisualStep, 4);
});

test('all wrong → 0, unchanged bone, eight attempts, reaches results, no repeats', () => {
  const { s } = play([0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(score(s), 0); assert.equal(s.targetVisualStep, 0); assert.equal(s.attempts.length, 8);
  assert.equal(s.phase, PHASE.RESULTS);
  const ids = s.attempts.map(a => a.questionId); assert.equal(new Set(ids).size, 8);
});

test('backups exhausted: later wrong primaries get no backup', () => {
  // stages 1-3 wrong+backup wrong, stage 4 wrong (no backup left), stage 5 right
  const { s } = play([0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(s.backupCursor, 3); assert.equal(score(s), 28); assert.equal(s.attempts.length, 8);
  assert.deepEqual(s.attempts.map(a => a.kind), ['primary', 'backup', 'primary', 'backup', 'primary', 'backup', 'primary', 'primary']);
});

test('primary wrong then backup wrong: one backup consumed, next primary opens', () => {
  const { s } = play([0, 0, 1, 1, 1, 1]);
  assert.equal(s.backupCursor, 1); assert.equal(score(s), 112);
  assert.equal(s.attempts[2].questionId, config.primaryQuestions[1].id);
});

test('timing sums every attempt including wrong/backup', () => {
  const { s } = play([1, 0, 1, 1, 1, 1], { ms: 1234 });
  assert.equal(s.totalAnswerMs, 1234 * 6);
});

test('stale animation id and resume cannot add points or replay intro', () => {
  let s = newSession({ sessionId: 'X', config });
  assert.equal(s.phase, PHASE.QUESTION_PRIMARY);
  s = reduce(s, { type: 'SUBMIT', token: s.questionToken, questionId: s.presentedQuestionId, optionId: q(s.presentedQuestionId).correctOptionId, answerMs: 900 }, config).state;
  assert.equal(score(s), 28);
  assert.equal(reduce(s, { type: 'ANIMATION_DONE', animationId: s.animationId - 1 }, config).ok, false);
  const resumed = reduce(s, { type: 'RESUME' }, config).state; // refresh mid-animation
  assert.equal(resumed.phase, PHASE.MILESTONE); assert.equal(score(resumed), 28); assert.equal(resumed.interrupted, true);
  assert.equal(resumed.displayedVisualStep, 1); assert.equal(resumed.displayedPore, 0.8); assert.equal(resumed.displayedGap, 0.8);
});

test('backup reserved at presentation survives refresh (no fresh backup)', () => {
  let s = newSession({ sessionId: 'Z', config });
  s = reduce(s, { type: 'SUBMIT', token: s.questionToken, questionId: s.presentedQuestionId, optionId: wrongOf(s.presentedQuestionId), answerMs: 900 }, config).state;
  assert.equal(s.phase, PHASE.FEEDBACK);
  assert.equal(reduce(s, { type: 'ANIMATION_DONE', animationId: s.animationId }, config).ok, false);
  s = reduce(s, { type: 'CONTINUE' }, config).state;
  assert.equal(s.phase, PHASE.QUESTION_BACKUP); assert.equal(s.backupCursor, 1);
  const r = reduce(s, { type: 'RESUME' }, config).state;
  assert.equal(r.presentedQuestionId, s.presentedQuestionId); assert.equal(r.backupCursor, 1);
});

test('server replay recomputes score and rejects tampering', () => {
  const { s } = play([1, 0, 1, 1, 1, 1]);
  const tampered = s.attempts.map(a => ({ ...a, correct: true, points: 28 }));
  const r = replay(config, 'S', tampered, { completedAt: s.completedAt });
  assert.ok(r.ok); assert.equal(summary(r.state).score, 140); assert.ok(r.completed);
  const bad = s.attempts.map((a, i) => i === 2 ? { ...a, questionId: 'B2' } : a);
  assert.equal(replay(config, 'S', bad).ok, false);
  const r2 = replay(config, 'S', s.attempts.slice(0, 3));
  assert.ok(r2.ok); assert.equal(r2.completed, false);
});

test('ranking: score desc, time asc, exact ties share rank', () => {
  const r = rankSessions([
    { id: 'a', score: 112, totalAnswerMs: 9000 }, { id: 'b', score: 140, totalAnswerMs: 30000 },
    { id: 'c', score: 140, totalAnswerMs: 20000 }, { id: 'd', score: 140, totalAnswerMs: 20000 },
    { id: 'e', score: 0, totalAnswerMs: 1 },
  ]);
  assert.deepEqual(r.map(x => [x.id, x.rank]), [['c', 1], ['d', 1], ['b', 3], ['a', 4], ['e', 5]]);
});

test('Cairo timestamp is labelled', () => {
  assert.match(cairoTimestamp('2026-11-08T10:00:00Z'), /2026-11-08 12:00:00 \(Africa\/Cairo\)/);
});
