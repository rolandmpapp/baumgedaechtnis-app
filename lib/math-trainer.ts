import { z } from 'zod';

export const OPERATIONS = ['plus', 'minus', 'times', 'divide'] as const;
export const PRODUCTS = ['product', 'eleven', 'square', 'squareFive', 'complements', 'nearHundred', 'aroundTen'] as const;
export const PERCENTAGES = ['easyPercent', 'digitPercent', 'swapPercent', 'findPercent'] as const;
export const TYPES = [...OPERATIONS, ...PRODUCTS, ...PERCENTAGES] as const;
export const LEVELS = ['easy', 'medium', 'hard'] as const;
export const MODES = ['timed', 'twenty'] as const;
export const TIME_LIMIT_MS = 60_000;
export const QUESTION_LIMIT = 20;
export const HISTORY_LIMIT = 50;
const BEST_LIMIT = 200;
export const RANGES = {
  easy: { sum: 20, factor: [1, 5], multiplier: [1, 10] },
  medium: { sum: 100, factor: [2, 10], multiplier: [2, 10] },
  hard: { sum: 1000, factor: [10, 99], multiplier: [2, 9] },
} as const;

export type Operation = typeof TYPES[number];
type Basic = typeof OPERATIONS[number];
type Percent = typeof PERCENTAGES[number];
export type Group = 'basic' | 'products' | 'percent';
export type Interval = [number, number];
export type Bounds = { left: Interval; right: Interval };
export const LIMITS: Record<Group, Interval> = { basic: [0, 9999], products: [10, 99], percent: [1, 9999] };
export const DEFAULT_BOUNDS: Record<Group, Bounds> = {
  basic: { left: [0, 20], right: [0, 20] },
  products: { left: [11, 99], right: [11, 99] },
  percent: { left: [1, 100], right: [10, 200] },
};
export const PERCENT_DEFAULTS: Record<Percent, Bounds> = {
  easyPercent: { left: [10, 75], right: [10, 200] },
  digitPercent: { left: [1, 9], right: [10, 99] },
  swapPercent: { left: [1, 20], right: [10, 100] },
  findPercent: { left: [1, 100], right: [10, 100] },
};
export const labels: Record<Operation, string> = {
  plus: 'Plus', minus: 'Minus', times: 'Mal', divide: 'Geteilt', product: 'Beliebig',
  eleven: 'Mal 11', square: 'Quadrate', squareFive: 'Quadrate mit Endziffer 5',
  complements: 'Gleiche Zehner, Einer ergeben 10', nearHundred: 'Nahe 100',
  aroundTen: 'Um eine runde Zahl', easyPercent: 'Einfache Prozente',
  digitPercent: 'Einstellige Prozente von zweistelligen Zahlen',
  swapPercent: 'Prozent tauschen', findPercent: 'Prozentsatz bestimmen',
};

function boundsSchema(group: Group) {
  const [min, max] = LIMITS[group];
  const n = z.number().int().min(min).max(max);
  const interval = z.tuple([n, n]).refine(([lo, hi]) => lo <= hi);
  return z.object({ left: interval, right: interval });
}
const settingsSchema = z.object({
  operations: z.array(z.enum(TYPES)).min(1).max(TYPES.length)
    .refine(ops => new Set(ops).size === ops.length),
  level: z.enum([...LEVELS, 'custom']),
  mode: z.enum(MODES),
  basic: boundsSchema('basic').default(DEFAULT_BOUNDS.basic),
  products: boundsSchema('products').default(DEFAULT_BOUNDS.products),
  percent: boundsSchema('percent').default(DEFAULT_BOUNDS.percent),
  customPercent: z.boolean().default(false),
});
export type Settings = z.infer<typeof settingsSchema>;
export type Question = {
  operation: Operation; left: number; right: number; solution: number; solutionHundredths: number;
};
export type Answer = { question: Question; value: number; hundredths: number; responseMs: number };
export type Round = {
  settings: Settings;
  startedAt: number;
  questionAt: number;
  question: Question;
  answers: Answer[];
  submittedAt: number | null;
};

