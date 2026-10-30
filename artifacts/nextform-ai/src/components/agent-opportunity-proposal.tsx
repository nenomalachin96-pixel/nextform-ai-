import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, BriefcaseBusiness } from 'lucide-react';
import {
  getGetOpportunityTimelineQueryKey,
  getListActivitiesQueryKey,
  getListRecordsQueryKey,
  useCreateOpportunityActivity,
  useCreateRecord,
  type ActivityInput,
  type RecordInput,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import {
  prepareAgentOpportunityPreview,
  type AgentOpportunityClientContext,
  type AgentOpportunityDraft,
} from '@/lib/agent-opportunity';
import { clean, errMsg } from '@/lib/records';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';
import { useInvalidate } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { ActivityEditor } from '@/components/activity-editor';

type Props = {
  draft: AgentOpportunityDraft;
  agentTitle: string;
  client?: AgentOpportunityClientContext;
};

const stageLabels: Record<string, [string, string]> = {
  new: ['Nuova', 'Nueva'],
  qualified: ['Qualificata', 'Cualificada'],
  contact_due: ['Contatto da fare', 'Contacto pendiente'],
  conversation: ['In dialogo', 'En diálogo'],
  proposal_sent: ['Proposta inviata', 'Propuesta enviada'],
  negotiation: ['Negoziazione', 'Negociación'],
  won: ['Vinta', 'Ganada'],
  lost: ['Persa', 'Perdida'],
};

export function AgentOpportunityProposal({ draft, agentTitle, client }: Props) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const [, setLocation] = useLocation();
  const create = useCreateRecord();
  const createActivity = useCreateOpportunityActivity();
  const [error, setError] = useState('');
  const [duplicateId, setDuplicateId] = useState('');
  const [savedId, setSavedId] = useState('');
  const [savedTitle, setSavedTitle] = useState('');
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpError, setFollowUpError] = useState('');
  const [followUpDraft, setFollowUpDraft] = useState<ActivityInput | null>(null);
  const preview = prepareAgentOpportunityPreview(draft, {
    agentTitle,
    language: locale.startsWith('es') ? 'es' : 'it',
    client,
  });

  if (!preview) return null;

  const dateLabel = new Date(`${preview.nextActionDate}T00:00:00`).toLocaleDateString(locale);
  const stageLabel = t(...stageLabels[preview.status]);
  const valueLabel = preview.estimatedValue === undefined
    ? t('Non indicato', 'No indicado')
    : new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(preview.estimatedValue);
  const defaultLabel = t('predefinito', 'predeterminado');

  const save = () => {
    if (create.isPending || savedId) return;
    setError('');
    setDuplicateId('');
    const data = clean({
      kind: 'opportunity' as const,
      clientId: client?.id,
      title: preview.companyName,
      contact: preview.contact,
      need: preview.need,
      interestedService: preview.service,
      estimatedValue: preview.estimatedValue,
      probability: preview.probability,
      source: preview.source,
      status: preview.status,
      nextAction: preview.nextAction,
      nextActionDate: preview.nextActionDate,
    }) as RecordInput;

    create.mutate({ data }, {
      onSuccess: (record) => {
        invalidate();
        void queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'opportunity' }) });
        setSavedId(record?.id ?? '');
        setSavedTitle(record?.title ?? preview.companyName);
        if (record?.id) {
          setFollowUpDraft({
            type: 'follow_up',
            title: preview.nextAction || t(`Follow-up: ${preview.companyName}`, `Seguimiento: ${preview.companyName}`),
            description: t(
              'Passo successivo suggerito per questa opportunità. Modifica i dettagli prima di salvarlo.',
              'Siguiente paso sugerido para esta oportunidad. Modifica los detalles antes de guardarlo.',
            ),
            dueDate: preview.nextActionDate,
            status: 'open',
            priority: 'normal',
          });
        }
        toast({ title: t('Opportunità creata', 'Oportunidad creada') });
      },
      onError: (mutationError) => {
        const existingId = duplicateRecordIdFromError(mutationError);
        if (existingId) {
          setDuplicateId(existingId);
          setError(t('Esiste già un’opportunità equivalente.', 'Ya existe una oportunidad equivalente.'));
          return;
        }
        setError(errMsg(mutationError) || t('Salvataggio non riuscito. Riprova.', 'No se pudo guardar. Inténtalo de nuevo.'));
      },
    });
  };

  const openRecord = (id: string) => setLocation(`/opportunities?open=${encodeURIComponent(id)}`);

  return (
    <section className="mt-3 rounded-md border border-primary/30 bg-primary/[.04] p-3" data-testid="card-agent-opportunity-preview">
      <div className="mb-2 flex items-center gap-2">
        <BriefcaseBusiness className="h-4 w-4 shrink-0 text-primary" />
        <h3 className="text-xs font-semibold uppercase tracking-wider">{t('Anteprima opportunità', 'Vista previa de oportunidad')}</h3>
        <span className="ml-auto rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground">{t('Da confermare', 'Pendiente de confirmar')}</span>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Azienda', 'Empresa')}</dt><dd className="break-words font-medium">{preview.companyName}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Contatto', 'Contacto')}</dt><dd className="break-words">{preview.contact || t('Non indicato', 'No indicado')}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Esigenza / servizio', 'Necesidad / servicio')}</dt><dd className="break-words">{[preview.need, preview.service].filter(Boolean).join(' · ')}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Stato', 'Estado')}</dt><dd>{stageLabel}{preview.defaults.status ? ` · ${defaultLabel}` : ''}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Valore stimato', 'Valor estimado')}</dt><dd>{valueLabel}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">{t('Fonte', 'Origen')}</dt><dd className="break-words">{preview.source}{preview.defaults.source ? ` · ${defaultLabel}` : ''}</dd></div>
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-muted-foreground">{t('Prossima azione', 'Siguiente acción')}</dt>
          <dd className="break-words">{preview.nextAction}{preview.defaults.nextAction ? ` · ${t('suggerita', 'sugerida')}` : ''} · {dateLabel}{preview.defaults.nextActionDate ? ` · ${defaultLabel}` : ''}</dd>
        </div>
        <div className="text-muted-foreground">{t('Probabilità', 'Probabilidad')}: {preview.probability}%{preview.defaults.probability ? ` · ${defaultLabel}` : ''}</div>
      </dl>

      {error && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-agent-opportunity-save-error">{error}</p>}
      {savedId && (
        <div className="mt-3 flex flex-wrap items-center gap-2" role="status">
          <span className="text-xs text-primary">{t('Salvata nel CRM', 'Guardada en el CRM')}: {savedTitle}</span>
          <Button size="sm" variant="outline" onClick={() => openRecord(savedId)} data-testid="button-open-saved-agent-opportunity">
            {t('Apri opportunità', 'Abrir oportunidad')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
          {followUpDraft && <Button size="sm" variant="outline" onClick={() => setFollowUpOpen(true)} data-testid="button-create-agent-opportunity-follow-up">
            {t('Crea follow-up', 'Crear seguimiento')}
          </Button>}
        </div>
      )}
      {duplicateId && (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => openRecord(duplicateId)} data-testid="button-open-duplicate-agent-opportunity">
          {t('Apri opportunità esistente', 'Abrir oportunidad existente')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
        </Button>
      )}
      {!savedId && <Button size="sm" className="mt-3" onClick={save} disabled={create.isPending} data-testid="button-save-agent-opportunity">
        {create.isPending ? t('Salvataggio…', 'Guardando…') : t('Salva nel CRM', 'Guardar en CRM')}
      </Button>}
      {savedId && followUpDraft && (
        <ActivityEditor
          open={followUpOpen}
          onOpenChange={(open) => { setFollowUpOpen(open); if (!open) setFollowUpError(''); }}
          initialDraft={followUpDraft}
          externalError={followUpError}
          opportunityName={savedTitle}
          pending={createActivity.isPending}
          onSave={(values) => {
            createActivity.mutate({ opportunityId: savedId, data: values as ActivityInput }, {
              onSuccess: () => {
                queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
                queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(savedId) });
                invalidate();
                setFollowUpDraft(null);
                setFollowUpOpen(false);
                toast({ title: t('Follow-up creato', 'Seguimiento creado') });
              },
              onError: (activityError) => setFollowUpError(errMsg(activityError)),
            });
          }}
        />
      )}
    </section>
  );
}
