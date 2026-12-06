import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react';
import { Delete } from 'lucide-react';
import { TrainerHeader } from '@/components/trainer-header';
import { readTrainerRecord, updateTrainerRecord } from '@/lib/local-store';
import {
  LENGTHS, TIMES, accuracyByLength, compareDigits, emptyRecord, formatDigits, generateNumber,
  nextLevel, readRecord, recordRound, type Level, type Settings, type TrainerRecord,
} from '@/lib/number-recall';
import './number-recall.css';

const storeName = 'number-recall';
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
type Edit = (record: TrainerRecord) => TrainerRecord;

// Keep failed edits until the next write or visit. Replay them against the
// current IndexedDB value so another window's settings and rounds survive.
let queue = Promise.resolve();
let disk = emptyRecord();
let pending: Edit[] = [];
function syncRecord(edit?: Edit) {
  const done = queue.then(async () => {
    if (edit) pending.push(edit);
    try {
      disk = pending.length
        ? await updateTrainerRecord(storeName, stored => pending.reduce((r, change) => change(r), readRecord(stored)))
        : readRecord(await readTrainerRecord(storeName));
      pending = [];
      return { record: disk, warning: '' };
    } catch {
      return {
        record: pending.reduce((r, change) => change(r), disk),
        warning: pending.length ? 'Der Trainingsstand konnte nicht gespeichert werden.' : 'Der Trainingsstand konnte nicht geladen werden.',
      };
    }
  });
  queue = done.then(() => {}, () => {});
  return done;
}

function Choices<T extends string | number>({ title, options, value, label, onChange }: {
  title: string; options: readonly T[]; value: T; label: (option: T) => string; onChange: (option: T) => void;
}) {
  return <fieldset className="recall-group">
    <legend>{title}</legend>
    <div className="recall-options">{options.map(option => <label className="recall-choice" key={option}>
      <input className="recall-sr" type="radio" name={'recall-' + title} checked={value === option}
        onChange={() => onChange(option)} />{label(option)}
    </label>)}</div>
  </fieldset>;
}

function Setup({ record, onChange, onStart }: {
  record: TrainerRecord; onChange: (patch: Partial<Settings>) => void; onStart: () => void;
}) {
  const { settings, best, history } = record;
  return <section aria-label="Einstellungen">
    <Choices title="Länge" options={LENGTHS} value={settings.length} label={String} onChange={length => onChange({ length })} />
    <Choices title="Anzeigezeit" options={TIMES} value={settings.seconds} label={s => s + ' s'} onChange={seconds => onChange({ seconds })} />
    <Choices title="Modus" options={['fixed', 'progressive'] as const} value={settings.mode}
      label={m => m === 'fixed' ? 'Feste Länge' : 'Steigernd'} onChange={mode => onChange({ mode })} />
    {settings.mode === 'progressive' && <p className="recall-hint">Nach einer richtigen Runde kommt eine Ziffer dazu, nach zwei falschen in Folge fällt eine weg.</p>}
    <Choices title="Darstellung" options={['pairs', 'plain'] as const} value={settings.display}
      label={d => d === 'pairs' ? 'Zweiergruppen' : 'Am Stück'} onChange={display => onChange({ display })} />
    <button className="recall-primary recall-start" onClick={onStart}>Runde starten</button>
    <section className="recall-stats">
      <h2 className="recall-heading">Statistik</h2>
      {!history.length && !Object.keys(best).length ? <p className="recall-note">Noch keine Runden gespielt.</p> : <>
        <h3 className="recall-subhead">Längste richtige Zahl je Anzeigezeit</h3>
        <dl className="recall-best">{TIMES.map(s => <div key={s}><dt>{s} s</dt><dd>{best[s] ? best[s] + ' Ziffern' : '–'}</dd></div>)}</dl>
        {history.length > 0 && <>
          <h3 className="recall-subhead">Trefferquote je Länge</h3>
          <dl>{accuracyByLength(history).map(([length, count]) => <div className="recall-row" key={length}>
            <dt>{length} Ziffern</dt><dd>{Math.round(count.correct / count.total * 100)} % ({count.correct}/{count.total})</dd>
          </div>)}</dl>
          <h3 className="recall-subhead">Letzte fünf Runden</h3>
          <ol>{history.slice(0, 5).map((round, i) => <li className="recall-row" key={i}>
            <time dateTime={new Date(round.finishedAt).toISOString()}>{date.format(round.finishedAt)}</time>
            <span>{round.seconds} s · {round.correctDigits}/{round.length} richtig</span>
          </li>)}</ol>
        </>}
      </>}
    </section>
  </section>;
}

