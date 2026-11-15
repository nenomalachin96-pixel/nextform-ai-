import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import {
  getGetLeadInboxItemQueryKey,
  getGetAgentChatQueryKey,
  getListLeadInboxQueryKey,
  getListRecordsQueryKey,
  useCreateLeadOpportunity,
  useCreateOpportunityActivity,
  type IntegrationProvider,
  type LeadInboxItem,
  type LeadInboxOpportunityInput,
} from '@workspace/api-client-react';
import { ArrowUpRight, Check, CircleAlert } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useProposalRecovery } from '@/hooks/use-proposal-recovery';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/kit';
import { OutlookCalendarControls } from '@/components/outlook-calendar-controls';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';

export type ActivityDraft = {
  title: string;
  dueDate: string;
  priority: 'low' | 'normal' | 'high';
  description: string;
};

function emptyOpportunity(lead: LeadInboxItem): LeadInboxOpportunityInput {
  return {
    companyName: lead.companyName ?? '',
    contactName: lead.name,
    need: '',
    interestedService: '',
    estimatedValue: undefined,
    probability: 25,
    nextAction: '',
    nextActionDate: '',
    notes: '',
  };
}

const emptyActivity = (): ActivityDraft => ({
  title: '',
  dueDate: '',
  priority: 'normal',
  description: '',
});

