import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetSummaryQueryKey, getListActivitiesQueryKey, getListRecordsQueryKey,
  getListLeadInboxQueryKey, useGetSummary, useListActivities, useListRecords, useListLeadInbox,
  useUpdateActivity, type ActivityListItem, type WorkRecord,
} from '@workspace/api-client-react';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/lib/i18n';
import { errMsg, kindLabel, kindRoute } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';
import { localDateText } from '@/lib/opportunity-automation';
import { openQuickAction } from '@/components/quick-action-center';
import { Button } from '@/components/ui/button';
import { Activity, BriefcaseBusiness, Check, FileUp, UserPlus, ArrowRight, Wand2, Compass, Radar } from 'lucide-react';
import { toast } from '@/hooks/use-toast';

function money(value: number, locale: string) {
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'it-IT', {
    style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
  }).format(value);
}

export default function Dashboard() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const updateActivity = useUpdateActivity();
  const q = useGetSummary({ query: { enabled: signedIn, queryKey: getGetSummaryQueryKey() } });
  const activities = useListActivities({}, { query: { enabled: signedIn, queryKey: getListActivitiesQueryKey(), refetchOnMount: 'always' } });
  const opportunityParams = { kind: 'opportunity' as const };
  const opportunities = useListRecords(opportunityParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(opportunityParams), refetchOnMount: 'always' },
  });
  const inbox = useListLeadInbox({}, { query: { enabled: signedIn, queryKey: getListLeadInboxQueryKey() } });
  const d = q.data;
  const today = localDateText();
  const opportunityRows = (opportunities.data ?? []).filter((record) =>
    record.kind === 'opportunity' && record.status !== 'won' && record.status !== 'lost',
  );
  const overdue = (activities.data ?? []).filter((activity) =>
    activity.status === 'open' && activity.dueDate.slice(0, 10) < today,
  );
  const dueToday = (activities.data ?? []).filter((activity) =>
    activity.status === 'open' && activity.dueDate.slice(0, 10) === today,
  );
  const missingAction = opportunityRows.filter((record) =>
    !record.nextAction?.trim() || !record.nextActionDate,
  );
  const urgentOpportunities = opportunityRows.filter((record) =>
    !record.nextAction?.trim() || !record.nextActionDate || record.nextActionDate.slice(0, 10) <= today,
  );
  const newLeads = (inbox.data ?? []).filter((lead) => lead.status === 'new' || lead.status === 'to_verify');
  const completeActivity = (item: ActivityListItem) => updateActivity.mutate({
    activityId: item.id,
    data: { type: item.type, title: item.title, description: item.description, dueDate: item.dueDate.slice(0, 10), status: 'completed', priority: item.priority },
  }, {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey({}) });
      void queryClient.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
      toast({ title: t('Attività completata', 'Actividad completada') });
    },
    onError: () => toast({ title: t('Aggiornamento non riuscito', 'No se pudo actualizar'), variant: 'destructive' }),
  });
  const weightedValue = (opportunities.data ?? []).filter((record) => record.kind === 'opportunity')
    .reduce((total, record) => total + (record.estimatedValue ?? 0) * ((record.probability ?? 0) / 100), 0);
  const totals: { k: string; n?: number; href: string; label: string }[] = [
    { k: 'prompts', n: d?.prompts, href: '/prompts', label: t('Prompt', 'Prompts') },
    { k: 'agents', n: d?.agents, href: '/agents', label: t('Agenti', 'Agentes') },
    { k: 'opportunities', n: d?.opportunities, href: '/opportunities', label: t('Opportunità', 'Oportunidades') },
    { k: 'clients', n: d?.clients, href: '/clients', label: t('Clienti', 'Clientes') },
    { k: 'projects', n: d?.projects, href: '/projects', label: t('Progetti', 'Proyectos') },
    { k: 'drafts', n: d?.drafts, href: '/drafts', label: t('Bozze', 'Borradores') },
  ];
  const row = (r: WorkRecord, dateField: 'updatedAt' | 'dueDate') => {
    const label = kindLabel[r.kind];
    const raw = r[dateField];
    return (
      <li key={r.id}>
        <Link href={kindRoute[r.kind] ?? '/dashboard'} data-testid={'link-record-' + r.id} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40">
          <span className="kicker w-24 shrink-0 !text-muted-foreground">{label ? t(label[0], label[1]) : r.kind}</span>
          <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
          <span className="font-mono text-xs text-muted-foreground">{raw ? new Date(raw).toLocaleDateString(locale) : ''}</span>
        </Link>
      </li>
    );
  };
  return (
    <div>
      <PageHeader kicker={t('Oggi', 'Hoy')} title={t('Lavoro rapido', 'Trabajo rápido')} desc={t('Il prossimo passo, senza rumore.', 'El siguiente paso, sin ruido.')} />
      <section className="panel mb-5 overflow-hidden border-primary/20 bg-gradient-to-br from-primary/[.09] via-card/90 to-card p-4 sm:p-5" data-testid="dashboard-daily-center">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div><p className="kicker">{t('Azioni rapide', 'Acciones rápidas')}</p><h2 className="mt-1 text-lg font-semibold">{t('Crea rapidamente', 'Crear rápidamente')}</h2></div>
          <span className="font-mono text-xs text-muted-foreground">{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
        </div>
        <div className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {[
            { id: 'lead' as const, icon: UserPlus, label: t('Nuovo lead', 'Nuevo lead') },
            { id: 'opportunity' as const, icon: BriefcaseBusiness, label: t('Nuova opportunità', 'Nueva oportunidad') },
            { id: 'activity' as const, icon: Activity, label: t('Nuova attività', 'Nueva actividad') },
            { id: 'document' as const, icon: FileUp, label: t('Carica documento', 'Subir documento') },
            { id: 'prompt' as const, icon: Wand2, label: t('Nuovo prompt', 'Nuevo prompt') },
          ].map(({ id, icon: Icon, label }) => <Button key={id} variant="outline" title={label} aria-label={label} className="h-auto justify-start gap-2 border-border/90 bg-background/50 px-3 py-3 text-left text-xs focus-visible:ring-2 focus-visible:ring-primary" onClick={() => openQuickAction(id)} data-testid={`dashboard-action-${id}`}><Icon className="h-4 w-4 shrink-0 text-primary" />{label}</Button>)}
        </div>
      </section>
      <Link href="/acquisition-strategy" className="panel mb-5 flex items-center gap-4 border-primary/25 bg-primary/[.04] p-4 transition-colors hover:border-primary/50" data-testid="dashboard-acquisition-strategy">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-primary/25 bg-primary/10 text-primary"><Compass className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t('Strategia di acquisizione', 'Estrategia de adquisición')}</span><span className="mt-1 block text-xs text-muted-foreground">{t('Confronta nicchie, definisci offerte e salva un piano verificabile.', 'Compara nichos, define ofertas y guarda un plan verificable.')}</span></span><ArrowRight className="h-4 w-4 text-primary" />
      </Link>
      <Link href="/business-scraper" className="panel mb-5 flex items-center gap-4 border-border p-4 transition-colors hover:border-primary/50" data-testid="dashboard-business-scraper">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-primary/25 bg-primary/10 text-primary"><Radar className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t('Business Scraper', 'Business Scraper')}</span><span className="mt-1 block text-xs text-muted-foreground">{t('Esamina siti aziendali autorizzati e prepara lead da verificare.', 'Analiza sitios empresariales autorizados y prepara leads para verificar.')}</span></span><ArrowRight className="h-4 w-4 text-primary" />
      </Link>
      {q.isError && <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} />}
      <>
          <section className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-essential-kpis">
            <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-overdue-count">
              <div className="kicker text-muted-foreground">{t('Da fare oggi', 'Para hoy')}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">{activities.isLoading ? '…' : dueToday.length}</div>
            </Link>
            <Link href="/lead-inbox" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-new-leads-count">
              <div className="kicker text-muted-foreground">{t('Lead nuovi', 'Nuevos leads')}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">{inbox.isLoading ? '…' : newLeads.length}</div>
            </Link>
            <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-urgent-opportunities-count">
              <div className="kicker text-muted-foreground">{t('Opportunità urgenti', 'Oportunidades urgentes')}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">{opportunities.isLoading ? '…' : urgentOpportunities.length}</div>
            </Link>
            <Link href="/clients" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-clients-count">
              <div className="kicker text-muted-foreground">{t('Clienti', 'Clientes')}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums text-primary">{q.isLoading ? <Skeleton className="h-7 w-12" /> : d?.clients ?? 0}</div>
            </Link>
          </section>
          <div className="grid gap-4 xl:grid-cols-3">
            <section>
              <div className="mb-2 flex items-center justify-between"><h2 className="kicker">{t('Attività di oggi', 'Actividades de hoy')}</h2><Link href="/activities" className="text-xs text-primary hover:underline">{t('Apri', 'Abrir')} <ArrowRight className="inline h-3 w-3" /></Link></div>
              {activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={() => activities.refetch()} /> :
                activities.isLoading ? <LoadingRows n={2} /> : !dueToday.length ? <EmptyBlock title={t('Nessuna attività oggi', 'Sin actividades hoy')} /> :
                  <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-today-activities">{dueToday.slice(0, 5).map((item) => <li key={item.id} className="flex items-center gap-2 px-3 py-2">
                    <Link href={`/activities?open=${encodeURIComponent(item.id)}`} className="min-w-0 flex-1 rounded px-1 py-1 transition-colors hover:bg-accent/40"><p className="truncate text-sm font-medium">{item.title}</p><p className="mt-1 truncate text-xs text-muted-foreground">{item.opportunityTitle}</p></Link>
                    <Button size="icon" variant="ghost" onClick={() => completeActivity(item)} disabled={updateActivity.isPending} aria-label={t('Completa attività', 'Completar actividad')} data-testid={`dashboard-complete-activity-${item.id}`}><Check className="h-4 w-4" /></Button>
                  </li>)}</ul>}
            </section>
            <section>
              <div className="mb-2 flex items-center justify-between"><h2 className="kicker">{t('Lead nuovi', 'Nuevos leads')}</h2><Link href="/lead-inbox" className="text-xs text-primary hover:underline">{t('Apri inbox', 'Abrir bandeja')} <ArrowRight className="inline h-3 w-3" /></Link></div>
              {inbox.isError ? <ErrorBlock message={t('Impossibile caricare i contatti.', 'No se pudieron cargar los contactos.')} onRetry={() => inbox.refetch()} /> :
                inbox.isLoading ? <LoadingRows n={2} /> : !newLeads.length ? <EmptyBlock title={t('Inbox in ordine', 'Bandeja al día')} /> :
                  <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-new-leads">{newLeads.slice(0, 5).map((lead) => <li key={lead.id} className="flex items-center gap-2 px-3 py-2">
                    <Link href={`/lead-inbox?open=${encodeURIComponent(lead.id)}`} className="min-w-0 flex-1 rounded px-1 py-1 transition-colors hover:bg-accent/40"><p className="truncate text-sm font-medium">{lead.name}</p><p className="mt-1 truncate text-xs text-muted-foreground">{lead.companyName || lead.email || lead.source}{lead.status === 'to_verify' ? ` · ${t('Da verificare', 'Por verificar')}` : ''}</p><p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{lead.lastMessage}</p></Link>
                    <Button size="sm" variant="outline" onClick={() => openQuickAction('opportunity', { lead })} data-testid={`dashboard-convert-lead-${lead.id}`}>{t('Crea opportunità', 'Crear oportunidad')}</Button>
                  </li>)}</ul>}
            </section>
            <section>
              <div className="mb-2 flex items-center justify-between"><h2 className="kicker">{t('Opportunità urgenti', 'Oportunidades urgentes')}</h2><Link href="/opportunities" className="text-xs text-primary hover:underline">{t('Apri pipeline', 'Abrir pipeline')} <ArrowRight className="inline h-3 w-3" /></Link></div>
              {opportunities.isError ? <ErrorBlock message={t('Impossibile caricare le opportunità.', 'No se pudieron cargar las oportunidades.')} onRetry={() => opportunities.refetch()} /> :
                opportunities.isLoading ? <LoadingRows n={2} /> : !urgentOpportunities.length ? <EmptyBlock title={t('Nessun prossimo passo urgente', 'Sin próximos pasos urgentes')} /> :
                  <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-urgent-opportunities">{urgentOpportunities.slice(0, 5).map((record) => <li key={record.id} className="flex items-center gap-2 px-3 py-2">
                    <Link href={`/opportunities?open=${encodeURIComponent(record.id)}`} className="min-w-0 flex-1 rounded px-1 py-1 transition-colors hover:bg-accent/40"><p className="truncate text-sm font-medium">{record.title}</p><p className="mt-1 truncate text-xs text-muted-foreground">{record.nextAction?.trim() || t('Azione da definire', 'Acción pendiente')}{record.nextActionDate ? ` · ${new Date(`${record.nextActionDate.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)}` : ''}</p></Link>
                    <Button size="sm" variant="outline" onClick={() => openQuickAction('activity', { opportunityId: record.id, title: record.nextAction ?? '' })} data-testid={`dashboard-new-activity-${record.id}`}>{t('Nuova attività', 'Nueva actividad')}</Button>
                  </li>)}</ul>}
            </section>
          </div>
          <details className="panel mt-5 p-4" data-testid="dashboard-details">
            <summary className="cursor-pointer list-none text-sm font-semibold">{t('Dettagli', 'Detalles')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Report e archivio', 'Informes y archivo')}</span></summary>
            <div className="mt-5 space-y-6">
              <section className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 xl:grid-cols-6">
                {totals.map((x) => <Link key={x.k} href={x.href} data-testid={'link-total-' + x.k} className="bg-card p-3 transition-colors hover:bg-accent/50"><div className="kicker !text-muted-foreground">{x.label}</div>{q.isLoading ? <Skeleton className="mt-2 h-7 w-12" /> : <div className="mt-1 font-mono text-2xl font-medium text-primary" data-testid={'text-total-' + x.k}>{x.n ?? 0}</div>}</Link>)}
              </section>
              <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-crm-automation">
                <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-weighted-value"><div className="kicker text-muted-foreground">{t('Valore ponderato', 'Valor ponderado')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : money(weightedValue, locale)}</div></Link>
                <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-overdue-count"><div className="kicker text-muted-foreground">{t('Attività scadute', 'Actividades vencidas')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{activities.isLoading ? '…' : overdue.length}</div></Link>
                <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-missing-action-count"><div className="kicker text-muted-foreground">{t('Senza prossima azione', 'Sin siguiente acción')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : missingAction.length}</div></Link>
                <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-active-opportunities"><div className="kicker text-muted-foreground">{t('Pipeline attiva', 'Pipeline activa')}</div><div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : opportunityRows.length}</div></Link>
              </section>
              <div className="grid gap-5 lg:grid-cols-2">
                <section><h2 className="kicker mb-2">{t('Record recenti', 'Registros recientes')}</h2>{q.isLoading ? <LoadingRows n={3} /> : !d?.recent.length ? <EmptyBlock title={t('Nessun record', 'Sin registros')} desc={t('Nessun dato di esempio.', 'Sin datos de ejemplo.')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-recent">{d.recent.map((r) => row(r, 'updatedAt'))}</ul>}</section>
                <section><h2 className="kicker mb-2">{t('Scadenze', 'Vencimientos')}</h2>{q.isLoading ? <LoadingRows n={3} /> : !d?.deadlines.length ? <EmptyBlock title={t('Nessuna scadenza', 'Sin vencimientos')} /> : <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-deadlines">{d.deadlines.map((r) => row(r, 'dueDate'))}</ul>}</section>
              </div>
            </div>
          </details>
      </>
    </div>
  );
}
