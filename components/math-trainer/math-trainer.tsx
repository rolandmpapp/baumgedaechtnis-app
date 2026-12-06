import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Delete, Info } from 'lucide-react';
import { TrainerHeader } from '@/components/trainer-header';
import { readTrainerRecord, updateTrainerRecord } from '@/lib/local-store';
import {
  LEVELS, LIMITS, MODES, OPERATIONS, PRODUCTS, PERCENTAGES, PERCENT_DEFAULTS, TYPES, QUESTION_LIMIT, TIME_LIMIT_MS,
  answerHundredths, bestKey, emptyRecord, example, formula, impossibleTypes, labels, trick,
  evaluateRound, isCorrect, nextQuestion, readRecord, recordRound, roundComplete, startRound, submitAnswer,
  type Bounds, type Group, type Operation, type Result, type Round, type Settings, type Summary, type TrainerRecord,
} from '@/lib/math-trainer';
import './math-trainer.css';

const levels = { easy: 'Leicht', medium: 'Mittel', hard: 'Schwer', custom: 'Eigene Bereiche' };
const modes = { timed: '60 Sekunden', twenty: '20 Aufgaben' };

const feedbackDuration = (correct: boolean) => correct ? 800 : 2500;
const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const formatNumber = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const time = (ms: number) => formatNumber.format(ms / 1000) + ' s';
const score = (s: Summary) => s.settings.mode === 'timed' ? s.correct + ' richtig' : s.correct + '/20 in ' + time(s.durationMs);
const describe = (s: Settings) => [modes[s.mode], ...(OPERATIONS.some(op => s.operations.includes(op)) ? [levels[s.level]] : []),
  s.operations.map(op => labels[op]).join(', ')].join(' · ');

// Keep pending changes in order across navigation and retry them after a storage error.
// Each write re-reads the stored record in the same transaction, so rounds finished
// in another window are kept.
type Edit = (record: TrainerRecord) => TrainerRecord;
let queue = Promise.resolve();
let diskRecord = emptyRecord();
const pending: Edit[] = [];
function syncRecord(edit?: Edit) {
  async function sync() {
    if (!pending.length) {
      diskRecord = readRecord(await readTrainerRecord('math-trainer'));
      return { record: diskRecord, warning: '' };
    }
    const edits = pending.splice(0);
    try {
      diskRecord = await updateTrainerRecord('math-trainer',
        stored => edits.reduce((record, change) => change(record), readRecord(stored)));
    } catch (error) {
      pending.unshift(...edits);
      throw error;
    }
    return { record: diskRecord, warning: '' };
  }
  const done = queue.then(async () => {
    if (edit) pending.push(edit);
    try {
      return await sync();
    } catch {
      return {
        record: pending.reduce((record, change) => change(record), diskRecord),
        warning: pending.length ? 'Der Trainingsstand konnte nicht gespeichert werden.' : 'Der Trainingsstand konnte nicht geladen werden.',
      };
    }
  });
  queue = done.then(() => {}, () => {});
  return done;
}

const groups = [
  { id: 'basic', name: 'Grundrechnen', types: OPERATIONS, operands: ['Erste Zahl', 'Zweite Zahl'] },
  { id: 'products', name: 'Mal zweistellig', types: PRODUCTS, operands: ['Erster Faktor', 'Zweiter Faktor'] },
  { id: 'percent', name: 'Prozent', types: PERCENTAGES, operands: ['Prozentsatz', 'Grundwert'] },
] as const;
type Draft = { left: string[]; right: string[] };
const draftFrom = (b: Bounds): Draft => ({ left: b.left.map(String), right: b.right.map(String) });

function rangeError(group: Group, draft: Draft) {
  const [min, max] = LIMITS[group];
  for (const [i, side] of (['left', 'right'] as const).entries()) {
    const name = groups.find(g => g.id === group)!.operands[i];
    if (draft[side].some(v => !/^\d+$/.test(v) || Number(v) < min || Number(v) > max)) {
      return name + ' – gib bei „von“ und „bis“ ganze Zahlen zwischen ' + min + ' und ' + max + ' ein.';
    }
    if (Number(draft[side][0]) > Number(draft[side][1])) return name + ' – „von“ darf höchstens so groß wie „bis“ sein.';
  }
  return '';
}

