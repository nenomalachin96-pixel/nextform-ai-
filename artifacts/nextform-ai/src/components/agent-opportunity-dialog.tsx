import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetOpportunityTimelineQueryKey,
  getListActivitiesQueryKey,
  getListRecordsQueryKey,
  useCreateOpportunityActivity,
  useCreateRecord,
  useUpdateRecord,
  type ActivityInput,
  type RecordInput,
  type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/kit';
import { ActivityEditor } from '@/components/activity-editor';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg, toInput } from '@/lib/records';
import { useInvalidate } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import type { AgentOpportunityDraft } from '@/lib/agent-opportunity';
import { dateAfterLocalDays, getStageGuidance, type OpportunityStage } from '@/lib/opportunity-automation';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';

type FormValues = {
  title: string;
  contact: string;
  need: string;
  service: string;
  estimatedValue: string;
  probability: string;
  nextAction: string;
  nextActionDate: string;
  source: string;
  notes: string;
  status: string;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentTitle: string;
  opportunity?: WorkRecord;
  draft?: AgentOpportunityDraft;
  onSaved?: (record: WorkRecord) => void;
  offerFollowUp?: boolean;
};

const dateText = (value?: string) => value?.slice(0, 10) ?? '';
const isActive = (status: string) => status !== 'won' && status !== 'lost';

function initialValues(agentTitle: string, opportunity?: WorkRecord, draft?: AgentOpportunityDraft): FormValues {
  return {
    title: draft?.companyName || opportunity?.title || '',
    contact: draft?.contact || opportunity?.contact || '',
    need: draft?.need || opportunity?.need || '',
    service: draft?.service || opportunity?.interestedService || '',
    estimatedValue: draft?.estimatedValue !== undefined
      ? String(draft.estimatedValue)
      : opportunity?.estimatedValue === undefined ? '' : String(opportunity.estimatedValue),
    probability: draft?.probability !== undefined
      ? String(draft.probability)
      : opportunity?.probability === undefined ? '' : String(opportunity.probability),
    nextAction: draft?.nextAction || opportunity?.nextAction || '',
    nextActionDate: draft?.nextActionDate || dateText(opportunity?.nextActionDate),
    source: draft?.source || opportunity?.source || `Chat agente · ${agentTitle}`,
    notes: opportunity?.notes || '',
    status: draft?.status || opportunity?.status || 'new',
  };
}

