import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { OfflineStatus } from '@/components/offline-status';

// Shared header for the training modules: back to the overview, title, offline state.
export function TrainerHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return <header className="trainer-header">
    <div className="trainer-title">
      <a href="#start" className="hub-back" aria-label="Zur Übersicht"><ChevronLeft size={24} /></a>
      <div><h1>{title}</h1><OfflineStatus /></div>
    </div>
    {actions && <div className="trainer-actions">{actions}</div>}
  </header>;
}
