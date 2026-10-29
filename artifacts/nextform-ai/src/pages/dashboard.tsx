import { Link } from 'wouter';
import {
  getGetSummaryQueryKey, getListActivitiesQueryKey, getListRecordsQueryKey,
  useGetSummary, useListActivities, useListRecords, type WorkRecord,
} from '@workspace/api-client-react';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/lib/i18n';
import { errMsg, kindLabel, kindRoute } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';
import { localDateText } from '@/lib/opportunity-automation';

function money(value: number, locale: string) {
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'it-IT', {
    style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
  }).format(value);
}

export default function Dashboard() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const q = useGetSummary({ query: { enabled: signedIn, queryKey: getGetSummaryQueryKey() } });
  const activities = useListActivities({}, { query: { enabled: signedIn, queryKey: getListActivitiesQueryKey(), refetchOnMount: 'always' } });
  const opportunityParams = { kind: 'opportunity' as const };
  const opportunities = useListRecords(opportunityParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(opportunityParams), refetchOnMount: 'always' },
  });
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
      <PageHeader kicker={t('Panoramica', 'Resumen')} title={t('Stato dell\'archivio', 'Estado del archivo')} desc={t('Totali reali dal tuo archivio privato.', 'Totales reales de tu archivo privado.')} />
      {q.isError ? <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} /> : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3 xl:grid-cols-6">
            {totals.map((x) => (
              <Link key={x.k} href={x.href} data-testid={'link-total-' + x.k} className="rise bg-card p-4 transition-colors hover:bg-accent/50">
                <div className="kicker !text-muted-foreground">{x.label}</div>
                {q.isLoading ? <Skeleton className="mt-2 h-8 w-12" /> : <div className="mt-1 font-mono text-3xl font-medium text-primary" data-testid={'text-total-' + x.k}>{x.n ?? 0}</div>}
              </Link>
            ))}
          </div>
          <section className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="dashboard-crm-automation">
            <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-weighted-value">
              <div className="kicker text-muted-foreground">{t('Valore ponderato', 'Valor ponderado')}</div>
              <div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : money(weightedValue, locale)}</div>
            </Link>
            <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-overdue-count">
              <div className="kicker text-muted-foreground">{t('Attività scadute', 'Actividades vencidas')}</div>
              <div className="mt-2 text-xl font-semibold tabular-nums">{activities.isLoading ? '…' : overdue.length}</div>
            </Link>
            <Link href="/activities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-today-count">
              <div className="kicker text-muted-foreground">{t('Attività di oggi', 'Actividades de hoy')}</div>
              <div className="mt-2 text-xl font-semibold tabular-nums">{activities.isLoading ? '…' : dueToday.length}</div>
            </Link>
            <Link href="/opportunities" className="panel p-4 transition-colors hover:border-primary/40" data-testid="dashboard-missing-action-count">
              <div className="kicker text-muted-foreground">{t('Opportunità senza prossima azione', 'Oportunidades sin próxima acción')}</div>
              <div className="mt-2 text-xl font-semibold tabular-nums">{opportunities.isLoading ? '…' : missingAction.length}</div>
            </Link>
          </section>
          <div className="grid gap-5 lg:grid-cols-2">
            <section>
              <h2 className="kicker mb-2">{t('Record recenti', 'Registros recientes')}</h2>
              {q.isLoading ? <LoadingRows n={3} /> : !d?.recent.length ? <EmptyBlock title={t('Nessun record', 'Sin registros')} desc={t('L\'archivio è vuoto, per scelta: nessun dato di esempio.', 'El archivo está vacío a propósito: sin datos de ejemplo.')} /> :
                <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-recent">{d.recent.map((r) => row(r, 'updatedAt'))}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Scadenze', 'Vencimientos')}</h2>
              {q.isLoading ? <LoadingRows n={3} /> : !d?.deadlines.length ? <EmptyBlock title={t('Nessuna scadenza', 'Sin vencimientos')} desc={t('Le scadenze dei progetti compariranno qui.', 'Los vencimientos de los proyectos aparecerán aquí.')} /> :
                <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-deadlines">{d.deadlines.map((r) => row(r, 'dueDate'))}</ul>}
            </section>
          </div>
          <div className="mt-6 grid gap-5 lg:grid-cols-3">
            <section>
              <h2 className="kicker mb-2">{t('Attività scadute', 'Actividades vencidas')}</h2>
              {activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={() => activities.refetch()} /> :
                activities.isLoading ? <LoadingRows n={2} /> : !overdue.length
                  ? <EmptyBlock title={t('Nessuna attività scaduta', 'No hay actividades vencidas')} desc={t('Le attività aperte oltre la scadenza appariranno qui.', 'Las actividades abiertas que hayan vencido aparecerán aquí.')} />
                  : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-overdue-activities">{overdue.slice(0, 5).map((activity) =>
                    <li key={activity.id}><Link href="/activities" className="block px-4 py-3 hover:bg-accent/40">
                      <p className="truncate text-sm font-medium">{activity.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{activity.opportunityTitle} · {new Date(`${activity.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)}</p>
                    </Link></li>,
                  )}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Attività di oggi', 'Actividades de hoy')}</h2>
              {activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={() => activities.refetch()} /> :
                activities.isLoading ? <LoadingRows n={2} /> : !dueToday.length
                  ? <EmptyBlock title={t('Nessuna attività prevista oggi', 'No hay actividades previstas para hoy')} desc={t('Le prossime attività aperte con scadenza odierna appariranno qui.', 'Las próximas actividades abiertas con vencimiento hoy aparecerán aquí.')} />
                  : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-today-activities">{dueToday.slice(0, 5).map((activity) =>
                    <li key={activity.id}><Link href="/activities" className="block px-4 py-3 hover:bg-accent/40">
                      <p className="truncate text-sm font-medium">{activity.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{activity.opportunityTitle}</p>
                    </Link></li>,
                  )}</ul>}
            </section>
            <section>
              <h2 className="kicker mb-2">{t('Opportunità senza prossima azione', 'Oportunidades sin próxima acción')}</h2>
              {opportunities.isError ? <ErrorBlock message={t('Impossibile caricare le opportunità.', 'No se pudieron cargar las oportunidades.')} onRetry={() => opportunities.refetch()} /> :
                opportunities.isLoading ? <LoadingRows n={2} /> : !missingAction.length
                  ? <EmptyBlock title={t('Tutte le opportunità hanno un prossimo passo', 'Todas las oportunidades tienen un siguiente paso')} desc={t('Le fasi attive senza azione o data appariranno qui.', 'Las fases activas sin acción o fecha aparecerán aquí.')} />
                  : <ul className="panel divide-y divide-border overflow-hidden" data-testid="dashboard-opportunities-without-action">{missingAction.slice(0, 5).map((record) =>
                    <li key={record.id}><Link href="/opportunities" className="block px-4 py-3 hover:bg-accent/40">
                      <p className="truncate text-sm font-medium">{record.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{!record.nextAction?.trim()
                        ? t('Azione mancante', 'Falta la acción')
                        : t('Data mancante', 'Falta la fecha')}</p>
                    </Link></li>,
                  )}</ul>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