const decimal = (n: number) => String(n).replace('.', ',');
const basicSigns = { plus: '+', minus: '−', times: '×', divide: '÷' };
export function formula({ operation, left, right, solution }: Question, solved = false) {
  if (operation === 'findPercent') return left * right / 100 + ' von ' + right + ' = ' + (solved ? solution : '?') + ' %';
  let prompt: string;
  if (operation === 'square' || operation === 'squareFive') prompt = left + '²';
  else if (operation === 'digitPercent' || operation === 'swapPercent' || operation === 'easyPercent') prompt = left + ' % von ' + right;
  else prompt = [left, basicSigns[operation as Basic] ?? '×', right].join(' ');
  return solved ? prompt + ' = ' + decimal(solution) : prompt;
}

function question(operation: Operation, left: number, right: number): Question {
  let cents: number;
  switch (operation) {
    case 'plus': cents = (left + right) * 100; break;
    case 'minus': cents = (left - right) * 100; break;
    case 'divide': cents = left / right * 100; break;
    case 'findPercent': cents = left * 100; break;
    case 'digitPercent': case 'easyPercent': case 'swapPercent': cents = left * right; break;
    default: cents = left * right * 100;
  }
  return { operation, left, right, solutionHundredths: cents, solution: cents / 100 };
}

export function trick({ operation, left: a, right: b, solution }: Question): string {
  const tens = Math.floor(a / 10), units = a % 10, sum = tens + units;
  switch (operation) {
    case 'product': return a + ' × ' + (b - b % 10) + ' + ' + a + ' × ' + (b % 10) + ' = ' + solution + '.';
    case 'eleven': return 'Ziffernsumme ' + tens + ' + ' + units + ' = ' + sum + '. ' +
      (sum >= 10 ? 'Setze ' + sum % 10 + ' in die Mitte und übertrage 1 auf die ' + tens : 'Setze ' + sum + ' in die Mitte') + '.';
    case 'square': {
      const base = a - units;
      return '(' + base + ' + ' + units + ')² = ' + base * base + ' + ' + 2 * base * units + ' + ' + units * units + '.';
    }
    case 'squareFive': return tens + ' × ' + (tens + 1) + ' = ' + tens * (tens + 1) + '. Hänge 25 an.';
    case 'complements': return tens + ' × ' + (tens + 1) + ' = ' + tens * (tens + 1) +
      '. Hänge ' + String(units * (b % 10)).padStart(2, '0') + ' an (' + units + ' × ' + b % 10 + ').';
    case 'nearHundred': return 'Die Abstände zu 100 sind ' + (100 - a) + ' und ' + (100 - b) + '. ' + a + ' − ' + (100 - b) + ' = ' + (a + b - 100) +
      '. Rechne ' + (a + b - 100) + ' × 100 + ' + (100 - a) + ' × ' + (100 - b) + '.';
    case 'aroundTen': return 'Die Mitte ist ' + (a + b) / 2 + '. Rechne ' + (a + b) / 2 + '² − ' + (b - a) / 2 + '².';
    case 'easyPercent': {
      const parts: Record<number, string> = { 10: '10', 20: '5', 25: '4', 50: '2', 75: '4 × 3' };
      return a + ' % von ' + b + ' = ' + b + ' ÷ ' + parts[a] + '.';
    }
    case 'digitPercent': return '1 % von ' + b + ' ist ' + decimal(b / 100) + '. Multipliziere mit ' + a + '.';
    case 'swapPercent': return 'Tausche die Zahlen. ' + b + ' % von ' + a + ' = ' + solution + '.';
    case 'findPercent': return 'Teile den Anteil durch den Grundwert. ' + a * b / 100 + ' ÷ ' + b + ' × 100 = ' + a + '.';
    default: return '';
  }
}

const examples: Partial<Record<Operation, [number, number]>> = {
  product: [23, 42], eleven: [68, 11], square: [47, 47], squareFive: [65, 65], complements: [43, 47],
  nearHundred: [97, 96], aroundTen: [48, 52], easyPercent: [25, 80], digitPercent: [7, 60],
  swapPercent: [8, 50], findPercent: [25, 60],
};
export function example(operation: Operation) {
  const pair = examples[operation];
  if (!pair) return '';
  const q = question(operation, ...pair);
  return formula(q, true) + '. ' + trick(q);
}

