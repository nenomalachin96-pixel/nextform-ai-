import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Clock3, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  getGetOpportunityTimelineQueryKey, getGetSummaryQueryKey, getListActivitiesQueryKey,
  useDeleteActivity, useGetOpportunityTimeline, useListActivities, useUpdateActivity,
  type ActivityInput, type ActivityListItem, type ActivityUpdate, type OpportunityTimelineEntry,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ActivityEditor } from '@/components/activity-editor';
import { ActivityDeleteConfirmation } from '@/components/activity-delete-confirmation';
import { EmptyBlock, ErrorBlock, LoadingRows } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { openQuickAction } from '@/components/quick-action-center';
import { safeRequestDiagnostic } from '@/lib/safe-request-diagnostic';

const stageNames: Record<string, [string, string]> = {
  new: ['Nuova', 'Nueva'], qualified: ['Qualificata', 'Cualificada'], contact_due: ['Contatto da fare', 'Contacto pendiente'],
  conversation: ['In dialogo', 'En diálogo'], proposal_sent: ['Proposta inviata', 'Propuesta enviada'],
  negotiation: ['Negoziazione', 'Negociación'], won: ['Vinta', 'Ganada'], lost: ['Persa', 'Perdida'],
};
const typeNames: Record<string, [string, string]> = {
  call: ['Chiamata', 'Llamada'], email: ['Email', 'Email'], meeting: ['Riunione', 'Reunión'],
  message: ['Messaggio', 'Mensaje'], note: ['Nota', 'Nota'], follow_up: ['Promemoria', 'Seguimiento'],
};
function dueTone(date: string | null | undefined, status: string | null | undefined) {
  if (!date || status !== 'open') return '';
  const today = new Date().toISOString().slice(0, 10);
  const end = new Date(); end.setDate(end.getDate() + 7);
  if (date.slice(0, 10) < today) return 'border-l-2 border-l-destructive bg-destructive/[.035]';
  if (date.slice(0, 10) <= end.toISOString().slice(0, 10)) return 'border-l-2 border-l-amber-400';
  return '';
}

function apiStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  return typeof error.status === 'number' ? error.status : undefined;
}

