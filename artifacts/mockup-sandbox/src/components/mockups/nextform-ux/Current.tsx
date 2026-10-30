import type { ReactNode } from 'react';
import {
  Activity, AlertTriangle, Bot, BriefcaseBusiness, Code2, FileText, Files, FileUp,
  FlaskConical, FolderKanban, Inbox, LayoutDashboard, LogOut, Plug, Plus, Search,
  Settings, Share2, Target, Users, UserPlus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import './_group.css';

type WorkRecord = {
  id: string;
  kind: string;
  title: string;
  updatedAt?: string;
  dueDate?: string;
  status?: string;
  nextAction?: string;
  nextActionDate?: string;
  estimatedValue?: number;
  probability?: number;
};

type ActivityRecord = {
  id: string;
  title: string;
  status: string;
  dueDate: string;
  opportunityTitle?: string;
};

type Summary = {
  prompts: number;
  agents: number;
  opportunities: number;
  clients: number;
  projects: number;
  drafts: number;
  recent: WorkRecord[];
  deadlines: WorkRecord[];
};

// Isolated preview stubs: no authentication, API, routing, or business records.
function useInternalAuth() {
  return { user: undefined as { email?: string } | undefined, logout: async () => undefined };
}

function useI18n() {
  return { t: (it: string, _es: string) => it, locale: 'it-IT', lang: 'it' };
}

function useGetSummary() {
  return {
    data: { prompts: 0, agents: 0, opportunities: 0, clients: 0, projects: 0, drafts: 0, recent: [], deadlines: [] } as Summary,
    isError: false,
    isLoading: false,
    refetch: () => undefined,
    error: undefined,
  };
}

function useListActivities() {
  return { data: [] as ActivityRecord[], isError: false, isLoading: false, refetch: () => undefined };
}

function useListRecords() {
  return { data: [] as WorkRecord[], isError: false, isLoading: false, refetch: () => undefined };
}

function localDateText() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function Link({ href: _href, children, ...props }: {
  href: string;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
  'aria-current'?: 'page';
}) {
  return <a href="#" onClick={(event) => event.preventDefault()} {...props}>{children}</a>;
}

function Wordmark() {
  return <span className="font-extrabold tracking-[0.14em] text-lg">NEXTFORM <span className="text-primary">AI</span></span>;
}

function LangSwitch() {
  const { t } = useI18n();
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-border text-xs" role="group" aria-label={t('Lingua', 'Idioma')} data-testid="lang-switch">
      <button type="button" aria-pressed="true" data-testid="button-lang-it" className="bg-primary px-2.5 py-1 text-primary-foreground">Italiano</button>
      <button type="button" aria-pressed="false" data-testid="button-lang-es" className="px-2.5 py-1 text-muted-foreground">Español</button>
    </div>
  );
}

const navItems = [
  { href: '/dashboard', icon: LayoutDashboard, label: ['Panoramica', 'Resumen'], id: 'dashboard' },
  { href: '/prompts', icon: FlaskConical, label: ['Laboratorio prompt', 'Laboratorio de prompts'], id: 'prompts' },
  { href: '/agents', icon: Bot, label: ['Agenti', 'Agentes'], id: 'agents' },
  { href: '/opportunities', icon: Target, label: ['Opportunità', 'Oportunidades'], id: 'opportunities' },
  { href: '/lead-inbox', icon: Inbox, label: ['Inbox contatti', 'Bandeja de contactos'], id: 'lead-inbox' },
  { href: '/activities', icon: Activity, label: ['Attività', 'Actividades'], id: 'activities' },
  { href: '/clients', icon: Users, label: ['Clienti', 'Clientes'], id: 'clients' },
  { href: '/projects', icon: FolderKanban, label: ['Progetti', 'Proyectos'], id: 'projects' },
  { href: '/documents', icon: Files, label: ['Documenti', 'Documentos'], id: 'documents' },
  { href: '/drafts', icon: FileText, label: ['Bozze', 'Borradores'], id: 'drafts' },
  { href: '/social', icon: Share2, label: ['Social', 'Social'], id: 'social' },
  { href: '/connections', icon: Plug, label: ['Connessioni', 'Conexiones'], id: 'connections' },
  { href: '/api-webhooks', icon: Code2, label: ['API e webhook', 'API y webhooks'], id: 'api-webhooks' },
  { href: '/settings', icon: Settings, label: ['Impostazioni', 'Ajustes'], id: 'settings' },
];

