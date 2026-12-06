import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_LIMIT, LENGTHS, TIMES, accuracyByLength, compareDigits, emptyRecord,
  formatDigits, generateNumber, nextLevel, readRecord, recordRound,
} from '../lib/number-recall.ts';

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('all supported lengths produce reproducible digit strings, including leading zeroes', () => {
  const random = seeded(91);
  const replay = seeded(91);
  for (let length = 3; length <= 20; length++) {
    for (let sample = 0; sample < 100; sample++) {
      const digits = generateNumber(length, random);
      assert.equal(digits, generateNumber(length, replay));
      assert.equal(digits.length, length);
      assert.match(digits, /^\d+$/);
      assert(new Set(digits).size > 1);
    }
    for (const constant of [0, 0.1, 0.5, 0.999999999]) {
      const digits = generateNumber(length, () => constant);
      assert.equal(digits[0], String(Math.floor(constant * 10)));
      assert(new Set(digits).size > 1);
    }
  }
});

test('three digits give 99 equiprobable suffixes per leading digit', () => {
  for (let first = 0; first < 10; first++) {
    const seen = new Set();
    for (let rank = 0; rank < 99; rank++) {
      const suffixCount = rank < 90 ? 10 : 9;
      const draws = [(first + 0.5) / 10, (rank + 0.5) / 99, ((rank < 90 ? rank % 10 : rank - 90) + 0.5) / suffixCount];
      const number = generateNumber(3, () => draws.shift());
      assert.equal(number[0], String(first));
      assert.notEqual(number, String(first).repeat(3));
      seen.add(number);
    }
    assert.equal(seen.size, 99);
  }
});

test('comparison marks the exact positions of transposed, repeated and missing digits', () => {
  assert.deepEqual(compareDigits('01107', '01017'), { matches: [true, true, false, false, true], correctDigits: 3, correct: false });
  assert.deepEqual(compareDigits('021', '021'), { matches: [true, true, true], correctDigits: 3, correct: true });
  assert.deepEqual(compareDigits('901', '90'), { matches: [true, true, false], correctDigits: 2, correct: false });
});

test('pair display preserves odd final digits and partial entries', () => {
  assert.equal(formatDigits('48190733', 'pairs'), '48 19 07 33');
  for (const [digits, pairs] of [['', ''], ['0', '0'], ['012', '01 2'], ['00012', '00 01 2']]) {
    assert.equal(formatDigits(digits, 'pairs'), pairs);
    assert.equal(formatDigits(digits, 'plain'), digits);
  }
});

const progressive = { ...emptyRecord().settings, mode: 'progressive' };
test('progression resets the miss streak after a success or a decrease', () => {
  let level = { length: 6, misses: 0 };
  for (const [correct, length, misses] of [
    [false, 6, 1], [true, 7, 0], [false, 7, 1], [false, 6, 0], [false, 6, 1], [false, 5, 0],
  ]) {
    level = nextLevel(progressive, level, correct);
    assert.deepEqual(level, { length, misses });
  }
});
test('progression respects both bounds and fixed mode keeps its selected length', () => {
  assert.deepEqual(nextLevel(progressive, { length: 20, misses: 1 }, true), { length: 20, misses: 0 });
  assert.deepEqual(nextLevel(progressive, { length: 3, misses: 1 }, false), { length: 3, misses: 0 });
  for (const length of LENGTHS) for (const correct of [true, false]) {
    assert.deepEqual(nextLevel({ ...progressive, mode: 'fixed', length }, { length, misses: 1 }, correct), { length, misses: 0 });
  }
});

function summary(length, correctDigits, seconds = 5, finishedAt = 100) {
  return { length, correctDigits, seconds, finishedAt };
}

test('schema recovers valid settings, individual rounds and bests independently', () => {
  const good = summary(8, 8);
  const other = summary(7, 6, 2, 102);
  const record = readRecord({
    settings: { ...progressive, length: 8, seconds: 3 },
    history: [good, { ...good, correctDigits: 9 }, other, null, { ...good, finishedAt: 1e17 }],
    best: { 5: 'broken', 10: 12, 20: 21, 100: 19 },
  });
  assert.deepEqual(record, {
    settings: { ...progressive, length: 8, seconds: 5 }, history: [other, good], best: { 5: 8, 10: 12 },
  });
  for (const value of [undefined, null, 2, [], {}]) assert.deepEqual(readRecord(value), emptyRecord());
  assert.deepEqual(readRecord({ history: [good], settings: null, best: false }).history, [good]);
});

test('only perfect rounds raise the best length, independently per display time', () => {
  let record = emptyRecord();
  for (const seconds of TIMES) {
    for (const [length, correct, expected] of [[12, 11, undefined], [4, 4, 4], [3, 3, 4], [10, 10, 10], [10, 10, 10]]) {
      record = recordRound(record, summary(length, correct, seconds));
      assert.equal(record.best[seconds], expected);
    }
  }
  assert.deepEqual(record.best, { 2: 10, 5: 10, 10: 10, 20: 10 });
});

test('only the latest 50 count towards accuracy, while an older personal best survives', () => {
  let record = recordRound(emptyRecord(), summary(20, 20));
  for (let i = 1; i <= 60; i++) {
    record = recordRound(record, summary(i % 2 ? 10 : 6, i % 2 ? 9 : 6, 5, 100 + i));
  }
  record = recordRound(record, summary(3, 2, 2, 90));
  assert.equal(record.history.length, HISTORY_LIMIT);
  assert.equal(record.history.at(-1).finishedAt, 111);
  assert.deepEqual(record.history.slice(0, 5).map(r => r.finishedAt), [160, 159, 158, 157, 156]);
  assert.deepEqual(accuracyByLength(record.history), [[6, { total: 25, correct: 25 }], [10, { total: 25, correct: 0 }]]);
  assert.equal(record.best[5], 20);
  assert.deepEqual(readRecord(structuredClone(record)), record);
});