type Round = { settings: Settings; level: Level; original: string };
type Result = ReturnType<typeof compareDigits>;
type Screen =
  | { phase: 'setup' }
  | { phase: 'memorize' | 'pause' | 'entry'; round: Round }
  | { phase: 'result'; round: Round; entry: string; result: Result };

function Entry({ round, onSubmit }: { round: Round; onSubmit: (entry: string) => void }) {
  const [entry, setEntry] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const length = round.original.length;
  function press(key: string) {
    if (submitted.current) return;
    if (key === 'Enter') {
      if (entry.length === length) {
        submitted.current = true;
        onSubmit(entry);
      }
    } else if (key === 'Backspace') {
      setEntry(value => value.slice(0, -1));
    } else {
      setEntry(value => value.length < length ? value + key : value);
    }
  }
  const keyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Enter' && event.target instanceof Element && event.target.closest('button, a')) return;
    if (!/^\d$/.test(event.key) && event.key !== 'Backspace' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat || event.key === 'Backspace') press(event.key);
  });
  useEffect(() => {
    input.current?.focus();
    window.addEventListener('keydown', keyDown);
    return () => window.removeEventListener('keydown', keyDown);
  }, []);

  return <section className="recall-play" aria-label="Eingabe">
    <h2 className="recall-heading">Jetzt eingeben</h2>
    <input className="recall-answer" ref={input} aria-label="Deine Eingabe" aria-describedby="recall-count"
      inputMode="none" readOnly value={formatDigits(entry, round.settings.display)} />
    <p className="recall-note" id="recall-count">{entry.length} von {length} Ziffern</p>
    <div className="recall-keypad" role="group" aria-label="Ziffernblock">
      {['1','2','3','4','5','6','7','8','9','Backspace','0','Enter'].map(key =>
        <button key={key} className={key === 'Enter' ? 'recall-key recall-primary' : 'recall-key'}
          disabled={key === 'Enter' && entry.length !== length}
          aria-label={key === 'Backspace' ? 'Letzte Ziffer löschen' : undefined}
          onClick={event => {
            press(key);
            if (event.detail > 0 && key !== 'Enter') input.current?.focus({ preventScroll: true });
          }}>{key === 'Backspace' ? <Delete aria-hidden /> : key === 'Enter' ? 'OK' : key}</button>)}
    </div>
  </section>;
}

function MarkedNumber({ digits, matches, display }: { digits: string; matches: boolean[]; display: Settings['display'] }) {
  let index = 0;
  return <div className="recall-marked">{formatDigits(digits, display).split(' ').map((group, i) =>
    <span key={i} className="recall-digit-group">{Array.from(group, digit => {
      const position = index++;
      return <span key={position} className="recall-digit" data-correct={matches[position]}>
        {digit}<span className="recall-sr">{matches[position] ? ' richtig. ' : ' falsch. '}</span>
      </span>;
    })}</span>)}</div>;
}

