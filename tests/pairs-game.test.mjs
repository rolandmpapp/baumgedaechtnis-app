import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shuffle, buildDeck, newGame, startSearch, flipCard, hideMismatch, isFinished, elapsedMs, formatDuration,
  bestKey, isBetter, recordRun, parsePairsRecord, emptyPairsRecord, HISTORY_LIMIT, RECORD_VERSION,
  memorizeSeconds, chooseMemorize, defaultPairsSettings,
} from '../lib/pairs-game.ts';

// Small deterministic generator (mulberry32) so every run sees the same decks.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const byPair = cards => {
  const groups = new Map();
  for (const c of cards) groups.set(c.pair, [...(groups.get(c.pair) ?? []), c]);
  return groups;
};
// A game in the search phase that started searching at `at`.
const searching = (settings, seed, at = 0) => startSearch(newGame({ range: 100, memorize: null, ...settings }, seeded(seed)), at);
// Two card ids of the same pair, and one id of a different pair.
function pick(game) {
  const groups = [...byPair(game.cards).values()];
  return { a: groups[0][0].id, b: groups[0][1].id, other: groups[1][0].id, other2: groups[2][0].id };
}

test('picture decks contain exactly n pairs, each symbol exactly twice', () => {
  for (const size of [6, 8, 12]) {
    const deck = buildDeck({ mode: 'pictures', size, range: 100, memorize: null }, seeded(size));
    assert.equal(deck.length, size * 2);
    assert.equal(new Set(deck.map(c => c.id)).size, size * 2);
    const groups = byPair(deck);
    assert.equal(groups.size, size);
    for (const [pair, cards] of groups) {
      assert.ok(pair >= 1 && pair <= 100);
      assert.equal(cards.length, 2);
      assert.ok(cards.every(c => c.face === 'symbol'));
    }
  }
});

test('number decks pair each number with its symbol and respect the range', () => {
  for (const range of [19, 100]) {
    const deck = buildDeck({ mode: 'numbers', size: 12, range, memorize: null }, seeded(range));
    assert.equal(deck.length, 24);
    const groups = byPair(deck);
    assert.equal(groups.size, 12);
    for (const [pair, cards] of groups) {
      assert.ok(pair >= 1 && pair <= range, `pair ${pair} outside 1–${range}`);
      assert.deepEqual(cards.map(c => c.face).sort(), ['number', 'symbol']);
    }
  }
  // Pictures ignore the number range and may use all 100 symbols.
  const pairs = new Set();
  for (let seed = 1; seed < 40; seed++) for (const c of buildDeck({ mode: 'pictures', size: 12, range: 19, memorize: null }, seeded(seed))) pairs.add(c.pair);
  assert.ok([...pairs].some(p => p > 19));
});

test('shuffle is deterministic with injected randomness and loses nothing', () => {
  const items = Array.from({ length: 24 }, (_, i) => i);
  const one = shuffle(items, seeded(7));
  const two = shuffle(items, seeded(7));
  assert.deepEqual(one, two);
  assert.notDeepEqual(one, items);
  assert.deepEqual([...one].sort((x, y) => x - y), items);
  assert.deepEqual(items, Array.from({ length: 24 }, (_, i) => i), 'input stays untouched');
  // Edge values of random() stay in range.
  assert.deepEqual(shuffle(items, () => 0).sort((x, y) => x - y), items);
  assert.deepEqual(shuffle(items, () => 0.9999999999).sort((x, y) => x - y), items);
  assert.deepEqual(buildDeck({ mode: 'pictures', size: 8, range: 100, memorize: null }, seeded(3)), buildDeck({ mode: 'pictures', size: 8, range: 100, memorize: null }, seeded(3)));
});

test('the memorize phase shows all cards and blocks every tap until the search starts', () => {
  const game = newGame({ mode: 'pictures', size: 6, range: 100, memorize: 20 }, seeded(9));
  assert.equal(game.phase, 'memorize');
  assert.equal(game.startedAt, null);
  const { a, b } = pick(game);
  assert.equal(flipCard(game, a, 100), game, 'no tap during memorizing');
  assert.equal(flipCard(flipCard(game, a, 100), b, 200), game);
  const search = startSearch(game, 5000);
  assert.equal(search.phase, 'search');
  assert.equal(search.startedAt, 5000, 'search time starts when memorizing ends');
  assert.deepEqual(search.open, []);
  assert.equal(startSearch(search, 9000), search, 'starting twice changes nothing');
  const first = flipCard(search, a, 6000);
  assert.deepEqual(first.open, [a]);
  assert.equal(first.startedAt, 5000);
  assert.equal(elapsedMs(game, 99999), 0, 'no search time while memorizing');
});

test('memorize time follows the size until the player picks another one', () => {
  assert.equal(memorizeSeconds({ size: 6, memorize: null }), 20);
  assert.equal(memorizeSeconds({ size: 8, memorize: null }), 30);
  assert.equal(memorizeSeconds({ size: 12, memorize: null }), 60);
  assert.equal(memorizeSeconds({ size: 12, memorize: 10 }), 10);
  const chosen = chooseMemorize({ ...defaultPairsSettings, size: 8 }, 10);
  assert.equal(chosen.memorize, 10);
  assert.equal(chooseMemorize(chosen, 30).memorize, null, 'picking the default follows the size again');
});

