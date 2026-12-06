// Paare finden: memorize all cards, then find the pairs from memory.
// Deck, shuffle, phases, move rules, results and best scores.
// Pure logic without React or DOM. Randomness and time are passed in.
import { z } from 'zod';

export type PairsMode = 'pictures' | 'numbers';
export type PairsSize = 6 | 8 | 12;
export type PairsRange = 19 | 100;
export const pairsSizes: PairsSize[] = [6, 8, 12];
export const pairsRanges: PairsRange[] = [19, 100];

export type MemorizeSeconds = 10 | 20 | 30 | 60;
export const memorizeOptions: MemorizeSeconds[] = [10, 20, 30, 60];
// memorize: null means "not chosen", then the time follows the size.
export type PairsSettings = { mode: PairsMode; size: PairsSize; range: PairsRange; memorize: MemorizeSeconds | null };
export const defaultPairsSettings: PairsSettings = { mode: 'pictures', size: 8, range: 100, memorize: null };

const defaultMemorize: Record<PairsSize, MemorizeSeconds> = { 6: 20, 8: 30, 12: 60 };
export function defaultMemorizeSeconds(size: PairsSize): MemorizeSeconds {
  return defaultMemorize[size];
}
export function memorizeSeconds(settings: Pick<PairsSettings, 'size' | 'memorize'>): MemorizeSeconds {
  return settings.memorize ?? defaultMemorize[settings.size];
}
// Choosing the default of the current size keeps following the size later on.
export function chooseMemorize(settings: PairsSettings, seconds: MemorizeSeconds): PairsSettings {
  return { ...settings, memorize: seconds === defaultMemorize[settings.size] ? null : seconds };
}

// One card. "pair" is the symbol number 1–100 both cards of a pair share.
// In the number mode one card of each pair shows the number, the other the symbol.
export type PairsCard = { id: number; pair: number; face: 'symbol' | 'number' };

// "memorize": all cards lie open and cannot be tapped. "search": the actual game.
export type PairsPhase = 'memorize' | 'search';

export type PairsGame = {
  phase: PairsPhase;
  cards: PairsCard[];
  open: number[];        // card ids that are face up and not yet found (at most two)
  found: number[];       // card ids of found pairs
  moves: number;         // one move = two cards turned up
  mistakes: number;      // moves that did not find a pair
  turn: number;          // counts every change of the open cards, guards stale timers
  startedAt: number | null;   // end of the memorize phase, start of the search time
  finishedAt: number | null;
};

export type Random = () => number;

// Fisher–Yates on a copy. random() must return values in [0, 1).
export function shuffle<T>(items: readonly T[], random: Random): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    const swap = result[i];
    result[i] = result[j];
    result[j] = swap;
  }
  return result;
}

// The number range only applies to "Zahl und Bild"; pictures always draw from all 100 symbols.
export function deckRange(settings: PairsSettings): PairsRange {
  return settings.mode === 'numbers' ? settings.range : 100;
}

// Picks `size` different symbol numbers from 1..range and returns the shuffled cards.
export function buildDeck(settings: PairsSettings, random: Random): PairsCard[] {
  const pool = Array.from({ length: deckRange(settings) }, (_, i) => i + 1);
  const chosen = shuffle(pool, random).slice(0, settings.size);
  const cards: Omit<PairsCard, 'id'>[] = [];
  for (const pair of chosen) {
    cards.push({ pair, face: 'symbol' });
    cards.push({ pair, face: settings.mode === 'numbers' ? 'number' : 'symbol' });
  }
  return shuffle(cards, random).map((card, id) => ({ ...card, id }));
}

export function newGame(settings: PairsSettings, random: Random): PairsGame {
  return { phase: 'memorize', cards: buildDeck(settings, random), open: [], found: [], moves: 0, mistakes: 0, turn: 0, startedAt: null, finishedAt: null };
}

// Turns all cards face down and starts the search time. Only once per game.
export function startSearch(game: PairsGame, now: number): PairsGame {
  if (game.phase !== 'memorize' || game.cards.length === 0) return game;
  return { ...game, phase: 'search', open: [], turn: game.turn + 1, startedAt: now };
}

export function isFinished(game: PairsGame) {
  return game.cards.length > 0 && game.found.length === game.cards.length;
}

// Turns up one card. Returns the same object when the tap changes nothing,
// e.g. on an open or found card, after the end, or for an unknown id.
export function flipCard(game: PairsGame, id: number, now: number): PairsGame {
  if (game.phase !== 'search' || game.finishedAt !== null) return game;
  const card = game.cards.find(c => c.id === id);
  if (!card || game.found.includes(id) || game.open.includes(id)) return game;
  const startedAt = game.startedAt ?? now;
  // Two different cards are still showing: a third tap turns them back right away.
  if (game.open.length >= 2) return { ...game, open: [id], turn: game.turn + 1, startedAt };
  if (game.open.length === 0) return { ...game, open: [id], turn: game.turn + 1, startedAt };
  const first = game.cards.find(c => c.id === game.open[0])!;
  const moves = game.moves + 1;
  if (first.pair === card.pair) {
    const found = [...game.found, first.id, id];
    const next = { ...game, open: [], found, moves, turn: game.turn + 1, startedAt };
    return found.length === game.cards.length ? { ...next, finishedAt: now } : next;
  }
  return { ...game, open: [first.id, id], moves, mistakes: game.mistakes + 1, turn: game.turn + 1, startedAt };
}