export function AgentOpportunityDialog({
  open, onOpenChange, agentTitle, opportunity, draft, onSaved, offerFollowUp = true,
}: Props) {
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const createActivity = useCreateOpportunityActivity();
  const [form, setForm] = useState<FormValues>(() => initialValues(agentTitle, opportunity, draft));
  const [formError, setFormError] = useState('');
  const [duplicateId, setDuplicateId] = useState('');
  const [followUp, setFollowUp] = useState<{ opportunityId: string; opportunityName: string; draft: ActivityInput } | null>(null);
  const [followUpError, setFollowUpError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm(initialValues(agentTitle, opportunity, draft));
    setFormError('');
    setDuplicateId('');
  }, [open, agentTitle, opportunity, draft]);

  const set = (key: keyof FormValues, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const save = () => {
    const estimatedValue = form.estimatedValue.trim() ? Number(form.estimatedValue) : undefined;
    const probability = form.probability.trim() ? Number(form.probability) : undefined;
    if (!form.title.trim()) {
      setFormError(t('Il nome dell’azienda è obbligatorio.', 'El nombre de la empresa es obligatorio.'));
      return;
    }
    if (!form.source.trim()) {
      setFormError(t('Indica la fonte dell’opportunità.', 'Indica la fuente de la oportunidad.'));
      return;
    }
    if (isActive(form.status) && !form.nextAction.trim()) {
      setFormError(t('Per una fase attiva, indica la prossima azione.', 'Para una fase activa, indica la siguiente acción.'));
      return;
    }
    if (isActive(form.status) && !form.nextActionDate) {
      setFormError(t('Per una fase attiva, indica la data della prossima azione.', 'Para una fase activa, indica la fecha de la siguiente acción.'));
      return;
    }
    if (form.estimatedValue.trim() && (!Number.isFinite(estimatedValue) || estimatedValue! < 0 || estimatedValue! > 1_000_000_000)) {
      setFormError(t('Il valore stimato deve essere tra 0 e 1.000.000.000 €.', 'El valor estimado debe estar entre 0 y 1.000.000.000 €.'));
      return;
    }
    if (form.probability.trim() && (!Number.isInteger(probability) || probability! < 0 || probability! > 100)) {
      setFormError(t('La probabilità deve essere un intero tra 0 e 100.', 'La probabilidad debe ser un entero entre 0 y 100.'));
      return;
    }

    const base = opportunity ? toInput(opportunity) : {};
    const data = clean({
      ...base,
      kind: 'opportunity' as const,
      title: form.title.trim(),
      contact: form.contact.trim(),
      need: form.need.trim(),
      interestedService: form.service.trim(),
      estimatedValue,
      probability,
      nextAction: form.nextAction.trim(),
      nextActionDate: form.nextActionDate,
      source: form.source.trim(),
      notes: form.notes.trim(),
      status: form.status,
    }) as RecordInput;
    const onSuccess = (saved?: WorkRecord) => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'opportunity' }) });
      toast({ title: opportunity ? t('Opportunità aggiornata', 'Oportunidad actualizada') : t('Opportunità creata', 'Oportunidad creada') });
      if (saved) onSaved?.(saved);
      onOpenChange(false);
      if (!opportunity && saved?.id && offerFollowUp) {
        const company = form.title.trim();
        setFollowUp({
          opportunityId: saved.id,
          opportunityName: company,
          draft: {
            type: 'follow_up',
            title: form.nextAction.trim() || t(`Follow-up: ${company}`, `Seguimiento: ${company}`),
            description: t('Passo successivo suggerito per questa opportunità. Modifica i dettagli prima di salvarlo.', 'Siguiente paso sugerido para esta oportunidad. Modifica los detalles antes de guardarlo.'),
            dueDate: form.nextActionDate || dateAfterLocalDays(3),
            status: 'open',
            priority: 'normal',
          },
        });
        setFollowUpError('');
      }
    };
    const onError = (error: unknown) => {
      const existingId = duplicateRecordIdFromError(error);
      if (existingId) setDuplicateId(existingId);
      setFormError(existingId
        ? t('Esiste già un’opportunità equivalente.', 'Ya existe una oportunidad equivalente.')
        : errMsg(error));
    };
    setFormError('');
    if (opportunity) {
      update.mutate({ id: opportunity.id, data }, { onSuccess, onError });
    } else {
      create.mutate({ data }, { onSuccess, onError });
    }
  };

  const pending = create.isPending || update.isPending;
  const activeStage = form.status as OpportunityStage;
  const stageGuidance = getStageGuidance(activeStage);
  const stageLabels: Record<OpportunityStage, [string, string]> = {
    new: ['Nuova', 'Nueva'], qualified: ['Qualificata', 'Cualificada'],
    contact_due: ['Contatto da fare', 'Contacto pendiente'], conversation: ['In dialogo', 'En diálogo'],
    proposal_sent: ['Proposta inviata', 'Propuesta enviada'], negotiation: ['Negoziazione', 'Negociación'],
    won: ['Vinta', 'Ganada'], lost: ['Persa', 'Perdida'],
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{opportunity ? t('Aggiorna opportunità', 'Actualizar oportunidad') : t('Crea opportunità', 'Crear oportunidad')}</DialogTitle>
          <DialogDescription>
            {t('Controlla e modifica i dati suggeriti dall’agente. Il record viene salvato nel CRM solo dopo la tua conferma.', 'Revisa y modifica los datos sugeridos por el agente. El registro solo se guarda en el CRM tras tu confirmación.')}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Azienda *', 'Empresa *')}><Input maxLength={200} value={form.title} onChange={(event) => set('title', event.target.value)} /></Field>
          <Field label={t('Contatto', 'Contacto')}><Input maxLength={500} value={form.contact} onChange={(event) => set('contact', event.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label={t('Esigenza', 'Necesidad')}><Textarea maxLength={10000} rows={3} value={form.need} onChange={(event) => set('need', event.target.value)} /></Field></div>
          <div className="sm:col-span-2"><Field label={t('Servizio interessato', 'Servicio de interés')}><Textarea maxLength={3000} rows={2} value={form.service} onChange={(event) => set('service', event.target.value)} /></Field></div>
          <Field label={t('Valore stimato (€)', 'Valor estimado (€)')}><Input type="number" min="0" max="1000000000" step="100" value={form.estimatedValue} onChange={(event) => set('estimatedValue', event.target.value)} /></Field>
          <Field label={t('Probabilità (%)', 'Probabilidad (%)')}><Input type="number" min="0" max="100" step="1" value={form.probability} onChange={(event) => set('probability', event.target.value)} /></Field>
          <Field label={t('Fase', 'Fase')}>
            <Select value={activeStage} onValueChange={(value) => set('status', value)}>
              <SelectTrigger data-testid="select-agent-opportunity-stage"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(stageLabels).map(([value, label]) => <SelectItem key={value} value={value}>{t(...label)}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label={t('Prossima azione *', 'Siguiente acción *')}><Input maxLength={2000} value={form.nextAction} onChange={(event) => set('nextAction', event.target.value)} /></Field>
          <Field label={t('Data prossima azione *', 'Fecha de siguiente acción *')}><Input type="date" value={form.nextActionDate} onChange={(event) => set('nextActionDate', event.target.value)} /></Field>
          <Field label={t('Fonte', 'Fuente')}><Input maxLength={2000} value={form.source} onChange={(event) => set('source', event.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label={t('Note CRM', 'Notas CRM')}><Textarea maxLength={20000} rows={3} value={form.notes} onChange={(event) => set('notes', event.target.value)} /></Field></div>
        </div>
        <section className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="agent-opportunity-stage-suggestion">
          <p className="font-medium">{t('Suggerimento per la fase selezionata', 'Sugerencia para la fase seleccionada')}</p>
          <p className="mt-1 text-muted-foreground">
            {t(...stageGuidance.nextAction)} · {t('probabilità suggerita', 'probabilidad sugerida')}: {stageGuidance.probability}%
          </p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => {
            setForm((current) => ({
              ...current,
              nextAction: t(...stageGuidance.nextAction),
              nextActionDate: dateAfterLocalDays(stageGuidance.daysUntil),
              probability: String(stageGuidance.probability),
            }));
          }} data-testid="button-apply-agent-stage-suggestion">
            {t('Applica suggerimenti', 'Aplicar sugerencias')}
          </Button>
        </section>
        {formError && <p className="text-sm text-destructive" role="alert" data-testid="text-agent-opportunity-error">{formError}</p>}
        {duplicateId && <Button type="button" variant="outline" onClick={() => {
          onOpenChange(false);
          setLocation(`/opportunities?open=${encodeURIComponent(duplicateId)}`);
        }} data-testid="button-open-duplicate-agent-opportunity">
          {t('Apri opportunità esistente', 'Abrir oportunidad existente')}
        </Button>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>{t('Annulla', 'Cancelar')}</Button>
          <Button onClick={save} disabled={pending} data-testid="button-save-agent-opportunity">
            {pending ? t('Salvataggio…', 'Guardando…') : opportunity ? t('Aggiorna nel CRM', 'Actualizar en CRM') : t('Salva nel CRM', 'Guardar en CRM')}
          </Button>
        </DialogFooter>
      </DialogContent>
      {followUp && (
        <ActivityEditor
          open={!!followUp}
          onOpenChange={(isOpen) => { if (!isOpen) { setFollowUp(null); setFollowUpError(''); } }}
          initialDraft={followUp.draft}
          externalError={followUpError}
          opportunityName={followUp.opportunityName}
          pending={createActivity.isPending}
          onSave={(values) => {
            createActivity.mutate({ opportunityId: followUp.opportunityId, data: values as ActivityInput }, {
              onSuccess: () => {
                queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
                queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(followUp.opportunityId) });
                setFollowUp(null);
                toast({ title: t('Follow-up creato', 'Seguimiento creado') });
              },
              onError: (error) => setFollowUpError(errMsg(error)),
            });
          }}
        />
      )}
    </Dialog>
  );
}
