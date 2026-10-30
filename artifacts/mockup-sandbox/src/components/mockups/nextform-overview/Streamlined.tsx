import { useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  FilePlus2,
  FileText,
  FolderUp,
  Inbox,
  LayoutDashboard,
  Plus,
  Search,
  Settings2,
  Sparkles,
  UserRoundPlus,
  UsersRound,
  X,
} from 'lucide-react';
import './_group.css';
import './_streamlined.css';

type ActionKind = 'lead' | 'opportunity' | 'activity' | 'agent';

const labels = {
  dashboard: 'Panoramica',
  leads: 'Lead',
  opportunities: 'Opportunità',
  activities: 'Attività',
  documents: 'Documenti',
  agents: 'Agenti',
};

function ActionModal({ kind, onClose }: { kind: ActionKind; onClose: () => void }) {
  const [submitted, setSubmitted] = useState(false);
  const title = {
    lead: 'Nuovo lead',
    opportunity: 'Nuova opportunità',
    activity: 'Nuova attività',
    agent: 'Apri area agenti',
  }[kind];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
  }

  return (
    <div className="sf-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="sf-modal" role="dialog" aria-modal="true" aria-labelledby="sf-modal-title">
        <div className="sf-modal-head">
          <div>
            <div className="sf-eyebrow">Workspace privato · Anteprima</div>
            <h2 id="sf-modal-title">{title}</h2>
          </div>
          <button className="sf-icon-button" type="button" aria-label="Chiudi" onClick={onClose}><X size={18} /></button>
        </div>
        {kind === 'agent' ? (
          <div className="sf-modal-content">
            <div className="sf-agent-note"><Bot size={19} /><div><strong>Area agenti</strong><p>Gli strumenti disponibili appariranno qui. Nessun agente è collegato in questa anteprima.</p></div></div>
            <button className="sf-button sf-button-primary sf-full" type="button" onClick={() => setSubmitted(true)}>
              <Sparkles size={16} /> {submitted ? 'Area pronta per la configurazione' : 'Prepara area agenti'}
            </button>
          </div>
        ) : submitted ? (
          <div className="sf-success-state">
            <span className="sf-success-mark"><Check size={18} /></span>
            <strong>Bozza locale pronta</strong>
            <p>Anteprima dimostrativa: nessun dato è stato salvato o inviato.</p>
            <button className="sf-button sf-button-primary" type="button" onClick={onClose}>Fatto</button>
          </div>
        ) : (
          <form className="sf-form" onSubmit={submit}>
            <label>
              {kind === 'lead' ? 'Nome o organizzazione' : kind === 'opportunity' ? 'Nome opportunità' : 'Titolo attività'}
              <input required placeholder={kind === 'activity' ? 'Es. Preparare il prossimo passo' : 'Inserisci un nome'} autoFocus />
            </label>
            {kind !== 'lead' && <label>{kind === 'activity' ? 'Data' : 'Valore stimato'}<input type={kind === 'activity' ? 'date' : 'text'} placeholder={kind === 'opportunity' ? 'EUR' : undefined} /></label>}
            <label>Nota <textarea placeholder="Aggiungi un contesto, se utile" rows={3} /></label>
            <div className="sf-form-foot"><span>Solo anteprima · Nessuna scrittura API</span><button className="sf-button sf-button-primary" type="submit"><Plus size={15} /> Crea bozza</button></div>
          </form>
        )}
      </section>
    </div>
  );
}

function EmptyPriority() {
  return (
    <div className="sf-empty-priority">
      <span className="sf-empty-icon"><Check size={17} /></span>
      <div><strong>Nessun follow-up in coda</strong><p>Le prossime azioni e le scadenze compariranno qui.</p></div>
    </div>
  );
}

