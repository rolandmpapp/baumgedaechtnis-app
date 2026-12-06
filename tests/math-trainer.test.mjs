import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEVELS, MODES, OPERATIONS, HISTORY_LIMIT, TIME_LIMIT_MS, QUESTION_LIMIT,
  PRODUCTS, PERCENTAGES, PERCENT_DEFAULTS, answerHundredths, example, formula, impossibleTypes, trick,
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

const easyRates = [10, 20, 25, 50, 75];
const accepts = {
  plus: () => true,
  minus: (a, b) => a >= b,
  times: () => true,
  divide: (a, b) => b > 0 && a % b === 0,
  product: () => true,
  eleven: (_, b) => b === 11,
  square: (a, b) => a === b,
  squareFive: (a, b) => a === b && a % 10 === 5,
  complements: (a, b) => Math.floor(a / 10) === Math.floor(b / 10) && a % 10 + b % 10 === 10,
  nearHundred: (a, b) => a >= 90 && b >= 90,
  aroundTen: (a, b) => a < b && b - a <= 18 && (a + b) / 2 % 10 === 0,
  easyPercent: (a, b) => easyRates.includes(a) && a * b % 100 === 0,
  digitPercent: (a, b) => a >= 1 && a <= 9 && b >= 10 && b <= 99,
  swapPercent: (a, b) => [...easyRates, 100].includes(b) && a * b % 100 === 0,
  findPercent: (a, b) => a * b % 100 === 0,
};
const within = (value, [lo, hi]) => value >= lo && value <= hi;
const custom = (op, bounds) => ({
  ...defaults, operations: [op], level: 'custom', customPercent: true,
  [OPERATIONS.includes(op) ? 'basic' : PRODUCTS.includes(op) ? 'products' : 'percent']: bounds,
});

for (const op of [...OPERATIONS, ...PRODUCTS, ...PERCENTAGES]) {
  test(op + ' respects both operand ranges and returns the exact solution', () => {
    const random = seeded(48271);
    const bounds = OPERATIONS.includes(op) ? { left: [312, 357], right: [0, 40] } :
      PRODUCTS.includes(op) ? { left: [23, 97], right: [11, 94] } : PERCENT_DEFAULTS[op];
    for (const settings of [custom(op, bounds), { ...defaults, operations: [op] }]) {
      const current = settings.level === 'custom' ? bounds : PRODUCTS.includes(op) ? defaults.products : PERCENT_DEFAULTS[op];
      const seen = new Set();
      for (let i = 0; i < 700; i++) {
        const q = generateQuestion(settings, undefined, random);
        const { left: a, right: b } = q;
        assert.equal(q.operation, op);
        if (current) assert(within(a, current.left) && within(b, current.right));
        assert(accepts[op](a, b));
        const values = { plus: a + b, minus: a - b, times: a * b, divide: a / b, findPercent: a };
        const expected = values[op] ?? (PERCENTAGES.includes(op) ? a * b / 100 : a * b);
        assert.equal(q.solution, expected);
        assert(Number.isSafeInteger(q.solutionHundredths));
        assert.equal(q.solutionHundredths, answerHundredths(String(expected), true));
        if (op !== 'digitPercent') assert(Number.isInteger(expected));
        if (!OPERATIONS.includes(op)) assert(trick(q).length && example(op).length);
        seen.add(formula(q));
      }
      assert(seen.size > 1);
    }
  });
}

test('availability matches exhaustive enumeration of small ranges, even for one possible pair', () => {
  const random = seeded(432);
  for (const [op, allowed] of Object.entries(accepts)) {
    const offset = PRODUCTS.includes(op) ? 10 : PERCENTAGES.includes(op) ? 1 : 0;
    const interval = () => {
      const lo = offset + Math.floor(random() * (96 - offset));
      return [lo, lo + Math.floor(random() * 5)];
    };
    for (let i = 0; i < 150; i++) {
      const bounds = { left: interval(), right: interval() };
      const settings = custom(op, bounds);
      const pairs = new Set();
      // "Mal 11" always multiplies by 11, whatever range is set for the second factor.
      const right = op === 'eleven' ? [11, 11] : bounds.right;
      for (let a = bounds.left[0]; a <= bounds.left[1]; a++) {
        for (let b = right[0]; b <= right[1]; b++) if (allowed(a, b)) pairs.add(a + '/' + b);
      }
      assert.deepEqual(impossibleTypes(settings), pairs.size ? [] : [op]);
      if (pairs.size) {
        for (const value of [0, 0.9999999]) {
          const q = generateQuestion(settings, undefined, () => value);
          assert(pairs.has(q.left + '/' + q.right));
        }
      } else {
        assert.throws(() => generateQuestion(settings, undefined, () => 0), RangeError);
      }
    }
  }
});

test('one impossible type blocks the entire mix, and a single valid task can repeat', () => {
  const settings = { ...custom('nearHundred', { left: [11, 50], right: [11, 50] }), operations: ['plus', 'nearHundred'] };
  assert.deepEqual(impossibleTypes(settings), ['nearHundred']);
  assert.throws(() => startRound(settings, 0, () => 0), /Nahe 100/);
  const sparse = custom('divide', { left: [9998, 9999], right: [9999, 9999] });
  const first = generateQuestion(sparse, undefined, () => 0);
  assert.deepEqual([first.left, first.right, first.solution], [9999, 9999, 1]);
  assert.deepEqual(generateQuestion(sparse, first, () => 0), first);
  assert.deepEqual(impossibleTypes(custom('divide', { left: [0, 0], right: [0, 0] })), ['divide']);
});

