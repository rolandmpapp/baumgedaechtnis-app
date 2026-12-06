import { z } from 'zod';

export const OPERATIONS = ['plus', 'minus', 'times', 'divide'] as const;
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export const MODES = ['timed', 'twenty'] as const;
export const TIME_LIMIT_MS = 60_000;
export const QUESTION_LIMIT = 20;
export const HISTORY_LIMIT = 50;
export const RANGES = {
  easy: { sum: 20, factor: [1, 5], multiplier: [1, 10] },
  medium: { sum: 100, factor: [2, 10], multiplier: [2, 10] },
  hard: { sum: 1000, factor: [10, 99], multiplier: [2, 9] },
} as const;

export type Operation = typeof OPERATIONS[number];
const settingsSchema = z.object({
  operations: z.array(z.enum(OPERATIONS)).min(1).max(OPERATIONS.length)
    .refine(ops => new Set(ops).size === ops.length),
  level: z.enum(LEVELS),
  mode: z.enum(MODES),
});
export type Settings = z.infer<typeof settingsSchema>;
export type Question = { operation: Operation; left: number; right: number; solution: number };
export type Answer = { question: Question; value: number; responseMs: number };
export type Round = {
  settings: Settings;
  startedAt: number;
  questionAt: number;
  question: Question;
  answers: Answer[];
  submittedAt: number | null;
};

function sameQuestion(a: Question, b?: Question) {
  if (!b || a.operation !== b.operation) return false;
  return (a.left === b.left && a.right === b.right) ||
    ((a.operation === 'plus' || a.operation === 'times') && a.left === b.right && a.right === b.left);
}

export function generateQuestion(settings: Settings, previous?: Question, random = Math.random): Question {
  const pick = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  const operation = settings.operations[pick(0, settings.operations.length - 1)];
  const range = RANGES[settings.level];
  if (operation === 'plus' || operation === 'minus') {
    const total = pick(0, range.sum);
    const part = pick(0, total);
    const make = (sum: number, n: number): Question => operation === 'plus'
      ? { operation, left: n, right: sum - n, solution: sum }
      : { operation, left: sum, right: n, solution: sum - n };
    const question = make(total, part);
    if (!sameQuestion(question, previous)) return question;
    // A different total also avoids a swapped addition, even with constant randomness.
    const nextTotal = (total + 1) % (range.sum + 1);
    return make(nextTotal, Math.min(part, nextTotal));
  }

  const [min, max] = range.factor;
  const factor = pick(min, max);
  const multiplier = pick(range.multiplier[0], range.multiplier[1]);
  const make = (n: number): Question => operation === 'times'
    ? { operation, left: n, right: multiplier, solution: n * multiplier }
    : { operation, left: n * multiplier, right: multiplier, solution: n };
  const question = make(factor);
  return sameQuestion(question, previous) ? make(factor === max ? min : factor + 1) : question;
}

export function startRound(settings: Settings, now: number, random = Math.random): Round {
  return { settings, startedAt: now, questionAt: now, question: generateQuestion(settings, undefined, random),
    answers: [], submittedAt: null };
}

export function roundComplete(round: Round, now: number) {
  return round.settings.mode === 'timed'
    ? now - round.startedAt >= TIME_LIMIT_MS
    : round.answers.length >= QUESTION_LIMIT;
}

export function submitAnswer(round: Round, digits: string, now: number): Round {
  if (round.submittedAt !== null || roundComplete(round, now) || !/^\d{1,6}$/.test(digits)) return round;
  const answer = { question: round.question, value: Number(digits), responseMs: Math.max(0, now - round.questionAt) };
  return { ...round, answers: [...round.answers, answer], submittedAt: now };
}

export function nextQuestion(round: Round, now: number, random = Math.random): Round {
  if (round.submittedAt === null || roundComplete(round, now)) return round;
  return { ...round, question: generateQuestion(round.settings, round.question, random), questionAt: now, submittedAt: null };
}

export const isCorrect = (answer: Answer) => answer.value === answer.question.solution;

const count = z.number().int().nonnegative();
const summarySchema = z.object({
  settings: settingsSchema,
  finishedAt: count.max(8.64e15),
  durationMs: z.number().nonnegative(),
  correct: count,
  wrong: count,
}).refine(s => s.settings.mode === 'timed' ? s.durationMs === TIME_LIMIT_MS : s.correct + s.wrong === QUESTION_LIMIT);
export type Summary = z.infer<typeof summarySchema>;

export function evaluateRound(round: Round, finishedAt: number) {
  const mistakes = round.answers.filter(answer => !isCorrect(answer));
  const total = round.answers.length;
  const correct = total - mistakes.length;
  const responseMs = round.answers.reduce((sum, answer) => sum + answer.responseMs, 0);
  const summary: Summary = {
    settings: round.settings, finishedAt, correct, wrong: mistakes.length,
    durationMs: round.settings.mode === 'timed' ? TIME_LIMIT_MS : (round.submittedAt ?? round.startedAt) - round.startedAt,
  };
  return { summary, mistakes, accuracy: total ? correct / total : 0, averageMs: total ? responseMs / total : null };
}
export type Result = ReturnType<typeof evaluateRound>;

export function bestKey(settings: Settings) {
  return [settings.mode, settings.level, ...OPERATIONS.filter(op => settings.operations.includes(op))].join('-');
}

const recordSchema = z.object({
  settings: settingsSchema,
  history: z.array(summarySchema).max(HISTORY_LIMIT),
  best: z.record(z.string(), summarySchema)
    .refine(best => Object.entries(best).every(([key, summary]) => key === bestKey(summary.settings))),
});
export type TrainerRecord = z.infer<typeof recordSchema>;

export function emptyRecord(): TrainerRecord {
  return { settings: { operations: ['plus', 'minus'], level: 'easy', mode: 'timed' }, history: [], best: {} };
}

export function readRecord(value: unknown): TrainerRecord {
  const parsed = recordSchema.safeParse(value);
  return parsed.success ? parsed.data : emptyRecord();
}

export function recordRound(record: TrainerRecord, summary: Summary) {
  const key = bestKey(summary.settings);
  const previous = record.best[key];
  const newBest = summary.correct > 0 && (!previous || summary.correct > previous.correct ||
    (summary.settings.mode === 'twenty' && summary.correct === previous.correct && summary.durationMs < previous.durationMs));
  return {
    newBest,
    record: { ...record, history: [summary, ...record.history].slice(0, HISTORY_LIMIT),
      best: newBest ? { ...record.best, [key]: summary } : record.best },
  };
}