function updateProposalBlock(
  content: string,
  type: 'OPPORTUNITY' | 'ACTIVITY',
  updates: Record<string, unknown>,
) {
  const tag = `NEXTFORM_${type}_DRAFT`;
  const pattern = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`);
  return content.replace(pattern, (_block, json: string) => {
    try {
      const parsed: unknown = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return _block;
      return `<${tag}>${JSON.stringify({ ...parsed, ...updates })}</${tag}>`;
    } catch {
      return _block;
    }
  });
}

function isProposalDismissed(content: string | undefined, type: 'OPPORTUNITY' | 'ACTIVITY') {
  if (!content) return false;
  const match = content.match(new RegExp(`<NEXTFORM_${type}_DRAFT>([\\s\\S]*?)<\\/NEXTFORM_${type}_DRAFT>`));
  if (!match?.[1]) return false;
  try {
    const value: unknown = JSON.parse(match[1]);
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
      (value as Record<string, unknown>).dismissed === true;
  } catch {
    return false;
  }
}

function updatedProposalContent(
  content: string,
  opportunity: LeadInboxOpportunityInput,
  activity: ActivityDraft,
  dismissed: { opportunity: boolean; activity: boolean },
) {
  return updateProposalBlock(
    updateProposalBlock(content, 'OPPORTUNITY', {
      companyName: opportunity.companyName,
      contact: opportunity.contactName ?? '',
      need: opportunity.need,
      service: opportunity.interestedService ?? '',
      estimatedValue: opportunity.estimatedValue,
      probability: opportunity.probability,
      nextAction: opportunity.nextAction,
      nextActionDate: opportunity.nextActionDate,
      notes: opportunity.notes ?? '',
      dismissed: dismissed.opportunity,
    }),
    'ACTIVITY',
    {
      title: activity.title,
      dueDate: activity.dueDate,
      priority: activity.priority,
      description: activity.description,
      dismissed: dismissed.activity,
    },
  );
}

function apiErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const value = error as { code?: unknown; message?: unknown; response?: { data?: { error?: unknown } } };
  const code = value.code ?? value.response?.data?.error;
  return typeof code === 'string' && /^[A-Z0-9_]{1,80}$/.test(code) ? code
    : typeof value.message === 'string' && /^[A-Z0-9_]{1,80}$/.test(value.message) ? value.message : '';
}

export function LeadApprovedNextSteps({
  lead,
  open,
  onOpenChange,
  calendarProvider,
  onLeadUpdated,
  initialOpportunity,
  initialActivity,
  proposalMessageId,
  proposalContent,
  agentId,
  showOpportunity = true,
  showActivity = true,
}: {
  lead: LeadInboxItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  calendarProvider?: IntegrationProvider;
  onLeadUpdated: (lead: LeadInboxItem) => void;
  initialOpportunity?: LeadInboxOpportunityInput;
  initialActivity?: ActivityDraft;
  proposalMessageId?: string;
  proposalContent?: string;
  agentId?: string;
  showOpportunity?: boolean;
  showActivity?: boolean;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const createOpportunity = useCreateLeadOpportunity();
  const createActivity = useCreateOpportunityActivity();
  const [opportunity, setOpportunity] = useState(() => ({ ...emptyOpportunity(lead), ...initialOpportunity }));
  const [opportunityState, setOpportunityState] = useState<'pending' | 'saved' | 'rejected' | 'existing'>(
    lead.opportunityId ? 'existing' : isProposalDismissed(proposalContent, 'OPPORTUNITY') ? 'rejected' : 'pending',
  );
  const [opportunityId, setOpportunityId] = useState(lead.opportunityId ?? '');
  const [opportunityError, setOpportunityError] = useState('');
  const [activity, setActivity] = useState<ActivityDraft>(() => ({ ...emptyActivity(), ...initialActivity }));
  const [activityState, setActivityState] = useState<'pending' | 'saved' | 'rejected'>(
    isProposalDismissed(proposalContent, 'ACTIVITY') ? 'rejected' : 'pending',
  );
  const [activityError, setActivityError] = useState('');
  const [savedActivity, setSavedActivity] = useState<{ id: string; title: string; description: string; dueDate: string } | null>(null);
  const [proposalSaveError, setProposalSaveError] = useState('');
  const opportunityRef = useRef(opportunity);
  const activityRef = useRef(activity);
  const opportunityDismissedRef = useRef(isProposalDismissed(proposalContent, 'OPPORTUNITY'));
  const activityDismissedRef = useRef(isProposalDismissed(proposalContent, 'ACTIVITY'));
  const applyProposalContent = (content: string) => {
    const block = (type: string): Record<string, unknown> => {
      try { return JSON.parse(content.match(new RegExp(`<NEXTFORM_${type}_DRAFT>([\\s\\S]*?)<\\/NEXTFORM_${type}_DRAFT>`))?.[1] ?? '{}'); }
      catch { return {}; }
    };
    const o = block('OPPORTUNITY');
    const a = block('ACTIVITY');
    const nextOpportunity = {
      ...emptyOpportunity(lead),
      companyName: typeof o.companyName === 'string' ? o.companyName : lead.companyName ?? '',
      contactName: typeof o.contact === 'string' ? o.contact : lead.name,
      need: typeof o.need === 'string' ? o.need : '',
      interestedService: typeof o.service === 'string' ? o.service : '',
      estimatedValue: typeof o.estimatedValue === 'number' ? o.estimatedValue : undefined,
      probability: typeof o.probability === 'number' ? o.probability : 25,
      nextAction: typeof o.nextAction === 'string' ? o.nextAction : '',
      nextActionDate: typeof o.nextActionDate === 'string' ? o.nextActionDate : '',
      notes: typeof o.notes === 'string' ? o.notes : '',
    };
    const nextActivity: ActivityDraft = {
      title: typeof a.title === 'string' ? a.title : '',
      dueDate: typeof a.dueDate === 'string' ? a.dueDate : '',
      priority: a.priority === 'low' || a.priority === 'high' ? a.priority : 'normal',
      description: typeof a.description === 'string' ? a.description : '',
    };
    opportunityRef.current = nextOpportunity; setOpportunity(nextOpportunity);
    activityRef.current = nextActivity; setActivity(nextActivity);
    opportunityDismissedRef.current = o.dismissed === true;
    activityDismissedRef.current = a.dismissed === true;
    setOpportunityState(lead.opportunityId ? 'existing' : o.dismissed === true ? 'rejected' : 'pending');
    setActivityState(a.dismissed === true ? 'rejected' : 'pending');
  };
  const recovery = useProposalRecovery({
    agentId, messageId: proposalMessageId, leadId: lead.id, serverContent: proposalContent,
    apply: applyProposalContent,
  });

  useEffect(() => {
    if (proposalContent && agentId && proposalMessageId) return;
    setOpportunity({ ...emptyOpportunity(lead), ...initialOpportunity });
    opportunityDismissedRef.current = isProposalDismissed(proposalContent, 'OPPORTUNITY');
    activityDismissedRef.current = isProposalDismissed(proposalContent, 'ACTIVITY');
    setOpportunityState(lead.opportunityId ? 'existing' : opportunityDismissedRef.current ? 'rejected' : 'pending');
    setOpportunityId(lead.opportunityId ?? '');
    setOpportunityError('');
    setActivity({ ...emptyActivity(), ...initialActivity });
    setActivityState(activityDismissedRef.current ? 'rejected' : 'pending');
    setActivityError('');
    setSavedActivity(null);
    opportunityRef.current = { ...emptyOpportunity(lead), ...initialOpportunity };
    activityRef.current = { ...emptyActivity(), ...initialActivity };
    setProposalSaveError('');
  }, [lead.id, agentId, proposalMessageId]);

  const persistPendingProposal = async () => {
    return recovery.persist();
  };

  const scheduleProposalSave = (nextOpportunity: LeadInboxOpportunityInput, nextActivity: ActivityDraft) => {
    if (!recovery.content() || !agentId || !proposalMessageId) return;
    recovery.change(updatedProposalContent(
      recovery.content(),
      nextOpportunity,
      nextActivity,
      {
        opportunity: opportunityDismissedRef.current,
        activity: activityDismissedRef.current,
      },
    ));
  };

  const setProposalDismissed = (type: 'OPPORTUNITY' | 'ACTIVITY', dismissed: boolean) => {
    if (type === 'OPPORTUNITY') {
      opportunityDismissedRef.current = dismissed;
      setOpportunityState(dismissed ? 'rejected' : 'pending');
    } else {
      activityDismissedRef.current = dismissed;
      setActivityState(dismissed ? 'rejected' : 'pending');
    }
    // Save only the selected proposal block in the existing assistant message.
    // In particular, don't add or rewrite a dismissed flag on its sibling.
    recovery.change(updateProposalBlock(recovery.content(), type, { dismissed }));
    void persistPendingProposal();
  };

  const changeOpportunity = (next: LeadInboxOpportunityInput) => {
    opportunityRef.current = next;
    setOpportunity(next);
    scheduleProposalSave(next, activityRef.current);
  };
  const changeActivity = (next: ActivityDraft) => {
    activityRef.current = next;
    setActivity(next);
    scheduleProposalSave(opportunityRef.current, next);
  };
  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true);
      return;
    }
    void (async () => {
      if (!recovery.pending() || await persistPendingProposal()) onOpenChange(false);
    })();
  };

  const missingOpportunityFields = [
    !opportunity.companyName.trim() ? t('azienda/titolo', 'empresa/título') : '',
    !opportunity.need.trim() ? t('esigenza', 'necesidad') : '',
    !opportunity.nextAction.trim() ? t('prossima azione', 'siguiente acción') : '',
    !opportunity.nextActionDate ? t('data prossima azione', 'fecha de siguiente acción') : '',
  ].filter(Boolean);
  const missingActivityFields = [
    !opportunityId ? t('opportunità collegata', 'oportunidad vinculada') : '',
    !activity.title.trim() ? t('titolo attività', 'título de actividad') : '',
    !activity.dueDate ? t('scadenza', 'fecha límite') : '',
  ].filter(Boolean);

  const saveOpportunity = async () => {
    if (missingOpportunityFields.length || createOpportunity.isPending || opportunityState !== 'pending') return;
    if (recovery.pending() && !await recovery.persist()) return;
    setOpportunityError('');
    createOpportunity.mutate({ leadId: lead.id, data: opportunity }, {
      onSuccess: (result) => {
        setOpportunityId(result.opportunity.id);
        setOpportunityState(result.alreadyLinked ? 'existing' : 'saved');
        onLeadUpdated(result.lead);
        void qc.invalidateQueries({ queryKey: getGetLeadInboxItemQueryKey(lead.id) });
        void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'opportunity' }) });
        toast({ title: result.alreadyLinked
          ? t('Opportunità già collegata', 'Oportunidad ya vinculada')
          : t('Opportunità creata e collegata al lead', 'Oportunidad creada y vinculada al lead') });
      },
      onError: (error) => {
        setOpportunityError(apiErrorCode(error) === 'DUPLICATE'
          ? t('Esiste già un’opportunità equivalente. Non è stata creata una copia.', 'Ya existe una oportunidad equivalente. No se creó una copia.')
          : t('Salvataggio non riuscito. I dati restano disponibili per riprovare.', 'No se pudo guardar. Los datos siguen disponibles para reintentar.'));
      },
    });
  };

  const saveActivity = async () => {
    if (!opportunityId || !activity.title.trim() || !activity.dueDate || createActivity.isPending || activityState !== 'pending') return;
    if (recovery.pending() && !await recovery.persist()) return;
    setActivityError('');
    createActivity.mutate({
      opportunityId,
      data: {
        type: 'follow_up',
        title: activity.title.trim(),
        description: activity.description.trim(),
        dueDate: activity.dueDate,
        priority: activity.priority,
        idempotencyKey: `lead-followup:${lead.id}`,
      },
    }, {
      onSuccess: (result) => {
        const saved = { id: result.id, title: result.title, description: result.description, dueDate: result.dueDate };
        setSavedActivity(saved);
        setActivityState('saved');
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'opportunity' }) });
        void qc.invalidateQueries({ queryKey: ['/api/activities'] });
        void qc.invalidateQueries({ queryKey: ['/api/opportunities', opportunityId, 'timeline'] });
        toast({ title: t('Attività di follow-up salvata', 'Actividad de seguimiento guardada') });
      },
      onError: (error) => {
        setActivityError(apiErrorCode(error) === 'DUPLICATE'
          ? t('Esiste già un’attività equivalente. Non è stata creata una copia.', 'Ya existe una actividad equivalente. No se creó una copia.')
          : t('Salvataggio non riuscito. I dati restano disponibili per riprovare.', 'No se pudo guardar. Los datos siguen disponibles para reintentar.'));
      },
    });
  };

  return <Dialog open={open} onOpenChange={handleOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl" data-testid="dialog-lead-approved-next-steps">
      <DialogHeader>
        <DialogTitle>{t('Lead approvato · prossimi passi', 'Lead aprobado · próximos pasos')}</DialogTitle>
        <DialogDescription>{t(
          'Le proposte sono indipendenti e modificabili. CRM e calendario cambiano solo dopo la rispettiva conferma.',
          'Las propuestas son independientes y editables. El CRM y el calendario solo cambian tras su confirmación correspondiente.',
        )}</DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        {showOpportunity && <section className="rounded-lg border border-border p-4" data-testid="proposal-linked-opportunity">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="font-semibold">{t('1. Opportunità collegata', '1. Oportunidad vinculada')}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{t('Valore e note restano vuoti se non presenti nel lead. I campi obbligatori mancanti sono indicati qui.', 'El importe y las notas quedan vacíos si no constan en el lead. Aquí se indican los campos obligatorios que faltan.')}</p>
            </div>
            {opportunityState === 'saved' && <span className="inline-flex items-center gap-1 rounded border border-primary/25 px-2 py-1 text-xs text-primary" data-testid="badge-opportunity-proposal-saved"><Check className="h-3.5 w-3.5" />{t('Salvata', 'Guardada')}</span>}
            {opportunityState === 'existing' && <span className="rounded border border-border px-2 py-1 text-xs text-muted-foreground">{t('Già collegata', 'Ya vinculada')}</span>}
            {opportunityState === 'pending' && <span className="rounded border border-border px-2 py-1 text-xs text-muted-foreground" data-testid="badge-opportunity-proposal-pending">{t('In attesa', 'Pendiente')}</span>}
            {opportunityState === 'rejected' && <>
              <span className="rounded border border-border px-2 py-1 text-xs text-muted-foreground" data-testid="badge-opportunity-proposal-dismissed">{t('Rifiutata', 'Rechazada')}</span>
              <Button type="button" size="sm" variant="outline" disabled={recovery.status === 'saving'}
                aria-busy={recovery.status === 'saving'} onClick={() => setProposalDismissed('OPPORTUNITY', false)}
                data-testid="button-restore-opportunity-proposal">{t('Ripristina proposta', 'Restablecer propuesta')}</Button>
            </>}
          </div>
          {(opportunityState === 'pending') ? <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label={t('Azienda / titolo opportunità *', 'Empresa / título de oportunidad *')}>
                <Input value={opportunity.companyName} onChange={(event) => changeOpportunity({ ...opportunity, companyName: event.target.value })} data-testid="input-approved-opportunity-title" />
              </Field>
              <Field label={t('Contatto', 'Contacto')}>
                <Input value={opportunity.contactName ?? ''} onChange={(event) => changeOpportunity({ ...opportunity, contactName: event.target.value })} data-testid="input-approved-opportunity-contact" />
              </Field>
              <div className="sm:col-span-2"><Field label={t('Esigenza / servizio *', 'Necesidad / servicio *')}>
                <Textarea rows={3} value={opportunity.need} onChange={(event) => changeOpportunity({ ...opportunity, need: event.target.value })} data-testid="input-approved-opportunity-need" />
              </Field></div>
              <Field label={t('Servizio interessato', 'Servicio de interés')}>
                <Input value={opportunity.interestedService ?? ''} onChange={(event) => changeOpportunity({ ...opportunity, interestedService: event.target.value })} data-testid="input-approved-opportunity-service" />
              </Field>
              <Field label={t('Importo stimato · facoltativo', 'Importe estimado · opcional')}>
                <Input type="number" min="0" step="0.01" value={opportunity.estimatedValue ?? ''} onChange={(event) => changeOpportunity({ ...opportunity, estimatedValue: event.target.value ? Number(event.target.value) : undefined })} data-testid="input-approved-opportunity-value" />
              </Field>
              <Field label={t('Prossima azione *', 'Siguiente acción *')}>
                <Input value={opportunity.nextAction} onChange={(event) => changeOpportunity({ ...opportunity, nextAction: event.target.value })} data-testid="input-approved-opportunity-next-action" />
              </Field>
              <Field label={t('Data prossima azione *', 'Fecha de siguiente acción *')}>
                <Input type="date" value={opportunity.nextActionDate} onChange={(event) => changeOpportunity({ ...opportunity, nextActionDate: event.target.value })} data-testid="input-approved-opportunity-next-date" />
              </Field>
              <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}>
                <Textarea rows={2} value={opportunity.notes ?? ''} onChange={(event) => changeOpportunity({ ...opportunity, notes: event.target.value })} data-testid="input-approved-opportunity-notes" />
              </Field></div>
            </div>
            {missingOpportunityFields.length > 0 && <p className="mt-3 flex items-start gap-2 text-xs text-amber-700" role="status" data-testid="approved-opportunity-missing">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{t('Da completare:', 'Falta completar:')} {missingOpportunityFields.join(', ')}.
            </p>}
            {opportunityError && <p className="mt-3 text-xs text-destructive" role="alert" data-testid="approved-opportunity-error">{opportunityError}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={createOpportunity.isPending || recovery.status === 'saving'}
                aria-busy={recovery.status === 'saving'} onClick={() => setProposalDismissed('OPPORTUNITY', true)}
                data-testid="button-reject-opportunity-proposal">{t('Rifiuta proposta', 'Rechazar propuesta')}</Button>
              <Button type="button" disabled={!!missingOpportunityFields.length || createOpportunity.isPending} aria-busy={createOpportunity.isPending} onClick={saveOpportunity} data-testid="button-accept-opportunity-proposal">
                {createOpportunity.isPending ? t('Salvataggio…', 'Guardando…') : t('Conferma e crea opportunità', 'Confirmar y crear oportunidad')}
              </Button>
            </div>
          </> : opportunityId ? <p className="mt-3 text-sm">
            <Link className="inline-flex items-center gap-1 text-primary underline" href={`/opportunities?open=${encodeURIComponent(opportunityId)}`} data-testid="link-approved-opportunity">
              {t('Apri opportunità collegata', 'Abrir oportunidad vinculada')} <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </p> : null}
        </section>}

        {showActivity && <section className="rounded-lg border border-border p-4" data-testid="proposal-follow-up-activity">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h3 className="font-semibold">{t('2. Attività di follow-up', '2. Actividad de seguimiento')}</h3>
              <p className="mt-1 text-xs text-muted-foreground">{t('Il titolo e la scadenza non vengono indovinati. L’attività richiede un’opportunità collegata.', 'No se inventan el título ni la fecha. La actividad requiere una oportunidad vinculada.')}</p>
            </div>
            {activityState === 'saved' && <span className="inline-flex items-center gap-1 rounded border border-primary/25 px-2 py-1 text-xs text-primary" data-testid="badge-follow-up-saved"><Check className="h-3.5 w-3.5" />{t('Salvata', 'Guardada')}</span>}
            {activityState === 'pending' && <span className="rounded border border-border px-2 py-1 text-xs text-muted-foreground" data-testid="badge-follow-up-pending">{t('In attesa', 'Pendiente')}</span>}
            {activityState === 'rejected' && <>
              <span className="rounded border border-border px-2 py-1 text-xs text-muted-foreground" data-testid="badge-follow-up-dismissed">{t('Rifiutata', 'Rechazada')}</span>
              <Button type="button" size="sm" variant="outline" disabled={recovery.status === 'saving'}
                aria-busy={recovery.status === 'saving'} onClick={() => setProposalDismissed('ACTIVITY', false)}
                data-testid="button-restore-activity-proposal">{t('Ripristina proposta', 'Restablecer propuesta')}</Button>
            </>}
          </div>
          {activityState === 'pending' ? <>
            {!opportunityId && <p className="mt-3 text-xs text-muted-foreground" role="status" data-testid="activity-needs-opportunity">
              {t('Prima collega un’opportunità oppure rifiuta questa proposta. Nessuna attività è stata creata.', 'Primero vincula una oportunidad o rechaza esta propuesta. No se creó ninguna actividad.')}
            </p>}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label={t('Titolo attività *', 'Título de actividad *')}>
                <Input value={activity.title} onChange={(event) => changeActivity({ ...activity, title: event.target.value })} placeholder={t('Inserisci un titolo', 'Escribe un título')} data-testid="input-approved-activity-title" />
              </Field></div>
              <Field label={t('Scadenza *', 'Fecha límite *')}>
                <Input type="date" value={activity.dueDate} onChange={(event) => changeActivity({ ...activity, dueDate: event.target.value })} data-testid="input-approved-activity-date" />
              </Field>
              <Field label={t('Priorità', 'Prioridad')}>
                <Select value={activity.priority} onValueChange={(value) => changeActivity({ ...activity, priority: value as ActivityDraft['priority'] })}>
                  <SelectTrigger data-testid="select-approved-activity-priority"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">{t('Bassa', 'Baja')}</SelectItem>
                    <SelectItem value="normal">{t('Normale · predefinita', 'Normal · predeterminada')}</SelectItem>
                    <SelectItem value="high">{t('Alta', 'Alta')}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}>
                <Textarea rows={2} value={activity.description} onChange={(event) => changeActivity({ ...activity, description: event.target.value })} data-testid="input-approved-activity-notes" />
              </Field></div>
            </div>
            {missingActivityFields.length > 0 && <p className="mt-3 flex items-start gap-2 text-xs text-amber-700" role="status" data-testid="approved-activity-missing">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />{t('Da completare:', 'Falta completar:')} {missingActivityFields.join(', ')}.
            </p>}
            {activityError && <p className="mt-3 text-xs text-destructive" role="alert" data-testid="approved-activity-error">{activityError}</p>}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={createActivity.isPending || recovery.status === 'saving'}
                aria-busy={recovery.status === 'saving'} onClick={() => setProposalDismissed('ACTIVITY', true)}
                data-testid="button-reject-activity-proposal">{t('Rifiuta proposta', 'Rechazar propuesta')}</Button>
              <Button type="button" disabled={missingActivityFields.length > 0 || createActivity.isPending} aria-busy={createActivity.isPending} onClick={saveActivity} data-testid="button-accept-activity-proposal">
                {createActivity.isPending ? t('Salvataggio…', 'Guardando…') : t('Conferma e salva attività', 'Confirmar y guardar actividad')}
              </Button>
            </div>
          </> : savedActivity ? <div className="mt-3 space-y-3">
            <p className="text-sm" data-testid="saved-follow-up-activity">{savedActivity.title} · {savedActivity.dueDate}</p>
            {opportunityId && <Link className="text-xs text-primary underline" href={`/opportunities?open=${encodeURIComponent(opportunityId)}`} data-testid="link-follow-up-opportunity">
              {t('Vedi attività nell’opportunità', 'Ver actividad en la oportunidad')}
            </Link>}
            {calendarProvider && <OutlookCalendarControls
              provider={calendarProvider}
              offerOnly
              prefill={{ subject: savedActivity.title, description: savedActivity.description }}
              onEventCreated={() => setSavedActivity(null)}
            />}
            {calendarProvider && calendarProvider.status !== 'connected' &&
              <Link className="text-xs text-primary underline" href="/connections?integration=outlook_calendar" data-testid="link-connect-calendar-for-follow-up">
                {t('Apri Connessioni per verificare Outlook Calendar', 'Abre Conexiones para verificar Outlook Calendar')}
              </Link>}
            {!calendarProvider && <p className="text-xs text-muted-foreground" role="status">
              {t('Stato di Outlook Calendar non disponibile. Controllalo in Connessioni prima di creare un evento.', 'Estado de Outlook Calendar no disponible. Compruébalo en Conexiones antes de crear un evento.')}
            </p>}
          </div> : null}
        </section>}
      </div>
      {recovery.storageError && <p role="alert" className="text-xs text-destructive" data-testid="text-proposal-storage-error">
        {t('Recupero locale non disponibile. Non aggiornare o chiudere la pagina finché il salvataggio non è confermato.',
          'Recuperación local no disponible. No actualices ni cierres la página hasta que se confirme el guardado.')}
      </p>}
      {(recovery.status === 'local' || recovery.status === 'saving') && <p role="status" className="text-xs text-muted-foreground" data-testid="text-proposal-local-draft">
        {recovery.status === 'saving'
          ? t('Sincronizzazione in corso…', 'Sincronizando…')
          : t('Bozza locale non sincronizzata. Rivedi e riprova il salvataggio.', 'Borrador local sin sincronizar. Revisa y reintenta el guardado.')}
      </p>}
      {recovery.status === 'conflict' && <div role="alert" className="space-y-2" data-testid="text-proposal-conflict">
        <p className="text-xs">{t(
          'La proposta salvata è cambiata. La bozza locale è conservata: scegli quale versione usare.',
          'La propuesta guardada ha cambiado. El borrador local se conserva: elige qué versión usar.',
        )}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" data-testid="button-proposal-use-server"
            onClick={() => { void recovery.choose('server').catch(() => setProposalSaveError(t('Impossibile caricare la versione salvata.', 'No se pudo cargar la versión guardada.'))); }}>
            {t('Mostra versione salvata', 'Mostrar versión guardada')}
          </Button>
          <Button type="button" size="sm" data-testid="button-proposal-use-local"
            onClick={() => { void recovery.choose('local').catch(() => setProposalSaveError(t('Impossibile verificare la versione salvata.', 'No se pudo comprobar la versión guardada.'))); }}>
            {t('Sostituisci con bozza locale', 'Sustituir por borrador local')}
          </Button>
        </div>
      </div>}
      {recovery.alternatives.length > 0 && <label className="text-xs">
        {t('Altre bozze locali conservate', 'Otros borradores locales conservados')}
        <select className="ml-2 max-w-full rounded border bg-background p-1" value="" data-testid="select-proposal-recovery"
          onChange={e => { const d = recovery.alternatives.find(d => d.id === e.target.value); if (d) recovery.restore(d); }}>
          <option value="">{t('Scegli bozza', 'Elegir borrador')}</option>
          {recovery.alternatives.map(d => <option key={d.id} value={d.id}>{new Date(d.updatedAt).toLocaleString()}</option>)}
        </select>
      </label>}
      {(proposalSaveError || recovery.status === 'error' || recovery.status === 'local' || recovery.status === 'saving') && <div className="flex flex-wrap items-center justify-between gap-3" role="alert" data-testid="text-agent-proposal-save-error">
        <p className="text-xs text-destructive">{proposalSaveError || t('Bozza non sincronizzata. Le modifiche sono conservate; riprova.', 'Borrador sin sincronizar. Los cambios se conservan; vuelve a intentarlo.')}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={recovery.status === 'saving'}
          aria-busy={recovery.status === 'saving'}
          onClick={() => { void persistPendingProposal(); }}
          data-testid="button-retry-agent-proposal-save"
        >
          {recovery.status === 'saving'
            ? t('Nuovo tentativo…', 'Reintentando…')
            : t('Riprova salvataggio', 'Reintentar guardado')}
        </Button>
      </div>}
    </DialogContent>
  </Dialog>;
}