export function Streamlined() {
  const [modal, setModal] = useState<ActionKind | null>(null);
  const [notice, setNotice] = useState('');
  const [fileName, setFileName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  function pickFile(file?: File) {
    if (!file) return;
    setFileName(file.name);
    setNotice(`File selezionato: ${file.name}. Non è stato caricato.`);
  }

  const quickActions: { title: string; subtitle: string; icon: typeof UserRoundPlus; kind: ActionKind; accent: string }[] = [
    { title: 'Nuovo lead', subtitle: 'Aggiungi un contatto', icon: UserRoundPlus, kind: 'lead', accent: 'cyan' },
    { title: 'Opportunità', subtitle: 'Apri una trattativa', icon: BriefcaseBusiness, kind: 'opportunity', accent: 'blue' },
    { title: 'Attività', subtitle: 'Pianifica un follow-up', icon: CalendarClock, kind: 'activity', accent: 'mint' },
    { title: 'Agenti AI', subtitle: 'Apri strumenti interni', icon: Bot, kind: 'agent', accent: 'lilac' },
  ];

  return (
    <div className="nextform-overview streamlined">
      <div className="sf-shell">
        <aside className="sf-sidebar">
          <div className="sf-brand"><span className="sf-brand-mark">N</span><span>NEXTFORM <i>AI</i></span></div>
          <div className="sf-space-label">CONSOLE OPERATIVA</div>
          <nav className="sf-nav" aria-label="Navigazione principale">
            <button className="sf-nav-item active" type="button"><LayoutDashboard size={17} /><span>{labels.dashboard}</span><span className="sf-nav-current" /></button>
            <button className="sf-nav-item" type="button" onClick={() => setModal('lead')}><UsersRound size={17} /><span>{labels.leads}</span><span className="sf-nav-count">0</span></button>
            <button className="sf-nav-item" type="button" onClick={() => setModal('opportunity')}><BriefcaseBusiness size={17} /><span>{labels.opportunities}</span><span className="sf-nav-count">0</span></button>
            <button className="sf-nav-item" type="button" onClick={() => setModal('activity')}><Activity size={17} /><span>{labels.activities}</span><span className="sf-nav-count">0</span></button>
            <button className="sf-nav-item" type="button" onClick={() => fileRef.current?.click()}><FileText size={17} /><span>{labels.documents}</span></button>
            <button className="sf-nav-item" type="button" onClick={() => setModal('agent')}><Bot size={17} /><span>{labels.agents}</span></button>
          </nav>
          <div className="sf-sidebar-bottom">
            <div className="sf-private-label"><span className="sf-live-dot" /> Ambiente privato</div>
            <button className="sf-profile" type="button" onClick={() => setNotice('Impostazioni workspace non disponibili in questa anteprima.')}><span className="sf-profile-avatar">NF</span><span><strong>Workspace</strong><small>Console interna</small></span><Settings2 size={16} /></button>
          </div>
        </aside>

        <main className="sf-main">
          <header className="sf-topbar">
            <div className="sf-breadcrumb">Workspace <span>/</span> <strong>Panoramica</strong></div>
            <div className="sf-top-actions">
              <div className="sf-search"><Search size={15} /><span>Cerca nel workspace</span><kbd>⌘ K</kbd></div>
              <button className="sf-icon-button sf-bell" type="button" aria-label="Notifiche" onClick={() => setNotice('Nessuna nuova notifica.')}><Bell size={17} /><span /></button>
              <button className="sf-locale" type="button" onClick={() => setNotice('Lingua anteprima: Italiano · Español')} aria-label="Lingua italiano, español">IT <ChevronDown size={13} /></button>
            </div>
          </header>

          <div className="sf-content">
            <section className="sf-welcome">
              <div>
                <div className="sf-eyebrow"><span className="sf-live-dot" /> MARTEDÌ · PANORAMICA OPERATIVA</div>
                <h1>Buongiorno<span className="sf-cyan">.</span></h1>
                <p>Il tuo spazio di lavoro, senza rumore.</p>
              </div>
              <button className="sf-button sf-button-primary sf-new-btn" type="button" onClick={() => setModal('lead')}><Plus size={17} /> Nuovo record</button>
            </section>

            <section className="sf-metrics" aria-label="Riepilogo workspace">
              <div className="sf-metric"><div className="sf-metric-top"><span>Lead attivi</span><UsersRound size={16} /></div><div className="sf-metric-value">0</div><div className="sf-metric-foot"><span className="sf-neutral-chip">Nessun dato</span><span>nel workspace</span></div></div>
              <div className="sf-metric"><div className="sf-metric-top"><span>Opportunità</span><BriefcaseBusiness size={16} /></div><div className="sf-metric-value">0</div><div className="sf-metric-foot"><span className="sf-neutral-chip">Nessun dato</span><span>pipeline attiva</span></div></div>
              <div className="sf-metric"><div className="sf-metric-top"><span>Attività aperte</span><Activity size={16} /></div><div className="sf-metric-value">0</div><div className="sf-metric-foot"><span className="sf-good-chip"><Check size={11} /> In ordine</span><span>nessuna scadenza</span></div></div>
              <div className="sf-metric sf-metric-highlight"><div className="sf-metric-top"><span>Prossimi passi</span><ArrowUpRight size={16} /></div><div className="sf-metric-value">0</div><div className="sf-metric-foot"><span className="sf-good-chip"><Check size={11} /> Libero</span><span>nessuna priorità</span></div></div>
            </section>

            <div className="sf-section-heading"><div><span className="sf-eyebrow">PARTI DA QUI</span><h2>Accesso rapido</h2></div><span className="sf-section-meta">AZIONI WORKSPACE <ArrowDownRight size={13} /></span></div>
            <section className="sf-quick-actions">
              {quickActions.map(({ title, subtitle, icon: Icon, kind, accent }) => (
                <button key={kind} className="sf-action-tile" type="button" onClick={() => setModal(kind)}>
                  <span className={`sf-action-icon ${accent}`}><Icon size={18} /></span>
                  <span className="sf-action-copy"><strong>{title}</strong><small>{subtitle}</small></span>
                  <ArrowRight className="sf-action-arrow" size={16} />
                </button>
              ))}
            </section>

            <div className="sf-main-grid">
              <section className="sf-panel sf-priorities">
                <div className="sf-panel-head">
                  <div><div className="sf-eyebrow">DA TENERE D’OCCHIO</div><h2>Prossimi passi</h2></div>
                  <span className="sf-count-pill">0 priorità</span>
                </div>
                <div className="sf-priority-tabs"><span className="selected">Tutto <b>0</b></span><span>Scaduti <b>0</b></span><span>Oggi <b>0</b></span></div>
                <EmptyPriority />
                <button className="sf-panel-link" type="button" onClick={() => setModal('activity')}>Vai alle attività <ArrowRight size={14} /></button>
              </section>

              <section className="sf-panel sf-documents">
                <div className="sf-panel-head">
                  <div><div className="sf-eyebrow">ARCHIVIO DI LAVORO</div><h2>Documenti</h2></div>
                  <span className="sf-doc-total">0 file</span>
                </div>
                <button className="sf-dropzone" type="button" onClick={() => fileRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); pickFile(event.dataTransfer.files[0]); }}>
                  <span className="sf-upload-icon"><FolderUp size={19} /></span>
                  <strong>{fileName || 'Carica un documento'}</strong>
                  <span>{fileName ? 'Selezionato localmente · non caricato' : 'Trascina qui o sfoglia i file'}</span>
                  <span className="sf-upload-cta"><FilePlus2 size={13} /> Seleziona file</span>
                </button>
                <div className="sf-doc-foot"><span><Inbox size={14} /> Nessun documento archiviato</span><button type="button" onClick={() => fileRef.current?.click()}>Sfoglia <ArrowRight size={13} /></button></div>
                <input ref={fileRef} className="sf-visually-hidden" type="file" onChange={(event) => pickFile(event.target.files?.[0])} aria-label="Seleziona documento da caricare" />
              </section>
            </div>

            <section className="sf-bottom-strip">
              <div className="sf-bottom-icon"><Clock3 size={17} /></div>
              <div><strong>Tutto aggiornato</strong><span>Le attività e i follow-up appariranno qui quando saranno presenti.</span></div>
              <span className="sf-bottom-status"><span className="sf-live-dot" /> In attesa di attività</span>
              <button type="button" onClick={() => setNotice('Nessuna attività recente nel workspace.')}>Attività recenti <ArrowRight size={14} /></button>
            </section>
            <footer className="sf-footer"><span>NEXTFORM AI <i>·</i> CONSOLE PRIVATA</span><span><CircleHelp size={13} /> Nessun provider esterno collegato</span></footer>
          </div>
        </main>
      </div>
      {notice && <div className="sf-toast" role="status">{notice}<button type="button" aria-label="Chiudi avviso" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {modal && <ActionModal kind={modal} onClose={() => setModal(null)} />}
    </div>
  );
}