function Setup({ record, onChange, onStart }: {
  record: TrainerRecord; onChange: (settings: Settings) => void; onStart: () => void;
}) {
  const settings = record.settings;
  const [drafts, setDrafts] = useState(() => ({
    basic: draftFrom(settings.basic), products: draftFrom(settings.products), percent: draftFrom(settings.percent),
  }));
  const [info, setInfo] = useState<Operation | null>(null);
  const [cleared, setCleared] = useState(false);
  const selected = cleared ? [] : settings.operations;
  const best = record.best[bestKey(settings)];
  const impossible = cleared ? [] : impossibleTypes(settings);
  const groupError = (id: Group) => {
    if ((id === 'basic' && settings.level !== 'custom') || (id === 'percent' && !settings.customPercent)) return '';
    return rangeError(id, drafts[id]);
  };
  const errors = groups.flatMap(({ id, name, types }) => {
    if (!types.some(op => selected.includes(op))) return [];
    const error = groupError(id);
    if (error) return [name + ' · ' + error];
    return types.filter(op => impossible.includes(op)).map(op =>
      '„' + labels[op] + '“ ist mit diesen Bereichen unmöglich. Passe die Grenzen an oder wähle den Typ ab.');
  });
  if (!selected.length) errors.push('Wähle mindestens einen Aufgabentyp.');

  function toggle(op: Operation) {
    const operations = TYPES.filter(value => value === op ? !selected.includes(op) : selected.includes(value));
    setCleared(!operations.length);
    if (operations.length) onChange({ ...settings, operations });
  }
  function edit(group: Group, side: keyof Draft, index: number, value: string) {
    const draft = { ...drafts[group], [side]: drafts[group][side].map((v, i) => i === index ? value : v) };
    setDrafts({ ...drafts, [group]: draft });
    if (!rangeError(group, draft)) {
      const bounds: Bounds = { left: [Number(draft.left[0]), Number(draft.left[1])],
        right: [Number(draft.right[0]), Number(draft.right[1])] };
      onChange({ ...settings, [group]: bounds });
    }
  }

  return <section className="math-setup" aria-label="Einstellungen">
    {groups.map(({ id, name, types, operands }) => {
      const count = types.filter(op => selected.includes(op)).length;
      const custom = id === 'products' || (id === 'basic' ? settings.level === 'custom' : settings.customPercent);
      const error = groupError(id);
      return <details key={id} className="math-section" open={id === 'basic'}>
        <summary className="math-section-title">{name}<span>{count} gewählt</span></summary>
        <div className="math-type-list">
          {types.map(op => <div className="math-type" key={op}>
            <label className="math-type-label"><input type="checkbox" checked={selected.includes(op)}
              onChange={() => toggle(op)} />{labels[op]}</label>
            {id !== 'basic' && <button className="math-info" aria-label={'Rechentrick für ' + labels[op]}
              aria-expanded={info === op} aria-controls={'math-trick-' + op}
              onClick={() => setInfo(info === op ? null : op)}><Info size={18} aria-hidden /></button>}
            {id !== 'basic' && <p id={'math-trick-' + op} className="math-hint" hidden={info !== op}>{example(op)}</p>}
          </div>)}
        </div>
        <details className="math-ranges">
          <summary>Bereich anpassen{id === 'basic' && ' · ' + levels[settings.level]}</summary>
          {id === 'basic' && <label className="math-setting">Stufe
            <select value={settings.level} onChange={e => onChange({ ...settings, level: e.target.value as Settings['level'] })}>
              {[...LEVELS, 'custom' as const].map(l => <option key={l} value={l}>{levels[l]}</option>)}
            </select></label>}
          {id === 'percent' && <label className="math-setting">Zahlenbereiche
            <select value={settings.customPercent ? 'custom' : 'auto'}
              onChange={e => onChange({ ...settings, customPercent: e.target.value === 'custom' })}>
              <option value="auto">Passend zum Typ</option><option value="custom">Eigene Bereiche</option>
            </select></label>}
          {id === 'percent' && !custom && <ul className="math-defaults">
            {PERCENTAGES.filter(op => selected.includes(op)).map(op => <li key={op}>
              {labels[op]} · {PERCENT_DEFAULTS[op].left.join('–')} % von {PERCENT_DEFAULTS[op].right.join('–')}
            </li>)}
          </ul>}
          {custom && (['left', 'right'] as const).map((side, i) => <fieldset className="math-bounds" key={side}>
            <legend>{operands[i]}</legend>
            {['von', 'bis'].map((label, index) => <label key={label}>{label}
              <input inputMode="numeric" type="text" value={drafts[id][side][index]}
                aria-label={name + ', ' + operands[i] + ' ' + label}
                aria-describedby={error ? 'math-error-' + id : undefined}
                onChange={e => edit(id, side, index, e.target.value)} />
            </label>)}
          </fieldset>)}
          {error && <p role="status" id={'math-error-' + id} className="math-hint">{error}</p>}
        </details>
      </details>;
    })}
    <fieldset className="math-group">
      <legend>Modus</legend>
      <div className="math-options">
        {MODES.map(mode => <label key={mode} className="math-choice">
          <input className="math-radio" type="radio" name="math-mode" checked={settings.mode === mode}
            onChange={() => onChange({ ...settings, mode })} />{modes[mode]}
        </label>)}
      </div>
    </fieldset>
    <div className="math-errors" id="math-start-errors" aria-live="polite">
      {errors.map(error => <p key={error}>{error}</p>)}
    </div>
    <button className="math-primary math-start" disabled={errors.length > 0} aria-describedby={errors.length ? 'math-start-errors' : undefined} onClick={onStart}>Runde starten</button>
    {!errors.length && <p className="math-best" aria-live="polite">{best ? 'Bestwert · ' + score(best) : 'Noch kein Bestwert für diese Auswahl.'}</p>}
    {record.history.length > 0 && <section className="math-history">
      <h2 className="math-heading">Letzte Durchgänge</h2>
      <ul className="math-list">{record.history.slice(0, 5).map((s, i) => <li className="math-row" key={i}>
        <div><time dateTime={new Date(s.finishedAt).toISOString()}>{date.format(s.finishedAt)}</time>
          <small className="math-detail">{describe(s.settings)}</small></div>
        <strong>{score(s)}</strong>
      </li>)}</ul>
    </section>}
  </section>;
}