test('decimal submissions accept comma, point and trailing zeros, and compare integer hundredths', () => {
  for (const [rate, base, correct, wrong] of [
    [7, 60, ['4,2', '4.20', '004,20'], '4,21'],
    [1, 29, ['0,29', '0.29'], '0,28'],
    [9, 99, ['8,91'], '8.90'],
  ]) {
    const settings = custom('digitPercent', { left: [rate, rate], right: [base, base] });
    const round = startRound(settings, 0);
    for (const value of correct) assert(isCorrect(submitAnswer(round, value, 50).answers[0]));
    assert(!isCorrect(submitAnswer(round, wrong, 50).answers[0]));
    for (const invalid of ['', '.', '2,', '1,234', '1.2.3', '4e0', '-1']) assert.equal(submitAnswer(round, invalid, 50), round);
  }
  assert.equal(answerHundredths('99980001', false), 9998000100);
});

test('question wording and tricks carry the actual operands, results and units', () => {
  const fixed = (op, a, b) => generateQuestion(custom(op, { left: [a, a], right: [b, b] }));
  assert.equal(formula(fixed('digitPercent', 7, 60), true), '7 % von 60 = 4,2');
  const percent = fixed('findPercent', 25, 60);
  assert.equal(formula(percent), '15 von 60 = ? %');
  assert.equal(formula(percent, true), '15 von 60 = 25 %');
  assert.equal(formula(fixed('square', 47, 47)), '47²');
  assert.match(trick(fixed('eleven', 68, 11)), /übertrage 1/);
  assert.match(trick(fixed('complements', 41, 49)), /09/);
  assert.match(trick(fixed('nearHundred', 90, 90)), /80 × 100 \+ 10 × 10/);
});

test('mixed rounds report answered and unattempted types separately', () => {
  const settings = { ...defaults, mode: 'twenty', operations: ['square', 'plus', 'digitPercent'] };
  let round = startRound(settings, 0, () => 0);
  round = submitAnswer(round, String(round.question.solution), 100);
  round = nextQuestion(round, 200, () => 0.99);
  round = submitAnswer(round, '0', 300);
  const result = evaluateRound(round, 350);
  assert.deepEqual(result.byType, [
    { operation: 'square', correct: 1, total: 1 }, { operation: 'plus', correct: 0, total: 0 },
    { operation: 'digitPercent', correct: 0, total: 1 },
  ]);
  assert.equal(result.mistakes.length, 1);
  assert.match(trick(result.mistakes[0].question), /1 % von 99/);
});

test('unversioned settings, history and best migrate independently of broken entries', () => {
  const settings = { level: 'hard', operations: ['divide', 'times'], mode: 'twenty' };
  const old = summary(settings, 12, 34000);
  const migrated = readRecord({ settings, history: [old, null, { ...old, correct: -1 }, old],
    best: { broken: 42, 'twenty-hard-times-divide': old } });
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.settings, { ...defaults, ...settings });
  assert.deepEqual(migrated.history, [summary(migrated.settings, 12, 34000), summary(migrated.settings, 12, 34000)]);
  assert.deepEqual(migrated.best[bestKey(migrated.settings)], migrated.history[0]);
  assert.deepEqual(readRecord(migrated), migrated);
  assert.deepEqual(readRecord({ settings }).settings, migrated.settings);
  assert.deepEqual(readRecord({ history: [old] }).history, migrated.history.slice(0, 1));
  const partial = readRecord({ ...migrated, settings: null, best: [] });
  assert.deepEqual(partial.history, migrated.history);
  assert.deepEqual(partial.settings, defaults);
});

test('best keys cover active ranges, types and mode independent of selection order', () => {
  const mixed = { ...defaults, level: 'custom', customPercent: true, operations: ['minus', 'nearHundred', 'digitPercent'] };
  const key = bestKey(mixed);
  for (const group of ['basic', 'products', 'percent']) {
    for (const side of ['left', 'right']) for (const index of [0, 1]) {
      const changed = structuredClone(mixed);
      changed[group][side][index] += index ? -1 : 1;
      assert.notEqual(bestKey(changed), key);
    }
  }
  assert.equal(bestKey({ ...mixed, operations: mixed.operations.toReversed() }), key);
  assert.notEqual(bestKey({ ...mixed, customPercent: false }), key);
  assert.notEqual(bestKey({ ...mixed, mode: 'twenty' }), key);
  const percent = { ...defaults, operations: ['digitPercent'] };
  assert.equal(bestKey(percent), bestKey({ ...percent, level: 'hard', basic: mixed.basic }));
  assert.equal(bestKey(percent), bestKey({ ...percent, customPercent: true, percent: PERCENT_DEFAULTS.digitPercent }));
});

test('Mal 11 ignores the second range and round-number pairs stay close', async () => {
  const { generateQuestion, impossibleTypes, emptyRecord } = await import('../lib/math-trainer.ts');
  const base = emptyRecord().settings;
  const eleven = { ...base, operations: ['eleven'], products: { left: [20, 40], right: [50, 99] } };
  assert.deepEqual(impossibleTypes(eleven), []);
  const around = { ...base, operations: ['aroundTen'], products: { left: [11, 99], right: [11, 99] } };
  let previous;
  for (let i = 0; i < 2000; i++) {
    const q = generateQuestion(around, previous);
    previous = q;
    assert.ok(q.right > q.left && q.right - q.left <= 18 && (q.left + q.right) % 20 === 0, q.left + ' × ' + q.right);
  }
});
