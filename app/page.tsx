import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Brain, ChevronRight, Grid2x2, Hash, Sigma, TreePine } from 'lucide-react';
import { OfflineStatus } from '@/components/offline-status';
import './hub.css';

const BaumApp = lazy(() => import('@/components/baum/baum-app'));
const MathTrainer = lazy(() => import('@/components/math-trainer/math-trainer'));
const PairsGame = lazy(() => import('@/components/pairs-game/pairs-game'));
const NumberRecall = lazy(() => import('@/components/number-recall/number-recall'));

type Screen = 'start' | 'baum' | 'mathe' | 'paare' | 'merken';
// The Baumgedächtnis keeps its existing addresses so saved links and habits still work.
const baumHashes = ['#zahlen', '#sammlung', '#ueben', '#listen'];
function screenFromHash(hash: string): Screen {
  if (baumHashes.includes(hash)) return 'baum';
  if (hash === '#mathe') return 'mathe';
  if (hash === '#paare') return 'paare';
  if (hash === '#merken') return 'merken';
  return 'start';
}

const modules = [
  { href: '#zahlen', icon: TreePine, title: 'Baumgedächtnis', text: 'Zahlen als Merkbilder speichern und lernen' },
  { href: '#mathe', icon: Sigma, title: 'Kopfrechnen', text: 'Rechenaufgaben gegen die Zeit' },
  { href: '#paare', icon: Grid2x2, title: 'Paare finden', text: 'Karten einprägen und Paare wiederfinden' },
  { href: '#merken', icon: Hash, title: 'Zahl merken', text: 'Eine Zahl kurz sehen und wiedergeben' },
];

// After an update, an old window may ask for module files the new offline cache no
// longer holds. Instead of a blank page, offer to reload the current version.
class ModuleBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="trainer">
      <div className="trainer-error" role="alert">
        <p>Dieser Bereich konnte nicht geladen werden. Wahrscheinlich gibt es eine neue Version der App.</p>
        <button type="button" className="trainer-button" onClick={() => window.location.reload()}>Neu laden</button>
        <a href="#start" className="trainer-link">Zur Übersicht</a>
      </div>
    </main>;
  }
}

export default function App() {
  const [screen, setScreen] = useState<Screen>(() => screenFromHash(window.location.hash));
  useEffect(() => {
    const sync = () => setScreen(screenFromHash(window.location.hash));
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, []);
  useEffect(() => { if (screen === 'start') window.scrollTo(0, 0); }, [screen]);

  const loading = <p role="status" className="trainer-loading">Wird geladen …</p>;
  const module = screen === 'baum' ? <BaumApp /> : screen === 'mathe' ? <MathTrainer /> : screen === 'paare' ? <PairsGame /> : screen === 'merken' ? <NumberRecall /> : null;
  if (module) return <ModuleBoundary key={screen}><Suspense fallback={loading}>{module}</Suspense></ModuleBoundary>;
  return <main className="trainer hub">
    <header className="trainer-header">
      <div className="trainer-title"><Brain size={22} aria-hidden /><div><h1>Training</h1><OfflineStatus /></div></div>
    </header>
    <nav aria-label="Bereiche" className="hub-list">
      {modules.map(({ href, icon: Icon, title, text }) => <a key={href} href={href} className="hub-row">
        <span className="hub-icon"><Icon size={22} aria-hidden /></span>
        <span className="hub-copy"><b>{title}</b><small>{text}</small></span>
        <ChevronRight size={18} aria-hidden className="hub-chevron" />
      </a>)}
    </nav>
  </main>;
}