test('a matching pair stays open and counts one move without a mistake', () => {
  const game = searching({ mode: 'pictures', size: 6 }, 1, 1000);
  const { a, b } = pick(game);
  const first = flipCard(game, a, 1500);
  assert.deepEqual(first.open, [a]);
  assert.equal(first.moves, 0);
  const second = flipCard(first, b, 2500);
  assert.deepEqual(second.open, []);
  assert.deepEqual(second.found, [a, b]);
  assert.equal(second.moves, 1);
  assert.equal(second.mistakes, 0);
  assert.equal(second.startedAt, 1000);
  assert.equal(second.finishedAt, null);
});

test('a wrong pair counts one mistake and turns back by timer or third card', () => {
  const game = searching({ mode: 'numbers', size: 6, range: 19 }, 2);
  const { a, b, other, other2 } = pick(game);
  const wrong = flipCard(flipCard(game, a, 0), other, 10);
  assert.deepEqual(wrong.open, [a, other]);
  assert.equal(wrong.moves, 1);
  assert.equal(wrong.mistakes, 1);
  assert.deepEqual(wrong.found, []);
  // Timer turns both back.
  const hidden = hideMismatch(wrong, wrong.turn);
  assert.deepEqual(hidden.open, []);
  assert.equal(hidden.mistakes, 1);
  // A third card turns both back at once and opens itself, without counting anything.
  const third = flipCard(wrong, other2, 20);
  assert.deepEqual(third.open, [other2]);
  assert.equal(third.moves, 1);
  assert.equal(third.mistakes, 1);
  // The old timer must not close the newly opened card.
  assert.equal(hideMismatch(third, wrong.turn), third);
  // Mistakes add up, a found pair does not reset them.
  const again = flipCard(third, other, 30);
  assert.equal(again.mistakes, 2);
  const found = flipCard(flipCard(hideMismatch(again, again.turn), a, 40), b, 50);
  assert.equal(found.mistakes, 2);
  assert.equal(found.moves, 3);
});

test('tapping an open or found card, or an unknown id, changes nothing', () => {
  const game = searching({ mode: 'pictures', size: 6 }, 3);
  const { a, b, other } = pick(game);
  const one = flipCard(game, a, 0);
  assert.equal(flipCard(one, a, 5), one, 'double tap on the same card');
  const wrong = flipCard(one, other, 10);
  assert.equal(flipCard(wrong, a, 15), wrong, 'tap on a showing card while waiting');
  assert.equal(flipCard(wrong, other, 15), wrong);
  const found = flipCard(flipCard(hideMismatch(wrong, wrong.turn), a, 20), b, 30);
  assert.deepEqual(found.found, [a, b]);
  assert.equal(flipCard(found, a, 40), found, 'tap on a found card');
  assert.equal(flipCard(found, b, 40), found);
  assert.equal(flipCard(found, 999, 40), found, 'unknown id');
  assert.equal(found.moves, 2);
  assert.equal(found.mistakes, 1);
});

test('the game ends with the last pair and then ignores taps', () => {
  const game = searching({ mode: 'numbers', size: 8 }, 4, 6000);
  let state = game;
  let time = 6000;
  for (const [, cards] of byPair(game.cards)) {
    assert.equal(isFinished(state), false);
    state = flipCard(state, cards[0].id, time += 1000);
    state = flipCard(state, cards[1].id, time += 1000);
  }
  assert.equal(isFinished(state), true);
  assert.equal(state.moves, 8);
  assert.equal(state.mistakes, 0);
  assert.equal(state.finishedAt, time);
  assert.equal(elapsedMs(state, time + 99999), time - 6000);
  assert.equal(flipCard(state, game.cards[0].id, time + 1), state);
  assert.equal(isFinished(searching({ mode: 'pictures', size: 6 }, 5)), false);
});

test('durations are shown as minutes and seconds', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(9999), '0:09');
  assert.equal(formatDuration(83000), '1:23');
  assert.equal(formatDuration(-5), '0:00');
});

test('best scores: fewer mistakes win, on a tie the shorter search time', () => {
  assert.equal(isBetter({ mistakes: 3, timeMs: 50000 }, undefined), true);
  assert.equal(isBetter({ mistakes: 2, timeMs: 90000 }, { mistakes: 3, timeMs: 40000 }), true);
  assert.equal(isBetter({ mistakes: 4, timeMs: 1000 }, { mistakes: 3, timeMs: 40000 }), false);
  assert.equal(isBetter({ mistakes: 3, timeMs: 39000 }, { mistakes: 3, timeMs: 40000 }), true);
  assert.equal(isBetter({ mistakes: 3, timeMs: 40000 }, { mistakes: 3, timeMs: 40000 }), false);
  assert.equal(isBetter({ mistakes: 0, timeMs: 99000 }, { mistakes: 1, timeMs: 1000 }), true);
});

