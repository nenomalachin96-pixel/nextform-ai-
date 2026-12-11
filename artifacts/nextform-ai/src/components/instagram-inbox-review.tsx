import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Instagram, MessageCircle } from 'lucide-react';
import {
  getIntegrationAutomations,
  confirmIntegrationAutomationRun,
  retryIntegrationAutomationRun,
  getListLeadInboxQueryKey,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Instagram DMs waiting for confirmation before they become leads. */
export function InstagramInboxReview({ signedIn }: { signedIn: boolean }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const runsQuery = useQuery({
    queryKey: ['integration-automations'],
    queryFn: () => getIntegrationAutomations(),
    enabled: signedIn,
    refetchInterval: signedIn ? 60_000 : false,
  });
  const runs = useMemo(() => (runsQuery.data?.runs ?? []).filter((run) =>
    (run.provider === 'instagram' || run.provider === 'whatsapp')
      && (run.status === 'awaiting_confirmation' || run.status === 'failed'),
  ), [runsQuery.data?.runs]);

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
    queryClient.invalidateQueries({ queryKey: getListLeadInboxQueryKey() }),
  ]);
  const confirm = useMutation({
    mutationFn: (runId: string) => confirmIntegrationAutomationRun(runId, { confirmed: true }),
    onSuccess: async () => {
      await refresh();
      toast({ title: t('Contatto aggiunto all’inbox', 'Contacto añadido a la bandeja') });
    },
    onError: () => toast({ title: t('Operazione non riuscita', 'No se pudo completar'), variant: 'destructive' }),
  });
  const retry = useMutation({
    mutationFn: (runId: string) => retryIntegrationAutomationRun(runId),
    onSuccess: refresh,
  });

  if (!runs.length) return null;
  return <section className="panel mb-4 p-3" data-testid="instagram-inbox-review">
    <div className="flex items-center gap-2">
      <Instagram className="h-4 w-4" />
      <MessageCircle className="h-4 w-4" />
      <h2 className="font-semibold">{t('Messaggi Instagram e WhatsApp', 'Mensajes de Instagram y WhatsApp')}</h2>
      <span className="text-xs text-muted-foreground">{t(`${runs.length} da confermare`, `${runs.length} por confirmar`)}</span>
    </div>
    <div className="mt-3 grid gap-2">
      {runs.map((run) => {
        const isWhatsApp = run.provider === 'whatsapp';
        const name = text(run.preview.name) || (isWhatsApp ? t('Contatto WhatsApp', 'Contacto de WhatsApp')
          : t('Contatto Instagram', 'Contacto de Instagram'));
        const username = isWhatsApp ? text(run.preview.phone) : text(run.preview.username);
        const message = text(run.preview.message);
        return <article key={run.id} className="rounded-md border border-border p-3" data-testid={`instagram-run-${run.id}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-sm font-medium">{name}{(username.startsWith('@') || username.startsWith('+')) && <span className="ml-2 text-xs text-muted-foreground">{isWhatsApp ? 'WhatsApp · ' : ''}{username}</span>}</div>
            <span className="text-[11px] text-muted-foreground">{new Date(run.receivedAt).toLocaleString(locale)}</span>
          </div>
          {message && <p className="mt-1 whitespace-pre-wrap text-sm">{message.slice(0, 500)}</p>}
          {run.lastError && <p className="mt-1 text-xs text-destructive">{run.lastError}</p>}
          <div className="mt-2 flex gap-2">
            {run.status === 'awaiting_confirmation' && <Button size="sm" onClick={() => confirm.mutate(run.id)} disabled={confirm.isPending}>
              {t('Aggiungi come contatto', 'Añadir como contacto')}
            </Button>}
            {run.status === 'failed' && <Button size="sm" variant="outline" onClick={() => retry.mutate(run.id)} disabled={retry.isPending}>
              {t('Riprova', 'Reintentar')}
            </Button>}
          </div>
        </article>;
      })}
    </div>
  </section>;
}
