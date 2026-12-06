import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, MODES, OPERATIONS, HISTORY_LIMIT, TIME_LIMIT_MS, QUESTION_LIMIT,
  bestKey, emptyRecord, evaluateRound, generateQuestion, isCorrect, nextQuestion, readRecord, recordRound,
  roundComplete, startRound, submitAnswer,
} from '../lib/math-trainer.ts';

const defaults = emptyRecord().settings;
function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function checkDistinct(a, b) {
  if (!b || b.operation !== a.operation) return;
  assert.notDeepEqual([a.left, a.right], [b.left, b.right]);
  if (a.operation === 'plus' || a.operation === 'times') {
    assert.notDeepEqual([a.left, a.right], [b.right, b.left]);
  }
}

for (const level of LEVELS) {
  test(level + ' stays inside the specified ranges for all operations', () => {
    const random = seeded(41);
    const limit = { easy: 20, medium: 100, hard: 1000 }[level];
    for (const operation of OPERATIONS) {
      let previous;
      for (let i = 0; i < 2500; i++) {
        const q = generateQuestion({ ...defaults, level, operations: [operation] }, previous, random);
        assert.equal(q.operation, operation);
        checkDistinct(q, previous);
        for (const n of [q.left, q.right, q.solution]) assert(Number.isInteger(n) && n >= 0);
        if (operation === 'plus' || operation === 'minus') {
          assert(Math.max(q.left, q.right, q.solution) <= limit);
          assert.equal(q.solution, operation === 'plus' ? q.left + q.right : q.left - q.right);
        } else {
          const factor = operation === 'times' ? q.left : q.solution;
          const min = { easy: 1, medium: 2, hard: 10 }[level];
          const max = { easy: 5, medium: 10, hard: 99 }[level];
          assert(factor >= min && factor <= max);
          assert(q.right >= (level === 'easy' ? 1 : 2) && q.right <= (level === 'hard' ? 9 : 10));
          if (operation === 'divide') {
            assert.equal(q.left % q.right, 0);
            assert.equal(q.solution, q.left / q.right);
          } else assert.equal(q.solution, q.left * q.right);
        }
        previous = q;
      }
    }
  });
}

test('even constant randomness produces distinct adjacent questions including at both range ends', () => {
  for (const level of LEVELS) for (const op of OPERATIONS) for (const value of [0, 0.5, 0.999999999]) {
    const settings = { ...defaults, level, operations: [op] };
    let previous;
    for (let i = 0; i < 10; i++) {
      const question = generateQuestion(settings, previous, () => value);
      checkDistinct(question, previous);
      previous = question;
    }
  }
});

test('injected randomness reproduces a sequence and uses every selected operation', () => {
  const settings = { ...defaults, operations: ['divide', 'minus', 'times'] };
  function series() {
    const random = seeded(978);
    const questions = [];
    for (let i = 0; i < 120; i++) questions.push(generateQuestion(settings, questions.at(-1), random));
    return questions;
  }
  assert.deepEqual(series(), series());
  assert.deepEqual(new Set(series().map(q => q.operation)), new Set(settings.operations));
});

test('timed rounds use the deadline and count only submitted answers, excluding feedback from response times', () => {
  const start = startRound(defaults, 500, () => 0);
  assert.equal(submitAnswer(start, '', 1000), start);
  assert.equal(submitAnswer(start, '3.5', 1000), start);
  const first = submitAnswer(start, '000', 2000);
  assert(isCorrect(first.answers[0]));
  assert.equal(submitAnswer(first, '0', 2010), first);
  const next = nextQuestion(first, 3000, () => 0);
  const second = submitAnswer(next, '9999', 6000);
  const final = nextQuestion(second, 7000, () => 0);
  assert(!roundComplete(final, 60_499));
  assert(roundComplete(final, 60_500));
  assert.equal(submitAnswer(final, '1', 60_500), final);
  assert.equal(nextQuestion(second, 60_501), second);
  const result = evaluateRound(final, 90_000);
  assert.equal(result.summary.finishedAt, 90_000);
  assert.equal(result.summary.durationMs, TIME_LIMIT_MS);
  assert.equal(result.averageMs, 2250);
  assert.equal(result.accuracy, 0.5);
  assert.equal(result.summary.correct, 1);
  assert.equal(result.summary.wrong, 1);
  assert.deepEqual(result.mistakes, [second.answers[1]]);
  assert.equal(result.mistakes[0].question.solution, 1);
});

