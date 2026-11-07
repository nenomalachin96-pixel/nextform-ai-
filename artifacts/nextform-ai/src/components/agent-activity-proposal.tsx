import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, CalendarClock } from 'lucide-react';
import {
  getGetOpportunityTimelineQueryKey,
  getListActivitiesQueryKey,
  getListRecordsQueryKey,
  useCreateOpportunityActivity,
  useListActivities,
  useListRecords,
  useUpdateActivity,
  type Activity,
  type ActivityUpdate,
  type ActivityInput,
  type WorkRecord,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { localDateText } from '@/lib/opportunity-automation';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';
import { toast } from '@/hooks/use-toast';
import { resolveAgentActivityOpportunityId } from '@/lib/agent-crm-drafts';
import type { AgentActivityDraft } from '@/lib/agent-crm-drafts';

const typeValues: ActivityInput['type'][] = ['follow_up', 'call', 'email', 'meeting', 'message', 'note'];

export function AgentActivityProposal({ draft, linkedOpportunity, clientId }: {
  draft: AgentActivityDraft;
  linkedOpportunity?: WorkRecord;
  clientId?: string;
}) {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const [, setLocation] = useLocation();
  const create = useCreateOpportunityActivity();
  const update = useUpdateActivity();
  const updating = draft.mode === 'update';
  const submitting = useRef(false);
  const [activityId, setActivityId] = useState(draft.activityId ?? '');
  const [opportunityId, setOpportunityId] = useState(draft.opportunityId ?? linkedOpportunity?.id ?? '');
  const [title, setTitle] = useState(draft.title);
  const [type, setType] = useState<ActivityInput['type']>(draft.type);
  const [dueDate, setDueDate] = useState(draft.dueDate || localDateText());
  const [description, setDescription] = useState(draft.description ?? '');
  const [priority, setPriority] = useState<NonNullable<ActivityInput['priority']>>(draft.priority ?? 'normal');
  const [status, setStatus] = useState<NonNullable<ActivityInput['status']>>(draft.status ?? 'open');
  const [error, setError] = useState('');
  const [duplicateId, setDuplicateId] = useState('');
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const params = { kind: 'opportunity' as const };
  const opportunities = useListRecords(params, {
    query: { enabled: signedIn && !linkedOpportunity, queryKey: getListRecordsQueryKey(params) },
  });
  const activityQuery = useListActivities(
    { opportunityId: linkedOpportunity?.id },
    { query: { enabled: updating && !!linkedOpportunity?.id } },
  );
  const selectedActivity = activityQuery.data?.find((activity) => activity.id === activityId);
  const candidates = useMemo(() => (opportunities.data ?? []).filter((record) =>
    record.kind === 'opportunity' && (!clientId || record.clientId === clientId),
  ), [opportunities.data, clientId]);
  const targetOpportunityAvailable = !!linkedOpportunity || candidates.some((opportunity) => opportunity.id === opportunityId);

  useEffect(() => {
    if (linkedOpportunity) setOpportunityId(linkedOpportunity.id);
    else if (draft.opportunityId && !opportunityId) setOpportunityId(draft.opportunityId);
    else if (clientId && candidates.length === 1 && !opportunityId) setOpportunityId(candidates[0]!.id);
  }, [linkedOpportunity?.id, draft.opportunityId, clientId, candidates, opportunityId]);

  useEffect(() => {
    if (!selectedActivity) return;
    setTitle(selectedActivity.title);
    setType(selectedActivity.type);
    setDueDate(selectedActivity.dueDate);
    setDescription(selectedActivity.description);
    setPriority(selectedActivity.priority);
    setStatus(selectedActivity.status);
    for (const key of draft.changedFields ?? []) {
      if (key === 'title' && draft.title) setTitle(draft.title);
      if (key === 'type') setType(draft.type);
      if (key === 'dueDate' && draft.dueDate) setDueDate(draft.dueDate);
      if (key === 'description') setDescription(draft.description ?? '');
      if (key === 'priority') setPriority(draft.priority ?? 'normal');
      if (key === 'status' && draft.status) setStatus(draft.status);
    }
  }, [selectedActivity?.id]);

  const typeLabels: Record<ActivityInput['type'], string> = {
    call: t('Chiamata', 'Llamada'),
    email: 'Email',
    meeting: t('Riunione', 'Reunión'),
    message: t('Messaggio', 'Mensaje'),
    note: t('Nota', 'Nota'),
    follow_up: t('Follow-up', 'Seguimiento'),
  };

  const save = () => {
    if (submitting.current || create.isPending || update.isPending || saved) return;
    setError('');
    setDuplicateId('');
    if (updating && !selectedActivity) {
      setError(t('Attività non trovata nell’opportunità collegata.', 'No se encontró la actividad en la oportunidad vinculada.'));
      return;
    }
    const targetOpportunityId = resolveAgentActivityOpportunityId(linkedOpportunity?.id, opportunityId);
    if (!targetOpportunityId) {
      setError(t('Seleziona l’opportunità da collegare.', 'Selecciona la oportunidad que quieres vincular.'));
      return;
    }
    if (!title.trim()) {
      setError(t('Inserisci il titolo dell’attività.', 'Introduce el título de la actividad.'));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T00:00:00`))) {
      setError(t('Inserisci una scadenza valida.', 'Introduce una fecha de vencimiento válida.'));
      return;
    }
    submitting.current = true;
    if (updating && selectedActivity) {
      const data: ActivityUpdate = {
        type,
        title: title.trim(),
        description: description.trim(),
        dueDate,
        status,
        priority,
      };
      update.mutate({ activityId: selectedActivity.id, data }, {
        onSuccess: (activity) => {
          setSaved({ id: activity.id, title: activity.title });
          void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
          void queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(targetOpportunityId) });
          invalidate();
          toast({ title: t('Attività aggiornata', 'Actividad actualizada') });
        },
        onError: () => {
          submitting.current = false;
          setError(t('Aggiornamento non riuscito. I dati sono conservati; puoi riprovare.', 'No se pudo actualizar. Los datos se conservaron; puedes volver a intentarlo.'));
        },
      });
      return;
    }
    create.mutate({
      opportunityId: targetOpportunityId,
      data: {
        type,
        title: title.trim(),
        description: description.trim(),
        dueDate,
        status: 'open',
        priority,
      },
    }, {
      onSuccess: (activity) => {
        setSaved({ id: activity.id, title: activity.title });
        void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(targetOpportunityId) });
        invalidate();
        toast({ title: t('Attività creata', 'Actividad creada') });
      },
      onError: (cause) => {
        submitting.current = false;
        const existingId = duplicateRecordIdFromError(cause);
        if (existingId) {
          setDuplicateId(existingId);
          setError(t('Attività equivalente già presente per questa opportunità.', 'Ya existe una actividad equivalente para esta oportunidad.'));
        } else {
          setError(t('Salvataggio non riuscito. I dati sono conservati; puoi riprovare.', 'No se pudo guardar. Los datos se conservaron; puedes volver a intentarlo.'));
        }
      },
    });
  };

  return (
    <section className="mt-3 rounded-md border border-primary/30 bg-primary/[.04] p-3" data-testid="card-agent-activity-preview">
      <div className="mb-3 flex items-center gap-2">
        <CalendarClock className="h-4 w-4 shrink-0 text-primary" />
        <h3 className="text-xs font-semibold uppercase tracking-wider">{updating ? t('Anteprima aggiornamento attività', 'Vista previa de actualización de actividad') : t('Anteprima attività', 'Vista previa de actividad')}</h3>
        <span
          className={`ml-auto rounded border px-2 py-0.5 text-[10px] ${
            saved
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-border text-muted-foreground'
          }`}
          data-testid="badge-agent-activity-status"
          aria-live="polite"
        >
          {saved ? t('Salvata', 'Guardada') : t('Da confermare', 'Pendiente de confirmar')}
        </span>
      </div>
      {!saved ? <>
        {updating && <div className="mb-3">
          <Field label={t('Attività da aggiornare', 'Actividad que se actualizará')}>
            <select value={activityId} onChange={(event) => setActivityId(event.target.value)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              disabled={activityQuery.isLoading || activityQuery.isError} data-testid="select-agent-activity-target">
              <option value="">{t('Seleziona attività', 'Selecciona una actividad')}</option>
              {(activityQuery.data ?? []).map((activity) => <option key={activity.id} value={activity.id}>{activity.title} · {activity.dueDate}</option>)}
            </select>
          </Field>
          {activityQuery.isError && <p className="mt-1 text-xs text-destructive" role="alert">{t('Impossibile caricare le attività. Riprova.', 'No se pudieron cargar las actividades. Inténtalo de nuevo.')}</p>}
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label={t('Opportunità', 'Oportunidad')}>
            {linkedOpportunity
              ? <Input value={linkedOpportunity.title} readOnly data-testid="input-agent-activity-opportunity" />
              : <select value={opportunityId} onChange={(event) => setOpportunityId(event.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
                  disabled={opportunities.isLoading || opportunities.isError} data-testid="select-agent-activity-opportunity">
                  <option value="">{t('Seleziona opportunità', 'Selecciona oportunidad')}</option>
                  {candidates.map((opportunity) => <option key={opportunity.id} value={opportunity.id}>{opportunity.title}</option>)}
                </select>}
          </Field>
          {opportunities.isError && <p className="mt-1 text-xs text-destructive" role="alert">{t('Impossibile caricare le opportunità. Riprova.', 'No se pudieron cargar las oportunidades. Inténtalo de nuevo.')}</p>}
          {!linkedOpportunity && !opportunities.isLoading && !opportunities.isError && candidates.length === 0 && <p className="mt-1 text-xs text-muted-foreground">{t('Non ci sono opportunità collegabili.', 'No hay oportunidades para vincular.')}</p>}
        </div>
        <Field label={t('Titolo', 'Título')}><Input maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} data-testid="input-agent-activity-title" /></Field>
        <Field label={t('Tipo', 'Tipo')}>
          <select value={type} onChange={(event) => setType(event.target.value as ActivityInput['type'])}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-activity-type">
            {typeValues.map((value) => <option key={value} value={value}>{typeLabels[value]}</option>)}
          </select>
        </Field>
        <Field label={t('Scadenza', 'Vencimiento')}><Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} data-testid="input-agent-activity-due-date" /></Field>
        <Field label={t('Priorità', 'Prioridad')}>
          <select value={priority} onChange={(event) => setPriority(event.target.value as NonNullable<ActivityInput['priority']>)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-activity-priority">
            <option value="low">{t('Bassa', 'Baja')}</option><option value="normal">{t('Normale', 'Normal')}</option><option value="high">{t('Alta', 'Alta')}</option>
          </select>
        </Field>
        {updating && <Field label={t('Stato', 'Estado')}>
          <select value={status} onChange={(event) => setStatus(event.target.value as NonNullable<ActivityInput['status']>)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-activity-status">
            <option value="open">{t('Aperta', 'Abierta')}</option>
            <option value="completed">{t('Completata', 'Completada')}</option>
          </select>
        </Field>}
        <div className="sm:col-span-2"><Field label={t('Descrizione', 'Descripción')}>
          <Textarea rows={2} maxLength={10000} value={description} onChange={(event) => setDescription(event.target.value)} data-testid="input-agent-activity-description" />
        </Field></div>
        </div>
      </> : (
        <div className="flex flex-wrap items-center gap-2" role="status">
          <span className="text-xs text-primary" data-testid="text-agent-activity-saved">{t('Attività salvata', 'Actividad guardada')}: {saved.title}</span>
          <Button size="sm" variant="outline" onClick={() => setLocation(`/opportunities?open=${encodeURIComponent(resolveAgentActivityOpportunityId(linkedOpportunity?.id, opportunityId))}`)} data-testid="button-open-agent-activity-opportunity">
            {t('Apri opportunità', 'Abrir oportunidad')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-agent-activity-error">{error}</p>}
      {duplicateId && <Button size="sm" variant="outline" className="mt-2" onClick={() => setLocation(`/opportunities?open=${encodeURIComponent(resolveAgentActivityOpportunityId(linkedOpportunity?.id, opportunityId))}`)} data-testid="button-open-agent-activity-duplicate">
        {t('Apri opportunità collegata', 'Abrir oportunidad vinculada')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
      </Button>}
      {!saved && !duplicateId && <Button size="sm" className="mt-3" onClick={save}
        disabled={!opportunityId || !targetOpportunityAvailable || !title.trim() || create.isPending || update.isPending || opportunities.isLoading || opportunities.isError || (updating && (activityQuery.isLoading || !selectedActivity))}
        data-testid="button-save-agent-activity">
        {create.isPending || update.isPending ? t('Salvataggio…', 'Guardando…') : error && !duplicateId ? t('Riprova', 'Reintentar') : updating ? t('Conferma aggiornamento', 'Confirmar actualización') : t('Salva attività', 'Guardar actividad')}
      </Button>}
    </section>
  );
}