export default function NumberRecall() {
  const [record, setRecord] = useState<TrainerRecord | null>(null);
  const [warning, setWarning] = useState('');
  const [screen, setScreen] = useState<Screen>({ phase: 'setup' });
  const [remaining, setRemaining] = useState(0);
  const revision = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    syncRecord().then(state => {
      if (active) { setRecord(state.record); setWarning(state.warning); }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    heading.current?.focus();
    if (screen.phase === 'pause') {
      const timer = window.setTimeout(() => setScreen({ ...screen, phase: 'entry' }), 500);
      return () => window.clearTimeout(timer);
    }
    if (screen.phase !== 'memorize') return;
    const round = screen.round;
    const deadline = performance.now() + round.settings.seconds * 1000;
    function tick() {
      const ms = Math.max(0, deadline - performance.now());
      setRemaining(ms);
      if (ms === 0) setScreen(current => current === screen ? { round, phase: 'pause' } : current);
    }
    const timer = window.setInterval(tick, 50);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [screen]);

  function save(change: Edit) {
    const version = ++revision.current;
    setRecord(current => current && change(current));
    void syncRecord(change).then(state => {
      if (revision.current === version) { setRecord(state.record); setWarning(state.warning); }
    });
  }
  function begin(settings: Settings, level: Level) {
    const original = generateNumber(level.length);
    setRemaining(settings.seconds * 1000);
    setScreen({ phase: 'memorize', round: { settings, level, original } });
  }
  function finish(round: Round, entry: string) {
    const result = compareDigits(round.original, entry);
    const summary = { length: round.original.length, seconds: round.settings.seconds, correctDigits: result.correctDigits, finishedAt: Date.now() };
    save(current => recordRound(current, summary));
    setScreen({ phase: 'result', round, entry, result });
  }

  const seconds = Math.ceil(remaining / 1000);
  const status = screen.phase === 'memorize' ? 'Einprägen, noch ' + seconds + (seconds === 1 ? ' Sekunde' : ' Sekunden')
    : screen.phase === 'entry' ? 'Jetzt eingeben' : '';
  return <main className="trainer recall-trainer">
    <TrainerHeader title="Zahl merken" />
    <p role="status" aria-atomic="true" className="recall-sr">{status}</p>
    {!record && <p className="recall-note" role="status">Trainingsstand wird geladen …</p>}
    {record && screen.phase === 'setup' && <Setup record={record}
      onChange={patch => save(current => ({ ...current, settings: { ...current.settings, ...patch } }))}
      onStart={() => begin(record.settings, { length: record.settings.length, misses: 0 })} />}
    {screen.phase === 'memorize' && <section className="recall-play" aria-label="Einprägen">
      <h2 className="recall-heading" ref={heading} tabIndex={-1}>Einprägen</h2>
      <div className="recall-number" tabIndex={0} role="group" aria-label={'Zahl: ' + screen.round.original.split('').join(' ')}
        style={{ '--recall-chars': formatDigits(screen.round.original, screen.round.settings.display).length } as CSSProperties}>
        <span aria-hidden>{formatDigits(screen.round.original, screen.round.settings.display)}</span>
      </div>
      <progress className="recall-timer" aria-hidden value={remaining} max={screen.round.settings.seconds * 1000} />
      <p className="recall-note" aria-hidden>Noch {seconds} {seconds === 1 ? 'Sekunde' : 'Sekunden'}</p>
      <button className="recall-secondary" onClick={() => setScreen({ ...screen, phase: 'pause' })}>Fertig eingeprägt</button>
    </section>}
    {screen.phase === 'entry' && <Entry round={screen.round} onSubmit={entry => finish(screen.round, entry)} />}
    {screen.phase === 'result' && <section className="recall-result" aria-label="Auswertung">
      <h2 className="recall-title" ref={heading} tabIndex={-1}>{screen.result.correct ? 'Richtig' : 'Falsch'}</h2>
      <p className="recall-note">{screen.result.correctDigits} von {screen.round.original.length} Ziffern richtig</p>
      <dl className="recall-comparison">
        {([['Originalzahl', screen.round.original], ['Deine Eingabe', screen.entry]] as const).map(([label, digits]) => <div key={label}>
          <dt>{label}</dt><dd><MarkedNumber digits={digits} matches={screen.result.matches} display={screen.round.settings.display} /></dd>
        </div>)}
      </dl>
      <div className="recall-options">
        <button className="recall-primary" onClick={() => begin(screen.round.settings,
          nextLevel(screen.round.settings, screen.round.level, screen.result.correct))}>Nächste Zahl</button>
        <button className="recall-secondary" onClick={() => setScreen({ phase: 'setup' })}>Einstellungen</button>
      </div>
    </section>}
    {warning && <p className="recall-note" role="status">{warning}</p>}
  </main>;
}