function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { user } = useInternalAuth();
  const email = user?.email ?? '';
  const signOut = () => undefined;
  return (
    <div className="min-h-[100dvh] md:grid md:grid-cols-[248px_1fr]">
      <aside className="border-b border-sidebar-border bg-sidebar/90 md:sticky md:top-0 md:h-[100dvh] md:border-b-0 md:border-r">
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between px-5 py-4 md:block md:py-6">
            <Link href="/dashboard" data-testid="link-brand"><Wordmark /></Link>
            <div className="kicker mt-1 hidden !text-muted-foreground md:block">{t('Workspace privato', 'Espacio privado')}</div>
            <div className="md:hidden"><LangSwitch /></div>
          </div>
          <nav className="hidden gap-1 overflow-x-auto px-3 pb-3 md:flex md:flex-1 md:flex-col md:overflow-visible md:pb-0">
            {navItems.map((item) => {
              const active = item.href === '/dashboard';
              return (
                <Link key={item.id} href={item.href} data-testid={'link-nav-' + item.id}
                  className={'flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md border-l-2 px-3 py-2 text-sm transition-colors ' + (active ? 'border-primary bg-sidebar-accent text-sidebar-accent-foreground' : 'border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60')}>
                  <item.icon className="h-4 w-4" />{t(item.label[0], item.label[1])}
                </Link>
              );
            })}
          </nav>
          <div className="hidden space-y-3 border-t border-sidebar-border p-4 md:block">
            <LangSwitch />
            <div className="truncate font-mono text-xs text-muted-foreground" data-testid="text-user-email">{email}</div>
            <button type="button" onClick={signOut} data-testid="button-signout" className="flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-primary">
              <LogOut className="h-3.5 w-3.5" />{t('Esci', 'Salir')}
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto mb-5 flex max-w-6xl items-center justify-between gap-3">
          <button type="button" onClick={() => undefined} className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-card/70 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 sm:max-w-sm" data-testid="button-shell-search">
            <Search className="h-3.5 w-3.5" /><span className="flex-1 truncate">{t('Cerca nel workspace', 'Buscar en el espacio')}</span><kbd className="hidden rounded border border-border px-1.5 py-0.5 font-mono text-[10px] sm:inline">⌘ K</kbd>
          </button>
          <button type="button" onClick={() => undefined} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90" data-testid="button-shell-quick-create"><Plus className="h-4 w-4" /><span className="hidden sm:inline">{t('Nuovo', 'Nuevo')}</span><kbd className="hidden rounded border border-primary-foreground/30 px-1 font-mono text-[10px] sm:inline">⌘ J</kbd></button>
        </div>
        <div className="mx-auto max-w-6xl">{children}</div>
        <div className="mt-8 md:hidden">
          <button type="button" onClick={signOut} className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="button-signout-mobile">
            <LogOut className="h-3.5 w-3.5" />{t('Esci', 'Salir')}
          </button>
        </div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex gap-1 overflow-x-auto border-t border-sidebar-border bg-sidebar/95 px-2 py-2 backdrop-blur md:hidden" aria-label={t('Navigazione principale', 'Navegación principal')} data-testid="mobile-navigation">
        {navItems.map((item) => {
          const active = item.href === '/dashboard';
          return <Link key={item.id} href={item.href} data-testid={'mobile-link-nav-' + item.id} aria-current={active ? 'page' : undefined}
            className={'flex min-w-[64px] shrink-0 flex-col items-center gap-1 rounded px-2 py-1 text-[9px] ' + (active ? 'text-primary' : 'text-sidebar-foreground')}>
            <item.icon className="h-4 w-4" /><span className="max-w-[68px] truncate">{t(item.label[0], item.label[1])}</span>
          </Link>;
        })}
      </nav>
      <div className="md:hidden"><div className="h-14" /></div>
    </div>
  );
}