type Random = () => number;
type Draw = (random: Random, previous?: Question) => Question;
type Generator = (settings: Settings) => Draw | null;
const pick = (min: number, max: number, random: Random) => min + Math.floor(random() * (max - min + 1));
const contains = ([min, max]: Interval, n: number) => n >= min && n <= max;
function sameQuestion(a: Question, b?: Question) {
  if (!b || a.operation !== b.operation) return false;
  return (a.left === b.left && a.right === b.right) ||
    ((a.operation === 'plus' || a.operation === 'times') && a.left === b.right && a.right === b.left);
}

// Each row contains precisely the feasible partners for one operand, spaced by step.
// Division uses the divisor as its fixed operand. Even a single valid pair needs no retries.
type Row = { fixed: number; first: number; last: number; step: number };
function fromRows(operation: Operation, rows: Row[], reversed = false): Draw | null {
  if (!rows.length) return null;
  const make = (row: Row, partner: number) => reversed
    ? question(operation, partner, row.fixed) : question(operation, row.fixed, partner);
  return (random, previous) => {
    const index = pick(0, rows.length - 1, random);
    const row = rows[index];
    const partner = row.first + row.step * pick(0, Math.floor((row.last - row.first) / row.step), random);
    const q = make(row, partner);
    if (!sameQuestion(q, previous)) return q;
    if (row.first + row.step <= row.last) return make(row, partner === row.first ? partner + row.step : row.first);
    const next = rows[(index + 1) % rows.length];
    return make(next, next.first);
  };
}
function basicGenerator(op: Basic): Generator {
  return settings => {
    const { level } = settings;
    if (level === 'custom') {
      const { left: [lo, hi], right: [min, max] } = settings.basic;
      const rows: Row[] = [];
      if (op === 'divide') {
        for (let b = Math.max(1, min); b <= max; b++) {
          const first = Math.ceil(lo / b) * b;
          if (first <= hi) rows.push({ fixed: b, first, last: hi, step: b });
        }
      } else {
        for (let a = lo; a <= hi; a++) {
          const last = op === 'minus' ? Math.min(max, a) : max;
          if (min <= last) rows.push({ fixed: a, first: min, last, step: 1 });
        }
      }
      return fromRows(op, rows, op === 'divide');
    }

    const range = RANGES[level];
    return (random, previous) => {
      if (op === 'plus' || op === 'minus') {
        const total = pick(0, range.sum, random);
        const part = pick(0, total, random);
        const make = (sum: number, n: number) => op === 'plus' ? question(op, n, sum - n) : question(op, sum, n);
        const q = make(total, part);
        if (!sameQuestion(q, previous)) return q;
        const nextTotal = (total + 1) % (range.sum + 1);
        return make(nextTotal, Math.min(part, nextTotal));
      }
      const [min, max] = range.factor;
      const factor = pick(min, max, random);
      const b = pick(range.multiplier[0], range.multiplier[1], random);
      const make = (a: number) => op === 'times' ? question(op, a, b) : question(op, a * b, b);
      const q = make(factor);
      return sameQuestion(q, previous) ? make(factor === max ? min : factor + 1) : q;
    };
  };
}

type Partners = (a: number, right: Interval) => Interval | [number, number, number] | null;
function productGenerator(op: typeof PRODUCTS[number], partners: Partners): Generator {
  return ({ products: { left, right: chosen } }) => {
    // The second factor of "Mal 11" is always 11, whatever range is set for it.
    const right: Interval = op === 'eleven' ? [11, 11] : chosen;
    const rows: Row[] = [];
    for (let a = left[0]; a <= left[1]; a++) {
      const span = partners(a, right);
      if (!span) continue;
      const [first, last, step = 1] = span;
      if (first <= last && contains(right, first)) rows.push({ fixed: a, first, last: Math.min(last, right[1]), step });
    }
    return fromRows(op, rows);
  };
}