function Play({ initial, onFinish }: { initial: Round; onFinish: (result: Result, showAfterMs: number) => void }) {
  const [round, setRound] = useState(initial);
  const [entry, setEntry] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const answerField = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const timed = round.settings.mode === 'timed';
  const last = round.submittedAt === null ? undefined : round.answers.at(-1);
  const correct = round.answers.filter(isCorrect).length;
  const decimals = round.settings.operations.includes('digitPercent');
  const feedbackMs = feedbackDuration(!last || isCorrect(last));

  const tick = useEffectEvent(() => {
    if (finished.current) return;
    const now = performance.now();
    const givingFeedback = round.submittedAt !== null && now - round.submittedAt < feedbackMs;
    if (roundComplete(round, now)) {
      finished.current = true;
      // Keep the last answer's feedback visible for its remaining time, otherwise show the result at once.
      onFinish(evaluateRound(round, Date.now()), givingFeedback ? feedbackMs - (now - round.submittedAt!) : 0);
      return;
    }
    setElapsedSeconds(Math.floor((now - round.startedAt) / 1000));
    if (round.submittedAt !== null && !givingFeedback) {
      setRound(nextQuestion(round, now));
      setEntry('');
    }
  });
  useEffect(() => {
    window.scrollTo(0, 0);
    answerField.current?.focus({ preventScroll: true });
    const timer = window.setInterval(tick, 100);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  function press(key: string) {
    const now = performance.now();
    if (finished.current || round.submittedAt !== null || roundComplete(round, now)) return;
    if (key === 'Enter') {
      const next = submitAnswer(round, entry, now);
      setRound(next);
      if (next !== round && roundComplete(next, now)) {
        finished.current = true;
        onFinish(evaluateRound(next, Date.now()), feedbackDuration(isCorrect(next.answers.at(-1)!)));
      }
    } else if (key === 'Backspace') {
      setEntry(value => value.slice(0, -1));
    } else {
      setEntry(value => {
        if (key === ',' || key === '.') return decimals && !value.includes(',') ? (value || '0') + ',' : value;
        const next = value === '0' ? key : value + key;
        return /^\d{1,8}(,\d{0,2})?$/.test(next) ? next : value;
      });
    }
  }
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a')) return;
    if (!/^[\d.,]$/.test(event.key) && event.key !== 'Backspace' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat || event.key === 'Backspace') press(event.key);
  });
  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  function keypadButton(key: string, label = key) {
    const locked = Boolean(last) || (key === 'Enter' && answerHundredths(entry, decimals) === null);
    return <button key={key} type="button" aria-label={label} aria-disabled={locked}
      className={key === 'Enter' ? 'math-key math-primary' : 'math-key'}
      onClick={event => {
        if (!locked) press(key);
        if (event.detail > 0) answerField.current?.focus({ preventScroll: true });
      }}>{key === 'Backspace' ? <Delete aria-hidden /> : key === ',' ? ',' : label}</button>;
  }

  return <section className="math-play" aria-label="Laufende Runde">
    <div className="math-progress">
      <div>{timed ? 'Restzeit' : 'Aufgabe'} <strong>{timed ? Math.max(0, TIME_LIMIT_MS / 1000 - elapsedSeconds) + ' s'
        : Math.min(QUESTION_LIMIT, round.answers.length + (last ? 0 : 1)) + ' / ' + QUESTION_LIMIT}</strong></div>
      {!timed && <span>{elapsedSeconds} s</span>}
      <div>Richtig <strong>{correct}</strong></div>
    </div>
    <div className="math-equation" data-long={formula(round.question).length > 12} aria-live="polite" aria-atomic="true">
      <span aria-hidden>{formula(round.question)}</span>
      <span className="math-sr">{formula(round.question).replace('²', ' zum Quadrat').replace('?', 'wie viel')}</span>
    </div>
    <input className="math-answer" ref={answerField} aria-label="Deine Antwort" placeholder="Antwort"
      inputMode="none" readOnly value={entry} />
    <p className="math-feedback" data-correct={last && isCorrect(last)} role="status" aria-atomic="true">
      {last && (isCorrect(last) ? 'Richtig' : 'Falsch. Richtig ist ' + formatNumber.format(last.question.solution) + (last.question.operation === 'findPercent' ? ' %' : '') + '. ' + trick(last.question))}
    </p>
    <div className="math-keypad" data-decimals={decimals} role="group" aria-label="Ziffernblock">
      {digits.map(digit => keypadButton(digit))}
      {keypadButton('Backspace', 'Letzte Ziffer löschen')}{keypadButton('0')}{decimals && keypadButton(',', 'Komma')}{keypadButton('Enter', 'OK')}
    </div>
  </section>;
}

