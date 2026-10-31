import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getIntegrationAutomations,
  updateIntegrationAutomations,
  confirmIntegrationAutomationRun,
  retryIntegrationAutomationRun,
  type IntegrationAutomationRule,
  type IntegrationAutomationRun,
  type UpdateIntegrationAutomationsInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';

const ruleCopy: Record<string, [string, string, string, string]> = {
  email_request_to_lead: [
    'Nuova richiesta email → anteprima lead',
    'Nueva solicitud por email → vista previa del lead',
    'Legge i dati autorizzati; importa solo dopo conferma.',
    'Lee los datos autorizados; importa solo tras confirmar.',
  ],
  qualified_lead_to_opportunity_proposal: [
    'Lead qualificato → proposta opportunità',
    'Lead cualificado → propuesta de oportunidad',
    'Prepara cliente e opportunità; salvataggio con conferma.',
    'Prepara cliente y oportunidad; guardado con confirmación.',
  ],
  won_opportunity_to_onboarding_activity: [
    'Opportunità vinta → attività onboarding',
    'Oportunidad ganada → actividad de incorporación',
    'Crea un’attività locale; non invia messaggi.',
    'Crea una actividad local; no envía mensajes.',
  ],
  appointment_request_to_calendar_proposal: [
    'Richiesta appuntamento → proposta calendario',
    'Solicitud de cita → propuesta de calendario',
    'Prepara un’attività da confermare; non crea eventi.',
    'Prepara una actividad para confirmar; no crea eventos.',
  ],
  social_message_to_lead_inbox: [
    'Messaggio social → anteprima inbox lead',
    'Mensaje social → vista previa de la bandeja de leads',
    'Instagram/WhatsApp/TikTok richiedono permessi approvati.',
    'Instagram/WhatsApp/TikTok requieren permisos aprobados.',
  ],
};

function runStatus(status: string, t: (it: string, es: string) => string) {
  if (status === 'awaiting_confirmation') return t('In attesa di conferma', 'Pendiente de confirmación');
  if (status === 'confirmed') return t('Confermato', 'Confirmado');
  if (status === 'failed') return t('Errore', 'Error');
  if (status === 'dismissed') return t('Ignorato', 'Descartado');
  return t('In pausa', 'En pausa');
}

function previewFields(run: IntegrationAutomationRun, t: (it: string, es: string) => string) {
  const labels: Record<string, [string, string]> = {
    name: ['Nome', 'Nombre'], companyName: ['Azienda', 'Empresa'], email: ['Email', 'Email'],
    phone: ['Telefono', 'Teléfono'], username: ['Profilo', 'Perfil'], need: ['Esigenza', 'Necesidad'],
    service: ['Servizio', 'Servicio'], message: ['Messaggio', 'Mensaje'],
  };
  return Object.entries(labels).flatMap(([key, label]) => {
    const value = run.preview[key];
    return typeof value === 'string' && value.trim()
      ? [{ label: t(...label), value: value.slice(0, key === 'message' ? 500 : 180) }]
      : [];
  });
}