const easyRates = [10, 20, 25, 50, 75];
const easyBases = [...easyRates, 100];
function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}
function percentGenerator(op: Percent): Generator {
  return settings => {
    const { left, right } = settings.customPercent ? settings.percent : PERCENT_DEFAULTS[op];
    const rows: Row[] = [];
    for (let a = left[0]; a <= left[1]; a++) {
      if (op === 'easyPercent' && !easyRates.includes(a)) continue;
      if (op === 'swapPercent') {
        for (const b of easyBases) {
          if (contains(right, b) && a * b % 100 === 0) rows.push({ fixed: a, first: b, last: b, step: 1 });
        }
      } else if (op === 'digitPercent') {
        const first = Math.max(10, right[0]), last = Math.min(99, right[1]);
        if (a <= 9 && first <= last) rows.push({ fixed: a, first, last, step: 1 });
      } else {
        const step = 100 / gcd(a, 100);
        const first = Math.ceil(right[0] / step) * step;
        if (first <= right[1]) rows.push({ fixed: a, first, last: right[1], step });
      }
    }
    return fromRows(op, rows);
  };
}
const generators: Record<Operation, Generator> = {
  plus: basicGenerator('plus'), minus: basicGenerator('minus'), times: basicGenerator('times'), divide: basicGenerator('divide'),
  product: productGenerator('product', (_, right) => right),
  eleven: productGenerator('eleven', () => [11, 11]),
  square: productGenerator('square', a => [a, a]),
  squareFive: productGenerator('squareFive', a => a % 10 === 5 ? [a, a] : null),
  complements: productGenerator('complements', a => {
    const b = a - a % 10 + 10 - a % 10;
    return a % 10 ? [b, b] : null;
  }),
  nearHundred: productGenerator('nearHundred', (a, right) => a >= 90 ? [Math.max(90, right[0]), right[1]] : null),
  aroundTen: productGenerator('aroundTen', (a, right) => {
    // Partners lie at most 9 away from the round number, e.g. 48 × 52 or 41 × 59.
    const min = Math.max(a + 1, right[0]);
    return [min + (20 - (min + a) % 20) % 20, Math.min(right[1], a + 18), 20];
  }),
  easyPercent: percentGenerator('easyPercent'), digitPercent: percentGenerator('digitPercent'),
  swapPercent: percentGenerator('swapPercent'), findPercent: percentGenerator('findPercent'),
};

export function impossibleTypes(settings: Settings) {
  return settings.operations.filter(op => !generators[op](settings));
}
export function generateQuestion(settings: Settings, previous?: Question, random = Math.random): Question {
  const op = settings.operations[pick(0, settings.operations.length - 1, random)];
  const draw = generators[op](settings);
  if (!draw) throw new RangeError('Keine passende Aufgabe für „' + labels[op] + '“.');
  return draw(random, previous);
}

export function startRound(settings: Settings, now: number, random = Math.random): Round {
  const invalid = impossibleTypes(settings);
  if (invalid.length) throw new RangeError('Keine passende Aufgabe für „' + labels[invalid[0]] + '“.');
  return { settings, startedAt: now, questionAt: now, question: generateQuestion(settings, undefined, random),
    answers: [], submittedAt: null };
}

export function roundComplete(round: Round, now: number) {
  return round.settings.mode === 'timed'
    ? now - round.startedAt >= TIME_LIMIT_MS
    : round.answers.length >= QUESTION_LIMIT;
}