// Turns a non-matching pair back after the delay. `turn` is the value when the
// timer started; if the player already moved on, nothing happens.
export function hideMismatch(game: PairsGame, turn: number): PairsGame {
  if (game.turn !== turn || game.open.length < 2) return game;
  return { ...game, open: [], turn: game.turn + 1 };
}

export function pairOf(game: PairsGame, id: number) {
  return game.cards.find(c => c.id === id)?.pair;
}

export function elapsedMs(game: PairsGame, now: number) {
  if (game.startedAt === null) return 0;
  return Math.max(0, (game.finishedAt ?? now) - game.startedAt);
}

export function formatDuration(ms: number) {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

// ---------- Results and best scores ----------

export type PairsScore = { mistakes: number; timeMs: number; at: string };
export type PairsRun = PairsScore & { moves: number; mode: PairsMode; size: PairsSize; range: PairsRange; memorize: MemorizeSeconds };
export const HISTORY_LIMIT = 50;
export const RECORD_VERSION = 2;

// Best scores count per mode, size and memorize time: a shorter look is harder
// and gets its own best score. Fewer mistakes win, on a tie the shorter search time.
export function bestKey(mode: PairsMode, size: PairsSize, memorize: MemorizeSeconds) {
  return `${mode}-${size}-${memorize}`;
}
export function isBetter(score: { mistakes: number; timeMs: number }, best: { mistakes: number; timeMs: number } | undefined) {
  if (!best) return true;
  return score.mistakes < best.mistakes || (score.mistakes === best.mistakes && score.timeMs < best.timeMs);
}

const modeSchema = z.enum(['pictures', 'numbers']);
const sizeSchema = z.union([z.literal(6), z.literal(8), z.literal(12)]);
const rangeSchema = z.union([z.literal(19), z.literal(100)]);
const memorizeSchema = z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(60)]);
const countSchema = z.number().int().min(0).max(1e9);
// A game may stay open for days, so the time only needs to be a safe integer.
const timeSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const scoreSchema = z.object({ mistakes: countSchema, timeMs: timeSchema, at: z.string().max(40) });
const runSchema = scoreSchema.extend({ moves: countSchema, mode: modeSchema, size: sizeSchema, range: rangeSchema, memorize: memorizeSchema });

// Each setting falls back on its own, so a broken one does not cost the others.
const settingsSchema = z.object({
  mode: modeSchema.catch(defaultPairsSettings.mode),
  size: sizeSchema.catch(defaultPairsSettings.size),
  range: rangeSchema.catch(defaultPairsSettings.range),
  memorize: memorizeSchema.nullable().catch(null),
}).catch({ ...defaultPairsSettings });

// Invalid single entries are dropped; the remaining scores and runs are kept.
const bestSchema = z.record(z.string().max(30), z.unknown()).catch({}).transform(best =>
  Object.fromEntries(Object.entries(best).flatMap(([key, value]) => {
    const score = scoreSchema.safeParse(value);
    return score.success ? [[key, score.data] as const] : [];
  })));
const historySchema = z.array(z.unknown()).catch([]).transform(runs => runs.flatMap(value => {
  const run = runSchema.safeParse(value);
  return run.success ? [run.data] : [];
}).slice(-HISTORY_LIMIT));

export const pairsRecordSchema = z.object({
  version: z.literal(RECORD_VERSION).catch(RECORD_VERSION),
  settings: settingsSchema,
  best: bestSchema,
  history: historySchema,
});
export type PairsRecord = z.infer<typeof pairsRecordSchema>;

export function emptyPairsRecord(): PairsRecord {
  return { version: RECORD_VERSION, settings: { ...defaultPairsSettings }, best: {}, history: [] };
}

// Version 1 counted moves instead of mistakes. Its settings are kept, its scores
// and runs are not comparable and start over. Unknown data falls back to defaults.
export function parsePairsRecord(raw: unknown): PairsRecord {
  if (raw === undefined || raw === null || typeof raw !== 'object') return emptyPairsRecord();
  const version = (raw as { version?: unknown }).version;
  if (version !== RECORD_VERSION) {
    const settings = settingsSchema.safeParse((raw as { settings?: unknown }).settings);
    return { ...emptyPairsRecord(), settings: settings.success ? settings.data : { ...defaultPairsSettings } };
  }
  const parsed = pairsRecordSchema.safeParse(raw);
  return parsed.success ? parsed.data : emptyPairsRecord();
}

// Adds a finished run. Returns the new record and whether it set a new best score.
export function recordRun(record: PairsRecord, run: PairsRun): { record: PairsRecord; newBest: boolean; previous?: PairsScore } {
  const key = bestKey(run.mode, run.size, run.memorize);
  const previous = record.best[key];
  const newBest = isBetter(run, previous);
  const score: PairsScore = { mistakes: run.mistakes, timeMs: run.timeMs, at: run.at };
  return {
    record: {
      ...record,
      best: newBest ? { ...record.best, [key]: score } : record.best,
      history: [...record.history, run].slice(-HISTORY_LIMIT),
    },
    newBest,
    previous,
  };
}
