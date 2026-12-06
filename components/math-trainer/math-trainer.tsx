import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Delete } from 'lucide-react';
import { TrainerHeader } from '@/components/trainer-header';
import { readTrainerRecord, updateTrainerRecord } from '@/lib/local-store';
import {
  LEVELS, MODES, OPERATIONS, QUESTION_LIMIT, TIME_LIMIT_MS, bestKey, emptyRecord,
  evaluateRound, isCorrect, nextQuestion, readRecord, recordRound, roundComplete, startRound, submitAnswer,
  type Operation, type Question, type Result, type Round, type Settings, type Summary, type TrainerRecord,
} from '@/lib/math-trainer';
import './math-trainer.css';

const operationLabels = { plus: 'Plus', minus: 'Minus', times: 'Mal', divide: 'Geteilt' };
const signs = { plus: '+', minus: '−', times: '×', divide: '÷' };
const levels = { easy: 'Leicht', medium: 'Mittel', hard: 'Schwer' };
const modes = { timed: '60 Sekunden', twenty: '20 Aufgaben' };
const feedbackMs = 800;
const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const seconds = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const time = (ms: number) => seconds.format(ms / 1000) + ' s';
const formula = (q: Question) => [q.left, signs[q.operation], q.right].join(' ');
const score = (s: Summary) => s.settings.mode === 'timed' ? s.correct + ' richtig' : s.correct + '/20 in ' + time(s.durationMs);
const describe = (s: Settings) => [modes[s.mode], levels[s.level], s.operations.map(op => signs[op]).join(' ')].join(' · ');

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

function Setup({ record, onChange, onStart }: {
  record: TrainerRecord; onChange: (settings: Settings) => void; onStart: () => void;
}) {
  const settings = record.settings;
  const best = record.best[bestKey(settings)];
  function toggle(op: Operation) {
    const operations = OPERATIONS.filter(value => value === op ? !settings.operations.includes(op) : settings.operations.includes(value));
    if (operations.length) onChange({ ...settings, operations });
  }

  return <section className="math-setup" aria-label="Einstellungen">
    <fieldset className="math-group">
      <legend>Rechenarten</legend>
      <div className="math-options">
        {OPERATIONS.map(op => <button key={op} type="button" className="math-choice"
          aria-pressed={settings.operations.includes(op)}
          aria-disabled={settings.operations.length === 1 && settings.operations[0] === op}
          onClick={() => toggle(op)}>
          <span className="math-symbol" aria-hidden>{signs[op]}</span>{operationLabels[op]}
        </button>)}
      </div>
    </fieldset>
    <fieldset className="math-group">
      <legend>Stufe</legend>
      <div className="math-options">
        {LEVELS.map(level => <label key={level} className="math-choice">
          <input className="math-radio" type="radio" name="math-level" checked={settings.level === level}
            onChange={() => onChange({ ...settings, level })} />{levels[level]}
        </label>)}
      </div>
    </fieldset>
    <fieldset className="math-group">
      <legend>Modus</legend>
      <div className="math-options">
        {MODES.map(mode => <label key={mode} className="math-choice">
          <input className="math-radio" type="radio" name="math-mode" checked={settings.mode === mode}
            onChange={() => onChange({ ...settings, mode })} />{modes[mode]}
        </label>)}
      </div>
    </fieldset>
    <button className="math-primary math-start" onClick={onStart}>Runde starten</button>
    <p className="math-best" aria-live="polite">{best ? 'Bestwert · ' + score(best) : 'Noch kein Bestwert für diese Auswahl.'}</p>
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
    const displayTime = round.settings.mode === 'twenty' && round.answers.length === QUESTION_LIMIT ? round.submittedAt! : now;
    setElapsedSeconds(Math.floor((displayTime - round.startedAt) / 1000));
    if (round.submittedAt !== null && !givingFeedback) {
      setRound(nextQuestion(round, now));
      setEntry('');
    }
  });
  useEffect(() => {
    answerField.current?.focus({ preventScroll: true });
    const timer = window.setInterval(tick, 100);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);

  function press(key: string) {
    const now = performance.now();
    if (round.submittedAt !== null || roundComplete(round, now)) return;
    if (key === 'Enter') {
      setRound(submitAnswer(round, entry, now));
    } else if (key === 'Backspace') {
      setEntry(value => value.slice(0, -1));
    } else {
      setEntry(value => (value === '0' ? key : value + key).slice(0, 6));
    }
  }
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a')) return;
    if (!/^\d$/.test(event.key) && event.key !== 'Backspace' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat || event.key === 'Backspace') press(event.key);
  });
  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  function keypadButton(key: string, label = key) {
    const locked = Boolean(last) || (key === 'Enter' && !entry);
    return <button key={key} type="button" aria-label={label} aria-disabled={locked}
      className={key === 'Enter' ? 'math-key math-primary' : 'math-key'}
      onClick={event => {
        if (!locked) press(key);
        if (event.detail > 0) answerField.current?.focus({ preventScroll: true });
      }}>{key === 'Backspace' ? <Delete aria-hidden /> : label}</button>;
  }

  return <section className="math-play" aria-label="Laufende Runde">
    <div className="math-progress">
      <div>{timed ? 'Restzeit' : 'Aufgabe'} <strong>{timed ? Math.max(0, TIME_LIMIT_MS / 1000 - elapsedSeconds) + ' s'
        : Math.min(QUESTION_LIMIT, round.answers.length + (last ? 0 : 1)) + ' / ' + QUESTION_LIMIT}</strong></div>
      {!timed && <span>{elapsedSeconds} s</span>}
      <div>Richtig <strong>{correct}</strong></div>
    </div>
    <div className="math-equation" aria-live="polite" aria-atomic="true">
      <span aria-hidden>{formula(round.question)}</span>
      <span className="math-sr">{round.question.left} {operationLabels[round.question.operation]} {round.question.right}</span>
    </div>
    <input className="math-answer" ref={answerField} aria-label="Deine Antwort" placeholder="Antwort"
      inputMode="none" readOnly value={entry} />
    <p className="math-feedback" data-correct={last && isCorrect(last)} role="status" aria-atomic="true">
      {last && (isCorrect(last) ? 'Richtig' : 'Falsch. Richtig ist ' + last.question.solution + '.')}
    </p>
    <div className="math-keypad" role="group" aria-label="Ziffernblock">
      {digits.map(digit => keypadButton(digit))}
      {keypadButton('Backspace', 'Letzte Ziffer löschen')}{keypadButton('0')}{keypadButton('Enter', 'OK')}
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
    {result.mistakes.length > 0 && <section className="math-history">
      <h3 className="math-heading">Falsch beantwortete Aufgaben</h3>
      <ol className="math-list">{result.mistakes.map((a, i) => <li className="math-row" key={i}>
        <strong>{formula(a.question)} = {a.question.solution}</strong><span>Deine Antwort: {a.value}</span>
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
