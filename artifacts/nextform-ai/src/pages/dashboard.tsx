import { Link } from 'wouter';
import { getGetSummaryQueryKey, useGetSummary, type WorkRecord } from '@workspace/api-client-react';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/lib/i18n';
import { errMsg, kindLabel, kindRoute } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';

export default function Dashboard() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const q = useGetSummary({ query: { enabled: signedIn, queryKey: getGetSummaryQueryKey() } });
  const d = q.data;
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
        </>
      )}
    </div>
  );
}
