import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import { Check, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { TrainerHeader } from '@/components/trainer-header';
import { memoryApi, readTrainerRecord, updateTrainerRecord } from '@/lib/local-store';
import { applyMappings, symbolBackground } from '@/lib/memory';
import { symbolIcons } from '@/lib/symbol-icons';
import {
  bestKey, elapsedMs, flipCard, formatDuration, hideMismatch, newGame, parsePairsRecord, emptyPairsRecord, recordRun,
  pairsRanges, pairsSizes, deckRange, startSearch, memorizeSeconds, memorizeOptions, chooseMemorize, defaultMemorizeSeconds,
  type MemorizeSeconds, type PairsGame as Game, type PairsMode, type PairsRecord, type PairsScore, type PairsSettings,
} from '@/lib/pairs-game';
import './pairs-game.css';

const STORE = 'pairs-game';
const MISMATCH_MS = 900;
const modeLabels: Record<PairsMode, string> = { pictures: 'Bilder', numbers: 'Zahl und Bild' };
const intro = 'Präge dir die Karten ein. Danach findest du die Paare aus dem Gedächtnis.';
const modeHints: Record<PairsMode, string> = {
  pictures: 'Zwei gleiche Bilder bilden ein Paar.',
  numbers: 'Eine Zahl und ihr Bild aus dem Baumgedächtnis bilden ein Paar.',
};

type Action = { type: 'flip'; id: number; now: number } | { type: 'hide'; turn: number } | { type: 'search'; now: number } | { type: 'new'; game: Game };
function reducer(game: Game, action: Action): Game {
  if (action.type === 'flip') return flipCard(game, action.id, action.now);
  if (action.type === 'search') return startSearch(game, action.now);
  if (action.type === 'hide') return hideMismatch(game, action.turn);
  return action.game;
}
const emptyGame: Game = { phase: 'search', cards: [], open: [], found: [], moves: 0, mistakes: 0, turn: 0, startedAt: null, finishedAt: null };

type Result = { mistakes: number; timeMs: number; memorize: MemorizeSeconds; newBest: boolean; previous?: PairsScore; settings: PairsSettings };
type Look = ReturnType<typeof applyMappings>;

function SymbolIcon({ name }: { name: string }) {
  const Icon = symbolIcons[name as keyof typeof symbolIcons] ?? symbolIcons.Circle;
  return <Icon strokeWidth={1.5} aria-hidden />;
}

// Long single words shrink instead of breaking in the middle.
function longestWord(name: string) {
  return Math.max(8, ...name.split(/\s+/).map(word => word.length));
}

function scoreText(score: { mistakes: number; timeMs: number }) {
  return `${score.mistakes} Fehler · ${formatDuration(score.timeMs)}`;
}

function Segmented<T extends string | number>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean;
}) {
  return <fieldset className="pairs-field" disabled={disabled}>
    <legend>{label}</legend>
    <div className="pairs-segments">
      {options.map(o => <button type="button" key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  </fieldset>;
}

export default function PairsGame() {
  const [look, setLook] = useState<Look>(() => applyMappings([]));
  const [record, setRecord] = useState<PairsRecord>(emptyPairsRecord);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [note, setNote] = useState('');
  const [screen, setScreen] = useState<'setup' | 'play'>('setup');
  const [playing, setPlaying] = useState<PairsSettings>(record.settings);
  const [game, dispatch] = useReducer(reducer, emptyGame);
  const [result, setResult] = useState<Result | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [memorizeUntil, setMemorizeUntil] = useState(0);
  const recordRef = useRef(record);
  const statusRef = useRef(status);
  const handledRef = useRef<Game | null>(null);
  const lastMovesRef = useRef(0);
  const boardRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const focusBoardRef = useRef(false);
  const readyRef = useRef<HTMLButtonElement>(null);
  const lastPhaseRef = useRef<Game['phase']>('search');
  const setupRef = useRef<HTMLElement>(null);
  const focusSetupRef = useRef(false);

  // Personal names from the Baumgedächtnis, read only. Defaults if that fails.
  useEffect(() => {
    let alive = true;
    memoryApi().then(state => { if (alive) setLook(applyMappings(state.mappings)); }).catch(() => { /* keep default symbols */ });
    readTrainerRecord(STORE).then(raw => {
      if (!alive) return;
      const loaded = parsePairsRecord(raw);
      recordRef.current = loaded; statusRef.current = 'ok';
      setRecord(loaded); setPlaying(loaded.settings); setStatus('ok');
    }, () => {
      if (!alive) return;
      // Without a readable record nothing is written, so stored best scores are never overwritten.
      statusRef.current = 'failed'; setStatus('failed');
      setNote('Bestwerte konnten nicht geladen werden. Du kannst trotzdem spielen, Ergebnisse werden aber nicht gespeichert.');
    });
    return () => { alive = false; };
  }, []);

  // Apply a change locally and to the stored record in one transaction, so a second
  // window cannot overwrite results. Resolves true once the change is saved.
  const commitSeqRef = useRef(0);
  const commit = useCallback((edit: (current: PairsRecord) => PairsRecord) => {
    const next = edit(recordRef.current);
    const seq = ++commitSeqRef.current;
    recordRef.current = next;
    setRecord(next);
    if (statusRef.current !== 'ok') return Promise.resolve(false);
    return updateTrainerRecord(STORE, stored => edit(parsePairsRecord(stored))).then(saved => {
      // Transactions run in order. Only the newest one holds every change, so an
      // older one must not roll back a setting the player has changed since.
      if (seq === commitSeqRef.current) {
        recordRef.current = saved;
        setRecord(saved);
      }
      setNote('');
      return true;
    }, error => {
      setNote(error instanceof Error ? error.message : 'Der Trainingsstand konnte nicht gespeichert werden.');
      return false;
    });
  }, []);

  const settings = record.settings;
  const changeSettings = (patch: Partial<PairsSettings>) => void commit(current => ({ ...current, settings: { ...current.settings, ...patch } }));
  const changeMemorize = (seconds: MemorizeSeconds) => void commit(current => ({ ...current, settings: chooseMemorize(current.settings, seconds) }));

  const start = (chosen: PairsSettings) => {
    const seconds = memorizeSeconds(chosen);
    const game = newGame(chosen, Math.random);
    setPlaying(chosen);
    setResult(null);
    setShowResult(false);
    setAnnouncement(`Präge dir die ${game.cards.length} Karten ein. Du hast ${seconds} Sekunden.`);
    lastMovesRef.current = 0;
    lastPhaseRef.current = 'memorize';
    setMemorizeUntil(Date.now() + seconds * 1000);
    setNow(Date.now());
    dispatch({ type: 'new', game });
    setScreen('play');
  };
  const endMemorize = () => dispatch({ type: 'search', now: Date.now() });

  // End of the memorize phase: all cards turn over at once and the search time starts.
  const memorizing = screen === 'play' && game.phase === 'memorize' && game.cards.length > 0;
  useEffect(() => {
    if (!memorizing) return;
    const timer = window.setTimeout(() => dispatch({ type: 'search', now: Date.now() }), Math.max(0, memorizeUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [memorizing, memorizeUntil]);
  useEffect(() => {
    if (lastPhaseRef.current === game.phase) return;
    lastPhaseRef.current = game.phase;
    if (game.phase !== 'search' || game.cards.length === 0) return;
    setAnnouncement('Karten verdeckt, finde die Paare.');
    focusBoardRef.current = true;
  }, [game.phase, game.cards.length]);

  // Turn a wrong pair back after a short look. A newer move cancels the timer.
  useEffect(() => {
    if (game.open.length < 2) return;
    const turn = game.turn;
    const timer = window.setTimeout(() => dispatch({ type: 'hide', turn }), MISMATCH_MS);
    return () => window.clearTimeout(timer);
  }, [game.open.length, game.turn]);

  // Running clock while memorizing and while searching.
  const running = memorizing || (screen === 'play' && game.startedAt !== null && game.finishedAt === null);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), memorizing ? 200 : 500);
    return () => window.clearInterval(timer);
  }, [running, memorizing]);

  // Personal names may repeat. Then the number keeps cards distinguishable for screen readers.
  const repeatedNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const symbol of look.symbols) counts.set(symbol.name, (counts.get(symbol.name) ?? 0) + 1);
    return counts;
  }, [look]);
  const symbolName = (pair: number) => {
    const name = look.symbols[pair - 1]?.name;
    if (!name) return String(pair);
    return (repeatedNames.get(name) ?? 0) > 1 ? `${name} (${pair})` : name;
  };
  const cardText = (id: number) => {
    const card = game.cards[id];
    if (!card) return '';
    return card.face === 'number' ? String(card.pair) : symbolName(card.pair);
  };

  // Screen reader feedback after each move, and the result once all pairs are found.
  useEffect(() => {
    if (game.moves === lastMovesRef.current) return;
    lastMovesRef.current = game.moves;
    if (game.finishedAt !== null) return;
    // The counters keep two equal messages in a row distinct, so they are read again.
    if (game.open.length === 2) setAnnouncement(`Kein Paar: ${cardText(game.open[0])} und ${cardText(game.open[1])}. ${game.mistakes} Fehler.`);
    else {
      const last = game.found[game.found.length - 1];
      const card = game.cards[last];
      const left = (game.cards.length - game.found.length) / 2;
      if (card) setAnnouncement(`Paar gefunden: ${symbolName(card.pair)}. Noch ${left} ${left === 1 ? 'Paar' : 'Paare'}.`);
    }
  }, [game, look]);

  useEffect(() => {
    if (game.finishedAt === null || handledRef.current === game) return;
    handledRef.current = game;
    const timeMs = elapsedMs(game, game.finishedAt);
    const memorize = memorizeSeconds(playing);
    const run = { mode: playing.mode, size: playing.size, range: deckRange(playing), memorize, mistakes: game.mistakes, moves: game.moves, timeMs, at: new Date(game.finishedAt).toISOString() };
    const outcome = recordRun(recordRef.current, run);
    void commit(current => recordRun(current, run).record).then(saved => {
      if (!saved) setNote('Dieses Ergebnis gilt nur für diese Sitzung und wurde nicht gespeichert.');
    });
    setResult({ mistakes: game.mistakes, timeMs, memorize, newBest: outcome.newBest, previous: outcome.previous, settings: playing });
    setAnnouncement(`Alle Paare gefunden, ${game.mistakes} Fehler in ${formatDuration(timeMs)} Minuten.${outcome.newBest ? ' Neuer Bestwert.' : ''}`);
  }, [game, playing, commit]);

  // Leave the last pair visible for a moment before the result replaces the board.
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setShowResult(true), 700);
    return () => window.clearTimeout(timer);
  }, [result]);

  // Keep keyboard focus useful when the board or the result appears.
  useEffect(() => {
    if (showResult) resultRef.current?.focus();
  }, [showResult]);
  // While memorizing the ready button has the focus, afterwards the first card.
  useEffect(() => {
    if (memorizing) readyRef.current?.focus({ preventScroll: true });
  }, [memorizing, game.cards]);
  useEffect(() => {
    if (!focusBoardRef.current || game.phase !== 'search' || game.cards.length === 0) return;
    focusBoardRef.current = false;
    boardRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }, [game.phase, game.cards]);
  useEffect(() => {
    if (screen !== 'setup' || !focusSetupRef.current) return;
    focusSetupRef.current = false;
    setupRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus();
  }, [screen]);
  const openSettings = () => { focusSetupRef.current = true; setScreen('setup'); };

  const symbolStyle = { '--pairs-symbol-color': look.defaultColor, '--pairs-symbol-bg': symbolBackground(look.defaultColor) } as CSSProperties;
  const finished = game.finishedAt !== null && result !== null && showResult;
  const actions = screen === 'play' ? <>
    <button type="button" className="pairs-icon-button" aria-label="Neu mischen" title="Neu mischen" onClick={() => start(playing)}><RotateCcw size={20} aria-hidden /></button>
    <button type="button" className="pairs-icon-button" aria-label="Einstellungen" title="Einstellungen" onClick={openSettings}><SlidersHorizontal size={20} aria-hidden /></button>
  </> : undefined;

  return <main className="trainer pairs" style={symbolStyle}>
    <TrainerHeader title="Paare finden" actions={actions} />
    <p className="pairs-sr" aria-live="polite">{announcement}</p>
    {/* Not above the board: the board height leaves no room for it. */}
    {note && (screen === 'setup' || finished) && <p className="pairs-note" role="status">{note}</p>}

    {screen === 'setup' && <section className="pairs-setup" aria-label="Einstellungen" ref={setupRef}>
      <p className="pairs-intro">{intro}</p>
      <Segmented label="Modus" value={settings.mode} disabled={status === 'loading'}
        options={(['pictures', 'numbers'] as PairsMode[]).map(m => ({ value: m, label: modeLabels[m] }))}
        onChange={mode => changeSettings({ mode })} />
      <p className="pairs-hint">{modeHints[settings.mode]}</p>
      {settings.mode === 'numbers' && <Segmented label="Zahlenbereich" value={settings.range} disabled={status === 'loading'}
        options={pairsRanges.map(r => ({ value: r, label: r === 19 ? '1–19 Baumliste' : '1–100' }))}
        onChange={range => changeSettings({ range })} />}
      <Segmented label="Größe" value={settings.size} disabled={status === 'loading'}
        options={pairsSizes.map(s => ({ value: s, label: `${s} Paare` }))}
        onChange={size => changeSettings({ size })} />
      <Segmented label="Einprägezeit" value={memorizeSeconds(settings)} disabled={status === 'loading'}
        options={memorizeOptions.map(s => ({ value: s, label: `${s} s` }))}
        onChange={changeMemorize} />
      {settings.memorize === null && <p className="pairs-hint">Standard für {settings.size} Paare. Kürzere Zeit ist schwerer und hat eigene Bestwerte.</p>}
      {settings.memorize !== null && <p className="pairs-hint">Standard für {settings.size} Paare wäre {defaultMemorizeSeconds(settings.size)} s. Jede Zeit hat eigene Bestwerte.</p>}
      <button type="button" className="pairs-primary" disabled={status === 'loading'} onClick={() => start(settings)}>Spiel starten</button>
      <section className="pairs-best" aria-labelledby="pairs-best-title">
        <h2 id="pairs-best-title">Bestwerte · {modeLabels[settings.mode]}</h2>
        <dl>
          {pairsSizes.map(size => {
            const seconds = memorizeSeconds({ size, memorize: settings.memorize });
            const best = record.best[bestKey(settings.mode, size, seconds)];
            return <div key={size}><dt>{size} Paare · {seconds} s</dt><dd>{best ? scoreText(best) : 'noch keiner'}</dd></div>;
          })}
        </dl>
      </section>
    </section>}

    {screen === 'play' && finished && result && <section className="pairs-result" aria-labelledby="pairs-result-title">
      <h2 id="pairs-result-title" ref={resultRef} tabIndex={-1}>Alle Paare gefunden</h2>
      <p className="pairs-result-mode">{modeLabels[result.settings.mode]} · {result.settings.size} Paare</p>
      <dl className="pairs-result-stats">
        <div><dt>Fehler</dt><dd>{result.mistakes}</dd></div>
        <div><dt>Suchzeit</dt><dd>{formatDuration(result.timeMs)}</dd></div>
        <div><dt>Einprägen</dt><dd>{result.memorize} s</dd></div>
      </dl>
      <p className={result.newBest ? 'pairs-result-best pairs-result-best-new' : 'pairs-result-best'}>
        {result.newBest
          ? (result.previous ? <><Check size={16} aria-hidden /> Neuer Bestwert. Bisher: {scoreText(result.previous)}</> : <><Check size={16} aria-hidden /> Erster Bestwert.</>)
          : result.previous ? <>Bestwert: {scoreText(result.previous)}</> : null}
      </p>
      <div className="pairs-result-actions">
        <button type="button" className="pairs-primary" onClick={() => start(playing)}>Nochmal</button>
        <button type="button" className="pairs-secondary" onClick={openSettings}>Einstellungen</button>
      </div>
    </section>}

    {screen === 'play' && !finished && <section className="pairs-play" aria-label="Spielfeld">
      {memorizing ? <div className="pairs-stats pairs-memorize">
        <div className="pairs-timer">
          <span>Einprägen · noch <b>{Math.max(0, Math.ceil((memorizeUntil - now) / 1000))} s</b></span>
          <span className="pairs-timer-track" aria-hidden><span className="pairs-timer-bar" style={{ transform: `scaleX(${Math.min(1, Math.max(0, (memorizeUntil - now) / (memorizeSeconds(playing) * 1000)))})` }} /></span>
        </div>
        <button type="button" ref={readyRef} className="pairs-secondary pairs-ready" onClick={endMemorize}>Fertig eingeprägt</button>
      </div> : <div className="pairs-stats">
        <span>Fehler <b>{game.mistakes}</b></span>
        <span>Zeit <b>{formatDuration(elapsedMs(game, now))}</b></span>
        <span>Paare <b>{game.found.length / 2}/{game.cards.length / 2}</b></span>
      </div>}
      <div className="pairs-board" ref={boardRef} data-cards={game.cards.length}>
        {game.cards.map((card, index) => {
          const found = game.found.includes(card.id);
          const open = game.open.includes(card.id);
          const state = memorizing ? 'preview' : found ? 'found' : open ? (game.open.length === 2 ? 'wrong' : 'open') : 'hidden';
          const text = cardText(card.id);
          const label = state === 'hidden' ? `Karte ${index + 1}, verdeckt` : `Karte ${index + 1}: ${text}${found ? ', gefunden' : ''}`;
          const symbol = look.symbols[card.pair - 1];
          return <button type="button" key={card.id} className="pairs-card" data-state={state} aria-label={label}
            aria-disabled={memorizing || found || open || undefined}
            onClick={() => dispatch({ type: 'flip', id: card.id, now: Date.now() })}>
            <span className="pairs-card-inner">
              <span className="pairs-face pairs-back" />
              <span className="pairs-face pairs-front">
                {card.face === 'number'
                  ? <span className="pairs-number">{card.pair}</span>
                  : <><span className="pairs-symbol"><SymbolIcon name={symbol?.icon ?? 'Circle'} /></span><span className="pairs-name" style={{ '--pairs-name-len': longestWord(symbol?.name ?? '') } as CSSProperties}>{symbol?.name}</span></>}
                {found && <Check className="pairs-check" size={14} strokeWidth={2.5} aria-hidden />}
              </span>
            </span>
          </button>;
        })}
      </div>
    </section>}
  </main>;
}