test('an unanswered timed round has no average or best and still appears in history', () => {
  const result = evaluateRound(startRound(defaults, 100), 200_000);
  assert.equal(result.accuracy, 0);
  assert.equal(result.averageMs, null);
  const saved = recordRound(emptyRecord(), result.summary);
  assert.equal(saved.newBest, false);
  assert.deepEqual(saved.record.history, [result.summary]);
  assert.deepEqual(saved.record.best, {});
});

test('twenty tasks stop on the final submission and include earlier feedback in the total time', () => {
  const random = seeded(321);
  let round = startRound({ ...defaults, mode: 'twenty' }, 1000, random);
  for (let i = 0; i < QUESTION_LIMIT; i++) {
    assert(!roundComplete(round, round.questionAt));
    round = submitAnswer(round, String(round.question.solution), round.questionAt + 500);
    if (i + 1 < QUESTION_LIMIT) round = nextQuestion(round, round.submittedAt + 800, random);
  }
  assert(roundComplete(round, round.submittedAt));
  assert.equal(nextQuestion(round, round.submittedAt + 1000, random), round);
  assert.equal(submitAnswer(round, '1', round.submittedAt + 1000), round);
  const result = evaluateRound(round, 9_000_000);
  assert.equal(result.summary.durationMs, 20 * 500 + 19 * 800);
  assert.equal(result.averageMs, 500);
  assert.equal(result.accuracy, 1);
  assert.equal(result.mistakes.length, 0);
});

function summary(settings = defaults, correct = 8, durationMs = TIME_LIMIT_MS) {
  return { settings, correct, wrong: 20 - correct, durationMs, finishedAt: 1000 };
}

test('best scores are per mode, level and unordered set of operations, and ties keep the existing record', () => {
  const saved = recordRound(emptyRecord(), summary());
  assert(saved.newBest);
  assert(!recordRound(saved.record, summary({ ...defaults, operations: ['minus', 'plus'] })).newBest);
  assert(recordRound(saved.record, summary(defaults, 9)).newBest);
  assert(!recordRound(saved.record, summary(defaults, 6)).newBest);
  for (const settings of [{ ...defaults, level: 'hard' }, { ...defaults, operations: ['plus'] }, { ...defaults, mode: 'twenty' }]) {
    const other = recordRound(saved.record, summary(settings, 4));
    assert(other.newBest);
    assert.equal(Object.keys(other.record.best).length, 2);
  }
  const settings = { ...defaults, mode: 'twenty' };
  const twenty = recordRound(saved.record, summary(settings, 16, 50_000));
  assert(recordRound(twenty.record, summary(settings, 16, 49_999)).newBest);
  assert(!recordRound(twenty.record, summary(settings, 16, 50_000)).newBest);
  assert(!recordRound(twenty.record, summary(settings, 15, 20_000)).newBest);
  assert(recordRound(twenty.record, summary(settings, 17, 90_000)).newBest);
});

test('history retains the latest 50 summaries while older records survive reloading', () => {
  const initial = summary(defaults, 18);
  let { record } = recordRound(emptyRecord(), initial);
  for (let i = 1; i <= 70; i++) record = recordRound(record, { ...summary(), finishedAt: 1000 + i }).record;
  assert.equal(record.history.length, HISTORY_LIMIT);
  assert.equal(record.history[0].finishedAt, 1070);
  assert.equal(record.history.at(-1).finishedAt, 1021);
  assert.equal(record.best[bestKey(defaults)], initial);
  assert.deepEqual(readRecord(structuredClone(record)), record);
});

test('invalid settings, history or records fall back to defaults', () => {
  const empty = emptyRecord();
  const invalid = [undefined, null, {}, { ...empty, history: [{ ...summary(), finishedAt: 1e16 }] },
    { ...empty, best: { invalid: summary() } }, { ...empty, history: Array(51).fill(summary()) }];
  for (const operations of [[], ['plus', 'plus'], ['other']]) invalid.push({ ...empty, settings: { ...defaults, operations } });
  for (const value of invalid) assert.deepEqual(readRecord(value), empty);
  for (const level of LEVELS) for (const mode of MODES) {
    const value = { ...empty, settings: { ...defaults, level, mode } };
    assert.deepEqual(readRecord(value), value);
  }
});