test('best scores count per mode, size and memorize time and keep a short history', () => {
  const at = '2026-12-06T10:00:00.000Z';
  const run = (mistakes, timeMs, mode = 'pictures', size = 8, memorize = 30) => ({ mistakes, moves: 8 + mistakes, timeMs, mode, size, range: 100, memorize, at });
  let { record, newBest } = recordRun(emptyPairsRecord(), run(3, 60000));
  assert.equal(newBest, true);
  assert.deepEqual(record.best[bestKey('pictures', 8, 30)], { mistakes: 3, timeMs: 60000, at });
  ({ record, newBest } = recordRun(record, run(4, 1000)));
  assert.equal(newBest, false);
  assert.equal(record.best['pictures-8-30'].mistakes, 3);
  ({ record, newBest } = recordRun(record, run(3, 50000)));
  assert.equal(newBest, true, 'same mistakes, faster');
  ({ record, newBest } = recordRun(record, run(9, 1000, 'numbers', 8)));
  assert.equal(newBest, true, 'other mode has its own best');
  ({ record, newBest } = recordRun(record, run(9, 1000, 'pictures', 12)));
  assert.equal(newBest, true, 'other size has its own best');
  ({ record, newBest } = recordRun(record, run(9, 1000, 'pictures', 8, 10)));
  assert.equal(newBest, true, 'shorter memorize time has its own best');
  assert.equal(record.best['pictures-8-30'].mistakes, 3);
  for (let i = 0; i < 70; i++) record = recordRun(record, run(5, 1000)).record;
  assert.equal(record.history.length, HISTORY_LIMIT);
});

test('stored records are validated and fall back to defaults', () => {
  assert.deepEqual(parsePairsRecord(undefined), emptyPairsRecord());
  assert.deepEqual(parsePairsRecord('kaputt'), emptyPairsRecord());
  assert.deepEqual(parsePairsRecord([1, 2]), emptyPairsRecord());
  const settings = { mode: 'numbers', size: 12, range: 19, memorize: 10 };
  const good = recordRun({ ...emptyPairsRecord(), settings }, { mistakes: 2, moves: 14, timeMs: 30000, mode: 'numbers', size: 12, range: 19, memorize: 10, at: 'x' }).record;
  assert.equal(good.version, RECORD_VERSION);
  assert.deepEqual(parsePairsRecord(structuredClone(good)), good);
  // A broken part does not cost the rest.
  const partly = parsePairsRecord({ ...good, settings: { mode: 'memory', size: 7, range: 19, memorize: 45 }, history: 'nope' });
  assert.deepEqual(partly.settings, { mode: 'pictures', size: 8, range: 19, memorize: null });
  assert.deepEqual(partly.best, good.best);
  assert.deepEqual(partly.history, []);
});

test('version 1 records keep their settings and start best scores over', () => {
  const v1 = {
    version: 1,
    settings: { mode: 'numbers', size: 12, range: 19 },
    best: { 'numbers-12': { moves: 14, timeMs: 30000, at: 'x' } },
    history: [{ moves: 14, timeMs: 30000, at: 'x', mode: 'numbers', size: 12, range: 19 }],
  };
  const migrated = parsePairsRecord(v1);
  assert.equal(migrated.version, RECORD_VERSION);
  assert.deepEqual(migrated.settings, { mode: 'numbers', size: 12, range: 19, memorize: null });
  assert.deepEqual(migrated.best, {});
  assert.deepEqual(migrated.history, []);
  // Broken or missing parts of an old record do not crash either.
  assert.deepEqual(parsePairsRecord({ version: 1, settings: 'kaputt' }), emptyPairsRecord());
  assert.deepEqual(parsePairsRecord({ settings: { size: 6 } }).settings, { ...defaultPairsSettings, size: 6 });
  assert.deepEqual(parsePairsRecord({ version: 99 }), emptyPairsRecord());
});

test('long games and single broken entries do not wipe stored scores', () => {
  const twelveDays = 12 * 24 * 60 * 60 * 1000;
  let record = emptyPairsRecord();
  record = recordRun(record, { mode: 'pictures', size: 8, range: 100, memorize: 30, moves: 20, mistakes: 12, timeMs: 5000, at: '2026-12-01T10:00:00.000Z' }).record;
  record = recordRun(record, { mode: 'numbers', size: 6, range: 19, memorize: 20, moves: 9, mistakes: 3, timeMs: twelveDays, at: '2026-12-13T10:00:00.000Z' }).record;
  const stored = structuredClone(record);
  stored.history.push({ broken: true });
  stored.best['pictures-12-60'] = { mistakes: -1 };
  const parsed = parsePairsRecord(stored);
  assert.equal(parsed.history.length, 2);
  assert.equal(parsed.best['numbers-6-20'].timeMs, twelveDays);
  assert.equal(parsed.best['pictures-8-30'].mistakes, 12);
  assert.equal(parsed.best['pictures-12-60'], undefined);
});
