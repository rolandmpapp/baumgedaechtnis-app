import { z } from 'zod';

export const LENGTHS = [4, 6, 8, 10, 12] as const;
export const TIMES = [2, 5, 10, 20] as const;
export const HISTORY_LIMIT = 50;
const MIN_LENGTH = 3;
const MAX_LENGTH = 20;

const settingsSchema = z.object({
  length: z.literal(LENGTHS).catch(4),
  seconds: z.literal(TIMES).catch(5),
  mode: z.enum(['fixed', 'progressive']).catch('fixed'),
  display: z.enum(['pairs', 'plain']).catch('pairs'),
});
export type Settings = z.infer<typeof settingsSchema>;

export function generateNumber(length: number, random = Math.random): string {
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) {
    throw new RangeError('Die Länge muss zwischen 3 und 20 liegen.');
  }
  const first = Math.floor(random() * 10);
  let digits = String(first);
  let allEqual = true;
  while (digits.length < length) {
    let digit: number;
    if (allEqual) {
      // Nine different digits allow every suffix. Repeating the first digit
      // allows one fewer suffix (all equal), so its bucket is slightly smaller.
      const suffixLength = length - digits.length - 1;
      const bucket = Math.floor(random() * (10 - 10 ** -suffixLength));
      digit = bucket === 9 ? first : (first + 1 + bucket) % 10;
    } else {
      digit = Math.floor(random() * 10);
    }
    allEqual = allEqual && digit === first;
    digits += digit;
  }
  return digits;
}

export function formatDigits(digits: string, display: Settings['display']): string {
  return display === 'pairs' ? (digits.match(/.{1,2}/g) ?? []).join(' ') : digits;
}

export function compareDigits(original: string, entry: string) {
  const matches = Array.from(original, (digit, index) => entry[index] === digit);
  return { matches, correctDigits: matches.filter(Boolean).length, correct: original === entry };
}

export type Level = { length: number; misses: number };
export function nextLevel(settings: Settings, current: Level, correct: boolean): Level {
  if (settings.mode === 'fixed') return { length: settings.length, misses: 0 };
  if (correct) return { length: Math.min(MAX_LENGTH, current.length + 1), misses: 0 };
  if (current.misses === 0) return { length: current.length, misses: 1 };
  return { length: Math.max(MIN_LENGTH, current.length - 1), misses: 0 };
}

const lengthSchema = z.int().min(MIN_LENGTH).max(MAX_LENGTH);
const summarySchema = z.object({
  length: lengthSchema,
  seconds: z.literal(TIMES),
  correctDigits: z.int().nonnegative(),
  finishedAt: z.int().min(0).max(8.64e15),
}).refine(round => round.correctDigits <= round.length);
export type Summary = z.infer<typeof summarySchema>;
type Best = Partial<Record<Settings['seconds'], number>>;
export type TrainerRecord = { settings: Settings; history: Summary[]; best: Best };

export function emptyRecord(): TrainerRecord {
  return { settings: settingsSchema.parse({}), history: [], best: {} };
}

function updateBest(best: Best, round: Summary): Best {
  if (round.correctDigits === round.length && round.length > (best[round.seconds] ?? 0)) {
    return { ...best, [round.seconds]: round.length };
  }
  return best;
}

const recordSchema = z.object({
  settings: settingsSchema.catch(() => emptyRecord().settings),
  history: z.array(z.unknown()).catch(() => []),
  best: z.record(z.string(), z.unknown()).catch(() => ({})),
});

export function readRecord(value: unknown): TrainerRecord {
  const parsed = recordSchema.safeParse(value);
  if (!parsed.success) return emptyRecord();
  const best: Best = {};
  for (const seconds of TIMES) {
    const length = lengthSchema.safeParse(parsed.data.best[seconds]);
    if (length.success) best[seconds] = length.data;
  }
  const history: Summary[] = [];
  for (const item of parsed.data.history) {
    const round = summarySchema.safeParse(item);
    if (round.success) history.push(round.data);
  }
  history.sort((a, b) => b.finishedAt - a.finishedAt);
  return { settings: parsed.data.settings, history: history.slice(0, HISTORY_LIMIT), best: history.reduce(updateBest, best) };
}

export function recordRound(record: TrainerRecord, round: Summary): TrainerRecord {
  const history = [round, ...record.history].sort((a, b) => b.finishedAt - a.finishedAt);
  return { ...record, history: history.slice(0, HISTORY_LIMIT), best: updateBest(record.best, round) };
}

export function accuracyByLength(history: Summary[]) {
  const counts = new Map<number, { total: number; correct: number }>();
  for (const round of history) {
    const count = counts.get(round.length) ?? { total: 0, correct: 0 };
    count.total++;
    if (round.correctDigits === round.length) count.correct++;
    counts.set(round.length, count);
  }
  return [...counts].sort(([a], [b]) => a - b);
}