export function answerHundredths(entry: string, decimals: boolean): number | null {
  if (!(decimals ? /^\d{1,8}([.,]\d{1,2})?$/ : /^\d{1,8}$/).test(entry)) return null;
  const [integer, fraction = ''] = entry.split(/[.,]/);
  return Number(integer) * 100 + Number(fraction.padEnd(2, '0'));
}
export function submitAnswer(round: Round, entry: string, now: number): Round {
  const hundredths = answerHundredths(entry, round.settings.operations.includes('digitPercent'));
  if (round.submittedAt !== null || roundComplete(round, now) || hundredths === null) return round;
  const answer = { question: round.question, value: hundredths / 100, hundredths, responseMs: Math.max(0, now - round.questionAt) };
  return { ...round, answers: [...round.answers, answer], submittedAt: now };
}
export function nextQuestion(round: Round, now: number, random = Math.random): Round {
  if (round.submittedAt === null || roundComplete(round, now)) return round;
  return { ...round, question: generateQuestion(round.settings, round.question, random), questionAt: now, submittedAt: null };
}
export const isCorrect = (answer: Answer) => answer.hundredths === answer.question.solutionHundredths;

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
  const byType = round.settings.operations.map(operation => {
    const answers = round.answers.filter(answer => answer.question.operation === operation);
    return { operation, total: answers.length, correct: answers.filter(isCorrect).length };
  });
  const summary: Summary = {
    settings: round.settings, finishedAt, correct, wrong: mistakes.length,
    durationMs: round.settings.mode === 'timed' ? TIME_LIMIT_MS : (round.submittedAt ?? round.startedAt) - round.startedAt,
  };
  return { summary, mistakes, byType, accuracy: total ? correct / total : 0, averageMs: total ? responseMs / total : null };
}
export type Result = ReturnType<typeof evaluateRound>;

const boundsKey = (bounds: Bounds) => [...bounds.left, ...bounds.right].join('.');
export function bestKey(settings: Settings) {
  const selected = TYPES.filter(op => settings.operations.includes(op));
  const parts: string[] = [settings.mode];
  if (OPERATIONS.some(op => selected.includes(op))) {
    parts.push(settings.level);
    if (settings.level === 'custom') parts.push(boundsKey(settings.basic));
  }
  if (PRODUCTS.some(op => selected.includes(op))) parts.push(boundsKey(settings.products));
  for (const op of PERCENTAGES.filter(op => selected.includes(op))) {
    parts.push(boundsKey(settings.customPercent ? settings.percent : PERCENT_DEFAULTS[op]));
  }
  return [...parts, ...selected].join('-');
}

const VERSION = 2;
export type TrainerRecord = { version: number; settings: Settings; history: Summary[]; best: Record<string, Summary> };
const envelope = z.object({
  version: z.literal(VERSION).optional(),
  settings: z.unknown().optional(),
  history: z.unknown().optional(),
  best: z.unknown().optional(),
});

export function emptyRecord(): TrainerRecord {
  return { version: VERSION, settings: settingsSchema.parse({ operations: ['plus', 'minus'], level: 'easy', mode: 'timed' }),
    history: [], best: {} };
}
export function readRecord(value: unknown): TrainerRecord {
  const record = emptyRecord();
  const parsed = envelope.safeParse(value);
  if (!parsed.success) return record;
  const raw = parsed.data;
  // Defaults on the settings schema migrate unversioned settings and each legacy summary.
  const settings = settingsSchema.safeParse(raw.settings);
  if (settings.success) record.settings = settings.data;
  if (Array.isArray(raw.history) && raw.history.length <= HISTORY_LIMIT) {
    for (const item of raw.history) {
      const summary = summarySchema.safeParse(item);
      if (summary.success) record.history.push(summary.data);
    }
  }
  if (raw.best && typeof raw.best === 'object' && !Array.isArray(raw.best)) {
    for (const [key, item] of Object.entries(raw.best).slice(-BEST_LIMIT)) {
      const summary = summarySchema.safeParse(item);
      if (summary.success && key === bestKey(summary.data.settings)) record.best[key] = summary.data;
    }
  }
  return record;
}

export function recordRound(record: TrainerRecord, summary: Summary) {
  const key = bestKey(summary.settings);
  const previous = record.best[key];
  const newBest = summary.correct > 0 && (!previous || summary.correct > previous.correct ||
    (summary.settings.mode === 'twenty' && summary.correct === previous.correct && summary.durationMs < previous.durationMs));
  const best = newBest ? { ...record.best } : record.best;
  if (newBest) {
    delete best[key];
    best[key] = summary;
    if (Object.keys(best).length > BEST_LIMIT) delete best[Object.keys(best)[0]];
  }
  return { newBest, record: { ...record, history: [summary, ...record.history].slice(0, HISTORY_LIMIT), best } };
}
