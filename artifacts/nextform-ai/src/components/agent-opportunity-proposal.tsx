import { useState } from 'react';
import { ArrowUpRight, BriefcaseBusiness } from 'lucide-react';
import type { WorkRecord } from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { prepareAgentOpportunityPreview, type AgentOpportunityClientContext, type AgentOpportunityDraft } from '@/lib/agent-opportunity';
import { AgentOpportunityDialog } from '@/components/agent-opportunity-dialog';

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
  const [, setLocation] = useLocation();
  const [editorOpen, setEditorOpen] = useState(false);
  const [saved, setSaved] = useState<WorkRecord | null>(null);
  const preview = prepareAgentOpportunityPreview(draft, {
    agentTitle,
    language: locale.startsWith('es') ? 'es' : 'it',
    client,
  });

  if (!preview) return null;

  const editableDraft: AgentOpportunityDraft = {
    ...draft,
    companyName: preview.companyName,
    contact: preview.contact,
    need: preview.need,
    service: preview.service,
    source: preview.source,
    status: preview.status,
    estimatedValue: preview.estimatedValue,
    probability: preview.probability,
    nextAction: preview.nextAction,
    nextActionDate: preview.nextActionDate,
  };
  const dateLabel = new Date(`${preview.nextActionDate}T00:00:00`).toLocaleDateString(locale);
  const stageLabel = t(...stageLabels[preview.status]);
  const valueLabel = preview.estimatedValue === undefined
    ? t('Non indicato', 'No indicado')
    : new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(preview.estimatedValue);
  const defaultLabel = t('predefinito', 'predeterminado');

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

      {saved && (
        <div className="mt-3 flex flex-wrap items-center gap-2" role="status">
          <span className="text-xs text-primary">{t('Salvata nel CRM', 'Guardada en el CRM')}: {saved.title}</span>
          <Button size="sm" variant="outline" onClick={() => openRecord(saved.id)} data-testid="button-open-saved-agent-opportunity">
            {t('Apri opportunità', 'Abrir oportunidad')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      {!saved && <Button size="sm" className="mt-3" onClick={() => setEditorOpen(true)} data-testid="button-save-agent-opportunity">
        {t('Modifica e conferma', 'Editar y confirmar')}
      </Button>}
      <AgentOpportunityDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        agentTitle={agentTitle}
        draft={editableDraft}
        onSaved={(record) => setSaved(record)}
        offerFollowUp={false}
      />
    </section>
  );
}