export function IntegrationAutomationsPanel() {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['integration-automations'],
    queryFn: () => getIntegrationAutomations(),
  });
  const [draft, setDraft] = useState<IntegrationAutomationRule[]>([]);
  useEffect(() => {
    if (query.data?.rules) setDraft(query.data.rules);
  }, [query.data?.rules]);

  const save = useMutation({
    mutationFn: (data: UpdateIntegrationAutomationsInput) => updateIntegrationAutomations(data),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
        queryClient.invalidateQueries({ queryKey: ['integration-audit'] }),
      ]);
      toast({ title: t('Regole salvate', 'Reglas guardadas'), description: t('Le azioni CRM restano sempre dietro conferma.', 'Las acciones del CRM siempre requieren confirmación.') });
    },
    onError: () => toast({ title: t('Salvataggio regole non riuscito', 'No se pudieron guardar las reglas'), variant: 'destructive' }),
  });
  const confirm = useMutation({
    mutationFn: ({ runId }: { runId: string }) => confirmIntegrationAutomationRun(runId, { confirmed: true }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['integration-automations'] });
      toast({ title: t('Azione salvata nel CRM', 'Acción guardada en el CRM') });
    },
    onError: () => toast({ title: t('Azione non completata', 'No se completó la acción'), description: t('La scheda resta disponibile per una verifica o un nuovo tentativo.', 'La ficha sigue disponible para revisarla o volver a intentarlo.'), variant: 'destructive' }),
  });
  const retry = useMutation({
    mutationFn: (runId: string) => retryIntegrationAutomationRun(runId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['integration-automations'] });
      toast({ title: t('Anteprima ripristinata', 'Vista previa reactivada') });
    },
    onError: () => toast({ title: t('Nuovo tentativo non disponibile', 'No se puede volver a intentar'), variant: 'destructive' }),
  });

  const updateDraft = (ruleId: string, patch: Partial<IntegrationAutomationRule>) => {
    setDraft((current) => current.map((rule) => rule.id === ruleId ? { ...rule, ...patch } : rule));
  };
  const pendingRuns = query.data?.runs ?? [];

  return <section className="mt-4 rounded-md border border-border p-3" data-testid="integration-automations-panel">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-semibold">{t('Automazioni assistite', 'Automatizaciones asistidas')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('Disattivate per impostazione iniziale. Ogni operazione CRM richiede una conferma manuale; nessun invio o appuntamento automatico.', 'Desactivadas inicialmente. Cada acción del CRM requiere confirmación manual; no se envían mensajes ni se crean citas automáticamente.')}
        </p>
      </div>
      <Button size="sm" onClick={() => save.mutate({
        rules: draft.map((rule) => ({
          id: rule.id,
          enabled: rule.enabled,
          paused: rule.paused,
          retryLimit: rule.retryLimit,
        })),
      })} disabled={save.isPending || !draft.length} data-testid="button-save-automation-rules">
        {save.isPending ? t('Salvataggio…', 'Guardando…') : t('Salva regole', 'Guardar reglas')}
      </Button>
    </div>

    {query.isLoading ? <p className="mt-3 text-xs text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p>
      : query.isError ? <div className="mt-3 flex items-center justify-between gap-2 text-sm text-destructive" role="alert">
        {t('Regole non disponibili.', 'Reglas no disponibles.')}
        <Button size="sm" variant="outline" onClick={() => query.refetch()}>{t('Riprova', 'Reintentar')}</Button>
      </div>
        : <div className="mt-3 divide-y divide-border rounded-md border border-border">
          {draft.map((rule) => {
            const copy = ruleCopy[rule.id];
            return <div key={rule.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div>
                <div className="font-medium text-sm">{t(copy[0], copy[1])}</div>
                <div className="mt-1 text-xs text-muted-foreground">{t(copy[2], copy[3])}</div>
                <div className="mt-1 text-[11px] text-muted-foreground">{t('Conferma obbligatoria · retry limitato', 'Confirmación obligatoria · reintentos limitados')}</div>
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={rule.enabled} onChange={(event) => updateDraft(rule.id, { enabled: event.target.checked })} />
                  {t('Abilitata', 'Activada')}
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={rule.paused} onChange={(event) => updateDraft(rule.id, { paused: event.target.checked })} />
                  {t('In pausa', 'En pausa')}
                </label>
                <label className="inline-flex items-center gap-2">
                  {t('Tentativi', 'Intentos')}
                  <select className="h-8 rounded border border-border bg-background px-2" value={rule.retryLimit} onChange={(event) => updateDraft(rule.id, { retryLimit: Number(event.target.value) })} aria-label={t('Numero massimo di tentativi', 'Número máximo de intentos')}>
                    {[0, 1, 2, 3].map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                </label>
              </div>
            </div>;
          })}
        </div>}

    <details className="mt-3 rounded-md border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{t('Anteprime da confermare', 'Vistas previas pendientes')}</summary>
      {!pendingRuns.length ? <p className="mt-2 text-xs text-muted-foreground">{t('Nessuna anteprima in attesa.', 'No hay vistas previas pendientes.')}</p>
        : <div className="mt-2 space-y-2">
          {pendingRuns.map((run) => <article key={run.id} className="rounded-md border border-border p-3" data-testid={`automation-run-${run.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">{ruleCopy[run.ruleId] ? t(ruleCopy[run.ruleId][0], ruleCopy[run.ruleId][1]) : run.ruleId}</div>
              <span className="text-xs text-muted-foreground">{runStatus(run.status, t)}</span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">{new Date(run.receivedAt).toLocaleString(locale)} · {run.provider} · {t('Tentativi', 'Intentos')}: {run.attempts}</div>
            <dl className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
              {previewFields(run, t).map((field) => <div key={field.label} className="min-w-0">
                <dt className="inline text-muted-foreground">{field.label}: </dt>
                <dd className="inline break-words">{field.value}</dd>
              </div>)}
            </dl>
            {run.lastError && <details className="mt-2 text-xs text-destructive">
              <summary className="cursor-pointer">{t('Dettaglio errore', 'Detalle del error')}</summary>
              <code>{run.lastError}</code>
            </details>}
            <div className="mt-3 flex flex-wrap gap-2">
              {run.status === 'awaiting_confirmation' && <Button size="sm" onClick={() => confirm.mutate({ runId: run.id })} disabled={confirm.isPending} data-testid={`button-confirm-automation-${run.id}`}>{confirm.isPending ? t('Salvataggio…', 'Guardando…') : t('Conferma e salva', 'Confirmar y guardar')}</Button>}
              {run.status === 'failed' && <Button size="sm" variant="outline" onClick={() => retry.mutate(run.id)} disabled={retry.isPending} data-testid={`button-retry-automation-${run.id}`}>{t('Riprova', 'Reintentar')}</Button>}
            </div>
            {run.status === 'confirmed' && <p className="mt-2 text-xs text-primary">{t('Azione locale completata; nessun messaggio o evento calendario inviato.', 'Acción local completada; no se envió ningún mensaje ni se creó un evento de calendario.')}</p>}
          </article>)}
        </div>}
    </details>
  </section>;
}