export function OpportunityActivityTimeline({ opportunityId, opportunityName }: { opportunityId: string; opportunityName: string }) {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityListItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ActivityListItem | null>(null);
  const timeline = useGetOpportunityTimeline(opportunityId, { query: { enabled: signedIn && !!opportunityId, queryKey: getGetOpportunityTimelineQueryKey(opportunityId) } });
  const activityList = useListActivities({ opportunityId }, { query: { enabled: signedIn && !!opportunityId, queryKey: getListActivitiesQueryKey({ opportunityId }) } });
  const update = useUpdateActivity();
  const remove = useDeleteActivity();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(opportunityId) });
    qc.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
    qc.invalidateQueries({ queryKey: getListActivitiesQueryKey({ opportunityId }) });
    qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
  };
  const deleteSelected = () => {
    const target = deleteTarget;
    if (!target || remove.isPending) return;
    remove.mutate({ activityId: target.id }, {
      onSuccess: () => {
        refresh();
        setDeleteTarget(null);
        if (editing?.id === target.id) { setEditorOpen(false); setEditing(null); }
        toast({ title: t('Attività eliminata', 'Actividad eliminada') });
      },
      onError: (error) => {
        refresh();
        if (apiStatus(error) === 404) {
          setDeleteTarget(null);
          if (editing?.id === target.id) { setEditorOpen(false); setEditing(null); }
          toast({ title: t('Attività già eliminata o non più disponibile', 'La actividad ya se eliminó o ya no está disponible') });
          return;
        }
        toast({ variant: 'destructive', title: t('Eliminazione non riuscita. Riprova.', 'No se pudo eliminar. Inténtalo de nuevo.') });
      },
    });
  };
  const save = (values: ActivityInput | ActivityUpdate) => {
    if (editing) {
      update.mutate({ activityId: editing.id, data: values as ActivityUpdate }, {
        onSuccess: () => { refresh(); setEditorOpen(false); setEditing(null); toast({ title: t('Attività aggiornata', 'Actividad actualizada') }); },
        onError: () => toast({ variant: 'destructive', title: t('Salvataggio non riuscito', 'No se pudo guardar') }),
      });
    }
  };
  const setComplete = (entry: OpportunityTimelineEntry) => {
    const found = activityList.data?.find((a) => a.id === entry.id);
    if (!found) return;
    update.mutate({ activityId: found.id, data: { type: found.type, title: found.title, description: found.description, dueDate: found.dueDate.slice(0, 10), status: 'completed', priority: found.priority } }, {
      onSuccess: refresh, onError: () => toast({ variant: 'destructive', title: t('Aggiornamento non riuscito', 'No se pudo actualizar') }),
    });
  };
  const edit = (id: string) => {
    const found = activityList.data?.find((item) => item.id === id);
    if (found) { setEditing(found); setEditorOpen(true); }
  };
  const fmt = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return <section className="mt-5 border-t border-border pt-4" data-testid={`timeline-opportunity-${opportunityId}`}>
    <div className="mb-3 flex items-center justify-between gap-3">
      <div><p className="kicker">{t('Registro commerciale', 'Registro comercial')}</p><h3 className="mt-1 text-base font-semibold">{t('Attività e fasi', 'Actividad y etapas')}</h3></div>
      <Button size="sm" onClick={() => openQuickAction('activity', { opportunityId })} data-testid={`button-add-activity-${opportunityId}`}><Plus className="mr-1.5 h-4 w-4" />{t('Aggiungi attività', 'Añadir actividad')}</Button>
    </div>
    {timeline.isLoading ? <LoadingRows n={3} /> : timeline.isError ? <ErrorBlock
      message={t('Impossibile caricare la cronologia.', 'No se pudo cargar la cronología.')}
      onRetry={() => timeline.refetch()}
      diagnostic={safeRequestDiagnostic(timeline.error, {
        method: 'GET',
        path: '/api/opportunities/{id}/timeline',
        sessionAuthenticated: signedIn,
      })}
    /> :
      !timeline.data?.length ? <EmptyBlock title={t('Nessuna attività registrata', 'No hay actividad registrada')} desc={t('I cambi di fase e i prossimi contatti appariranno qui.', 'Los cambios de etapa y próximos contactos aparecerán aquí.')} /> :
        <ol className="relative ml-2 space-y-0 border-l border-border pl-5" data-testid={`list-timeline-${opportunityId}`}>
          {timeline.data.map((entry) => <li key={entry.id} className="relative pb-3 last:pb-0" data-testid={`timeline-entry-${entry.id}`}>
            <span className={`absolute -left-[25px] top-2 h-2.5 w-2.5 rounded-full border-2 ${entry.entryType === 'activity' ? 'border-primary bg-primary/20' : 'border-muted-foreground/50 bg-background'}`} />
            <article className={`rounded-md border border-border bg-card/60 p-3 ${dueTone(entry.dueDate, entry.status)}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{entry.entryType === 'stage_change'
                    ? <>{entry.fromStage ? t(...(stageNames[entry.fromStage] ?? [entry.fromStage, entry.fromStage])) : t('Creata', 'Creada')} <span className="px-1 text-muted-foreground">→</span>{entry.toStage ? t(...(stageNames[entry.toStage] ?? [entry.toStage, entry.toStage])) : '—'}</>
                    : entry.title}</p>
                  {entry.entryType === 'activity' && <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span>{entry.activityType ? t(...(typeNames[entry.activityType] ?? [entry.activityType, entry.activityType])) : ''}</span>
                    {entry.dueDate && <span className={dueTone(entry.dueDate, entry.status).includes('destructive') ? 'font-medium text-destructive' : ''}><Clock3 className="mr-1 inline h-3 w-3" />{new Date(`${entry.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)}</span>}
                    {entry.priority && <span>{entry.priority === 'high' ? t('Priorità alta', 'Prioridad alta') : entry.priority === 'low' ? t('Priorità bassa', 'Prioridad baja') : t('Priorità normale', 'Prioridad normal')}</span>}
                    {entry.status && <span>{entry.status === 'completed' ? t('Completata', 'Completada') : t('Aperta', 'Abierta')}</span>}
                  </div>}
                  {entry.description && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{entry.description}</p>}
                </div>
                {entry.entryType === 'activity' && <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  {entry.status === 'open' && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setComplete(entry)} aria-label={t('Completa attività', 'Completar actividad')} data-testid={`button-complete-activity-${entry.id}`}><Check className="h-3.5 w-3.5" /></Button>}
                  <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => edit(entry.id)} aria-label={t('Modifica attività', 'Editar actividad')} data-testid={`button-edit-activity-${entry.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-destructive hover:text-destructive" onClick={() => {
                    const found = activityList.data?.find((item) => item.id === entry.id);
                    if (found) setDeleteTarget(found);
                  }} disabled={remove.isPending} aria-label={t(`Elimina attività ${entry.title ?? ''}`, `Eliminar actividad ${entry.title ?? ''}`)} data-testid={`button-delete-timeline-activity-${entry.id}`}>
                    <Trash2 className="mr-1 h-3.5 w-3.5" /><span>{t('Elimina', 'Eliminar')}</span>
                  </Button>
                </div>}
              </div>
              <p className="mt-2 font-mono text-[10px] text-muted-foreground">{fmt(entry.occurredAt)}</p>
            </article>
          </li>)}
        </ol>}
    <ActivityEditor open={editorOpen} onOpenChange={(v) => { setEditorOpen(v); if (!v) setEditing(null); }} activity={editing}
      onDelete={() => editing && setDeleteTarget(editing)} onSave={save} pending={update.isPending || remove.isPending} opportunityName={opportunityName} />
    <ActivityDeleteConfirmation activity={deleteTarget} open={!!deleteTarget} pending={remove.isPending}
      onOpenChange={(open) => { if (!open && !remove.isPending) setDeleteTarget(null); }}
      onConfirm={deleteSelected} />
  </section>;
}