const kindRoute: Record<string, string> = {
  prompt: '/prompts', agent: '/agents', opportunity: '/opportunities',
  client: '/clients', project: '/projects', draft: '/drafts',
};
const kindLabel: Record<string, [string, string]> = {
  prompt: ['Prompt', 'Prompt'], agent: ['Agente', 'Agente'],
  opportunity: ['Opportunità', 'Oportunidad'], client: ['Cliente', 'Cliente'],
  project: ['Progetto', 'Proyecto'], draft: ['Bozza', 'Borrador'],
};

function PageHeader({ kicker, title, desc }: { kicker: string; title: string; desc?: string }) {
  return (
    <header className="rise mb-6 flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        <div className="kicker mb-2">{kicker}</div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{title}</h1>
        {desc && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{desc}</p>}
      </div>
    </header>
  );
}

function LoadingRows({ n = 4 }: { n?: number }) {
  return <div className="space-y-2" data-testid="state-loading">{Array.from({ length: n }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>;
}

function ErrorBlock({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  const { t } = useI18n();
  return (
    <div className="panel flex flex-col items-start gap-3 p-5" data-testid="state-error" role="alert">
      <div className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-4 w-4" /><span className="font-medium">{t('Caricamento non riuscito', 'Error de carga')}</span></div>
      {message && <p className="font-mono text-xs text-muted-foreground">{message}</p>}
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry} data-testid="button-retry">{t('Riprova', 'Reintentar')}</Button>}
    </div>
  );
}

function EmptyBlock({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="panel flex flex-col items-center gap-3 border-dashed px-6 py-12 text-center" data-testid="state-empty">
      <Inbox className="h-6 w-6 text-primary" />
      <div className="font-semibold">{title}</div>
      {desc && <p className="max-w-md text-sm text-muted-foreground">{desc}</p>}
    </div>
  );
}

function money(value: number, locale: string) {
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value);
}

