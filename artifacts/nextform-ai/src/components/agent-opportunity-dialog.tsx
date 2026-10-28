import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListRecordsQueryKey,
  useCreateRecord,
  useUpdateRecord,
  type RecordInput,
  type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg, toInput } from '@/lib/records';
import { useInvalidate } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import type { AgentOpportunityDraft } from '@/lib/agent-opportunity';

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
      : opportunity?.probability === undefined ? '10' : String(opportunity.probability),
    nextAction: draft?.nextAction || opportunity?.nextAction || '',
    nextActionDate: draft?.nextActionDate || dateText(opportunity?.nextActionDate),
    source: opportunity?.source || `Chat agente · ${agentTitle}`,
    notes: opportunity?.notes || '',
    status: opportunity?.status || 'new',
  };
}

export function AgentOpportunityDialog({ open, onOpenChange, agentTitle, opportunity, draft }: Props) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const [form, setForm] = useState<FormValues>(() => initialValues(agentTitle, opportunity, draft));
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm(initialValues(agentTitle, opportunity, draft));
    setFormError('');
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
    const onSuccess = () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'opportunity' }) });
      toast({ title: opportunity ? t('Opportunità aggiornata', 'Oportunidad actualizada') : t('Opportunità creata', 'Oportunidad creada') });
      onOpenChange(false);
    };
    const onError = (error: unknown) => setFormError(errMsg(error));
    setFormError('');
    if (opportunity) {
      update.mutate({ id: opportunity.id, data }, { onSuccess, onError });
    } else {
      create.mutate({ data }, { onSuccess, onError });
    }
  };

  const pending = create.isPending || update.isPending;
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
          <Field label={t('Prossima azione *', 'Siguiente acción *')}><Input maxLength={2000} value={form.nextAction} onChange={(event) => set('nextAction', event.target.value)} /></Field>
          <Field label={t('Data prossima azione *', 'Fecha de siguiente acción *')}><Input type="date" value={form.nextActionDate} onChange={(event) => set('nextActionDate', event.target.value)} /></Field>
          <Field label={t('Fonte', 'Fuente')}><Input maxLength={2000} value={form.source} onChange={(event) => set('source', event.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label={t('Note CRM', 'Notas CRM')}><Textarea maxLength={20000} rows={3} value={form.notes} onChange={(event) => set('notes', event.target.value)} /></Field></div>
        </div>
        {formError && <p className="text-sm text-destructive" role="alert" data-testid="text-agent-opportunity-error">{formError}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>{t('Annulla', 'Cancelar')}</Button>
          <Button onClick={save} disabled={pending} data-testid="button-save-agent-opportunity">
            {pending ? t('Salvataggio…', 'Guardando…') : opportunity ? t('Aggiorna nel CRM', 'Actualizar en CRM') : t('Salva nel CRM', 'Guardar en CRM')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