function Results({ result, newBest, onAgain, onSetup }: {
  result: Result; newBest: boolean; onAgain: () => void; onSetup: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const s = result.summary;
  return <section aria-label="Auswertung">
    <h2 className="math-title" ref={title} tabIndex={-1}>Ergebnis</h2>
    <p className="math-detail">{describe(s.settings)}</p>
    <dl className="math-stats">
      <div><dt>Richtig</dt><dd>{s.correct}</dd></div>
      <div><dt>Falsch</dt><dd>{s.wrong}</dd></div>
      <div><dt>Trefferquote</dt><dd>{Math.round(result.accuracy * 100)} %</dd></div>
      <div><dt>Ø Zeit pro Aufgabe</dt><dd>{result.averageMs === null ? '–' : time(result.averageMs)}</dd></div>
    </dl>
    <p className="math-result-note" role="status">{newBest ? 'Neuer Bestwert' : 'Kein neuer Bestwert'} · Gesamtzeit {time(s.durationMs)}</p>
    <div className="math-options">
      <button className="math-primary" onClick={onAgain}>Nochmal</button>
      <button className="math-secondary" onClick={onSetup}>Einstellungen</button>
    </div>
    {result.byType.length > 1 && <section className="math-history">
      <h3 className="math-heading">Trefferquote je Aufgabentyp</h3>
      <ul className="math-list">{result.byType.map(({ operation, total, correct }) => <li className="math-row" key={operation}>
        <span>{labels[operation]}</span><strong>{total ? correct + '/' + total + ' · ' + Math.round(100 * correct / total) + ' %' : 'Keine Antwort'}</strong>
      </li>)}</ul>
    </section>}
    {result.mistakes.length > 0 && <section className="math-history">
      <h3 className="math-heading">Falsch beantwortete Aufgaben</h3>
      <ol className="math-list">{result.mistakes.map((a, i) => <li className="math-row" key={i}>
        <strong>{formula(a.question, true)}</strong><span>Deine Antwort: {formatNumber.format(a.value)}</span>
        {trick(a.question) && <small className="math-mistake-trick">{trick(a.question)}</small>}
      </li>)}</ol>
    </section>}
  </section>;
}

export default function MathTrainer() {
  const [record, setRecord] = useState<TrainerRecord | null>(null);
  const [warning, setWarning] = useState('');
  const [round, setRound] = useState<Round | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [newBest, setNewBest] = useState(false);
  const revision = useRef(0);
  const showResult = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(showResult.current), []);

  useEffect(() => {
    let active = true;
    syncRecord().then(state => {
      if (active) { setRecord(state.record); setWarning(state.warning); }
    });
    return () => { active = false; };
  }, []);

  function save(change: Edit, local: TrainerRecord, summary?: Summary) {
    const version = ++revision.current;
    setRecord(local);
    void syncRecord(change).then(state => {
      if (version !== revision.current) return;
      setRecord(state.record);
      setWarning(state.warning);
      // A new record retains this round's summary object in the merged state.
      if (summary) setNewBest(state.record.best[bestKey(summary.settings)] === summary);
    });
  }
  function changeSettings(settings: Settings) {
    if (!record) return;
    const change = (current: TrainerRecord) => ({ ...current, settings });
    save(change, change(record));
  }
  function begin() {
    if (!record) return;
    setResult(null);
    setRound(startRound(result?.summary.settings ?? record.settings, performance.now()));
  }
  function finish(outcome: Result, showAfterMs: number) {
    if (!record) return;
    const updated = recordRound(record, outcome.summary);
    setNewBest(updated.newBest);
    // Save at once, so leaving during the last feedback cannot lose the round.
    save(current => recordRound(current, outcome.summary).record, updated.record, outcome.summary);
    showResult.current = window.setTimeout(() => { setRound(null); setResult(outcome); }, showAfterMs);
  }
  function cancel() {
    window.clearTimeout(showResult.current);
    setRound(null);
  }

  return <main className="trainer math-trainer">
    <TrainerHeader title="Kopfrechnen" actions={round && <button className="math-cancel"
      onClick={cancel}>Abbrechen</button>} />
    {!record ? <p className="math-detail" role="status">Trainingsstand wird geladen …</p>
      : round ? <Play initial={round} onFinish={finish} />
      : result ? <Results result={result} newBest={newBest} onAgain={begin} onSetup={() => setResult(null)} />
      : <Setup record={record} onChange={changeSettings} onStart={begin} />}
    {warning && <p className="math-warning" role="status">{warning}</p>}
  </main>;
}