function Dashboard() {
  const { t, locale } = useI18n();
  const q = useGetSummary();
  const activities = useListActivities();
  const opportunities = useListRecords();
  const d = q.data;
  const today = localDateText();
  const opportunityRows = opportunities.data.filter((record) => record.kind === 'opportunity' && record.status !== 'won' && record.status !== 'lost');
  const overdue = activities.data.filter((activity) => activity.status === 'open' && activity.dueDate.slice(0, 10) < today);
  const dueToday = activities.data.filter((activity) => activity.status === 'open' && activity.dueDate.slice(0, 10) === today);
  const missingAction = opportunityRows.filter((record) => !record.nextAction?.trim() || !record.nextActionDate);
  const weightedValue = opportunities.data.filter((record) => record.kind === 'opportunity')
    .reduce((total, record) => total + (record.estimatedValue ?? 0) * ((record.probability ?? 0) / 100), 0);
  const totals: { k: string; n?: number; href: string; label: string }[] = [
    { k: 'prompts', n: d.prompts, href: '/prompts', label: t('Prompt', 'Prompts') },
    { k: 'agents', n: d.agents, href: '/agents', label: t('Agenti', 'Agentes') },
    { k: 'opportunities', n: d.opportunities, href: '/opportunities', label: t('Opportunità', 'Oportunidades') },
    { k: 'clients', n: d.clients, href: '/clients', label: t('Clienti', 'Clientes') },
    { k: 'projects', n: d.projects, href: '/projects', label: t('Progetti', 'Proyectos') },
    { k: 'drafts', n: d.drafts, href: '/drafts', label: t('Bozze', 'Borradores') },
  ];
  const row = (record: WorkRecord, dateField: 'updatedAt' | 'dueDate') => {
    const label = kindLabel[record.kind];
    const raw = record[dateField];
    return (
      <li key={record.id}>
        <Link href={kindRoute[record.kind] ?? '/dashboard'} data-testid={'link-record-' + record.id} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40">
          <span className="kicker w-24 shrink-0 !text-muted-foreground">{label ? t(label[0], label[1]) : record.kind}</span>
          <span className="min-w-0 flex-1 truncate text-sm">{record.title}</span>
          <span className="font-mono text-xs text-muted-foreground">{raw ? new Date(raw).toLocaleDateString(locale) : ''}</span>
        </Link>
      </li>
    );
  };
  return (
    <div>
      <PageHeader kicker={t('Centro operativo · oggi', 'Centro operativo · hoy')} title={t('La tua giornata, in chiaro', 'Tu jornada, clara')} desc={t('Il punto di partenza per i prossimi passi del tuo workspace privato.', 'El punto de partida para los siguientes pasos de tu espacio privado.')} />
      <section className="panel mb-6 overflow-hidden border-primary/20 bg-gradient-to-br from-primary/[.09] via-card/90 to-card p-4 sm:p-5" data-testid="dashboard-daily-center">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div><p className="kicker">{t('Centro quotidiano', 'Centro diario')}</p><h2 className="mt-1 text-lg font-semibold">{t('Fai il prossimo passo', 'Da el siguiente paso')}</h2></div>
          <span className="font-mono text-xs text-muted-foreground">{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {[
            { id: 'lead', icon: UserPlus, label: t('Crea lead', 'Crear lead') },
            { id: 'opportunity', icon: BriefcaseBusiness, label: t('Crea opportunità', 'Crear oportunidad') },
            { id: 'activity', icon: Activity, label: t('Crea attività', 'Crear actividad') },
            { id: 'document', icon: FileUp, label: t('Carica documento', 'Subir documento') },
            { id: 'agent', icon: Bot, label: t('Apri agente', 'Abrir agente') },
          ].map(({ id, icon: Icon, label }) => <Button key={id} variant="outline" className="h-auto justify-start gap-2 border-border/90 bg-background/50 px-3 py-3 text-left text-xs" onClick={() => undefined} data-testid={`dashboard-action-${id}`}><Icon className="h-4 w-4 shrink-0 text-primary" />{label}</Button>)}
        </div>
      </section>
      {q.isError ? <ErrorBlock onRetry={q.refetch} message="Operazione non riuscita. Riprova." /> : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 xl:grid-cols-6">
            {totals.map((item) => (
              <Link key={item.k} href={item.href} data-testid={'link-total-' + item.k} className="rise bg-card p-4 transition-colors hover:bg-accent/50">
                <div className="kicker !text-muted-foreground">{item.label}</div>
                {q.isLoading ? <Skeleton className="mt-2 h-8 w-12" /> : <div className="mt-1 font-mono text-3xl font-medium text-primary" data-testid={'text-total-' + item.k}>{item.n ?? 0}</div>}
              </Link>
            ))}
          </div>
          <section className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-crm-automation">
            <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-weighted-value"><div className="kicker text-muted-foreground">{t('Valore ponderato', 'Valor ponderado')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : money(weightedValue, locale)}</div></Link>
            <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-overdue-count"><div className="kicker text-muted-foreground">{t('Attività scadute', 'Actividades vencidas')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{activities.isLoading ? '…' : overdue.length}</div></Link>
            <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-today-count"><div className="kicker text-muted-foreground">{t('Attività di oggi', 'Actividades de hoy')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{activities.isLoading ? '…' : dueToday.length}</div></Link>
            <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-missing-action-count"><div className="kicker text-muted-foreground">{t('Opportunità senza prossima azione', 'Oportunidades sin próxima acción')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : missingAction.length}</div></Link>
          </section>
          <div className="grid gap-5 lg:grid-cols-2">
            <section>
              <h2 className="kicker mb-2">{t('Record recenti', 'Registros recientes')}</h2>
              {q.isLoading ? <LoadingRows n={3} /> : !d.recent.length ? <EmptyBlock title={t('Nessun record', 'Sin registros')} desc={t('L\'archivio è vuoto, per scelta: nessun dato di esempio.', 'El archivo está vacío a propósito: sin datos de ejemplo.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-recent">{d.recent.map((record) => row(record, 'updatedAt'))}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Scadenze', 'Vencimientos')}</h2>
              {q.isLoading ? <LoadingRows n={3} /> : !d.deadlines.length ? <EmptyBlock title={t('Nessuna scadenza', 'Sin vencimientos')} desc={t('Le scadenze dei progetti compariranno qui.', 'Los vencimientos de los proyectos aparecerán aquí.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-deadlines">{d.deadlines.map((record) => row(record, 'dueDate'))}</ul>}
            </section>
          </div>
          <div className="mt-6 grid gap-5 lg:grid-cols-3">
            <section>
              <h2 className="kicker mb-2">{t('Attività scadute', 'Actividades vencidas')}</h2>
              {activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={activities.refetch} /> : activities.isLoading ? <LoadingRows n={2} /> : !overdue.length ? <EmptyBlock title={t('Nessuna attività scaduta', 'No hay actividades vencidas')} desc={t('Le attività aperte oltre la scadenza appariranno qui.', 'Las actividades abiertas que hayan vencido aparecerán aquí.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-overdue-activities">{overdue.slice(0, 5).map((activity) => <li key={activity.id}><Link href="/activities" className="block px-4 py-3 hover:bg-accent/40"><p className="truncate text-sm font-medium">{activity.title}</p><p className="mt-1 text-xs text-muted-foreground">{activity.opportunityTitle} · {new Date(`${activity.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)}</p></Link></li>)}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Attività di oggi', 'Actividades de hoy')}</h2>
              {activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={activities.refetch} /> : activities.isLoading ? <LoadingRows n={2} /> : !dueToday.length ? <EmptyBlock title={t('Nessuna attività prevista oggi', 'No hay actividades previstas hoy')} desc={t('Le prossime attività aperte con scadenza odierna appariranno qui.', 'Las próximas actividades abiertas con vencimiento hoy aparecerán aquí.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-today-activities">{dueToday.slice(0, 5).map((activity) => <li key={activity.id}><Link href="/activities" className="block px-4 py-3 hover:bg-accent/40"><p className="truncate text-sm font-medium">{activity.title}</p><p className="mt-1 text-xs text-muted-foreground">{activity.opportunityTitle}</p></Link></li>)}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Opportunità senza prossima azione', 'Oportunidades sin próxima acción')}</h2>
              {opportunities.isError ? <ErrorBlock message={t('Impossibile caricare le opportunità.', 'No se pudieron cargar las oportunidades.')} onRetry={opportunities.refetch} /> : opportunities.isLoading ? <LoadingRows n={2} /> : !missingAction.length ? <EmptyBlock title={t('Tutte le opportunità hanno un prossimo passo', 'Todas las oportunidades tienen un siguiente paso')} desc={t('Le fasi attive senza azione o data appariranno qui.', 'Las fases activas sin acción o fecha aparecerán aquí.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-opportunities-without-action">{missingAction.slice(0, 5).map((record) => <li key={record.id}><Link href="/opportunities" className="block px-4 py-3 hover:bg-accent/40"><p className="truncate text-sm font-medium">{record.title}</p><p className="mt-1 text-xs text-muted-foreground">{!record.nextAction?.trim() ? t('Azione mancante', 'Falta la acción') : t('Data mancante', 'Falta la fecha')}</p></Link></li>)}</ul>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export function Current() {
  return <div className="nextform-ux dark"><Shell><Dashboard /></Shell></div>;
}
