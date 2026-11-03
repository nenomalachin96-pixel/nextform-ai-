import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  getGetOpportunityTimelineQueryKey, getGetSummaryQueryKey, getListActivitiesQueryKey, getListRecordsQueryKey, useCreateOpportunityActivity,
  useDeleteActivity, useListActivities, useListRecords, useUpdateActivity, type ActivityInput, type ActivityListItem, type ActivityUpdate,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ActivityEditor } from '@/components/activity-editor';
import { ActivityDeleteConfirmation } from '@/components/activity-delete-confirmation';
import { EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { openQuickAction } from '@/components/quick-action-center';
import { PaginationControls } from '@/components/pagination-controls';

function apiStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('status' in error)) return undefined;
  return typeof error.status === 'number' ? error.status : undefined;
}

const activityType: Record<string, [string, string]> = {
  call: ['Chiamata', 'Llamada'], email: ['Email', 'Email'], meeting: ['Riunione', 'Reunión'],
  message: ['Messaggio', 'Mensaje'], note: ['Nota', 'Nota'], follow_up: ['Promemoria', 'Seguimiento'],
};

export default function Activities() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [dueFrom, setDueFrom] = useState('');
  const [dueTo, setDueTo] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const [chosenOpportunity, setChosenOpportunity] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [editing, setEditing] = useState<ActivityListItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ActivityListItem | null>(null);
  const params = useMemo(() => ({
    ...(status ? { status: status as 'open' | 'completed' } : {}),
    ...(priority ? { priority: priority as 'low' | 'normal' | 'high' } : {}),
    ...(dueFrom ? { dueFrom } : {}), ...(dueTo ? { dueTo } : {}), ...(opportunityId ? { opportunityId } : {}),
    limit: pageSize + 1,
    offset: page * pageSize,
  }), [status, priority, dueFrom, dueTo, opportunityId, page]);
  const activities = useListActivities(params, { query: { enabled: signedIn, queryKey: getListActivitiesQueryKey(params) } });
  const pageRows = (activities.data ?? []).slice(0, pageSize);
  const hasNext = (activities.data?.length ?? 0) > pageSize;
  useEffect(() => { setPage(0); }, [status, priority, dueFrom, dueTo, opportunityId]);
  const oppParams = { kind: 'opportunity' as const };
  const opportunities = useListRecords(oppParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(oppParams) } });
  const create = useCreateOpportunityActivity();
  const update = useUpdateActivity();
  const remove = useDeleteActivity();
  const refresh = (linkedId?: string) => {
    qc.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
    qc.invalidateQueries({ queryKey: getListActivitiesQueryKey(params) });
    qc.invalidateQueries({ queryKey: getListRecordsQueryKey(oppParams) });
    qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
    if (linkedId) qc.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(linkedId) });
  };
  const deleteSelected = () => {
    const target = deleteTarget;
    if (!target || remove.isPending) return;
    remove.mutate({ activityId: target.id }, {
      onSuccess: () => {
        refresh(target.opportunityId);
        setDeleteTarget(null);
        if (editing?.id === target.id) { setEditorOpen(false); setEditing(null); }
        if (page > 0 && pageRows.length === 1) setPage((current) => Math.max(0, current - 1));
        toast({ title: t('Attività eliminata', 'Actividad eliminada') });
      },
      onError: (error) => {
        refresh(target.opportunityId);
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
        onSuccess: () => { refresh(editing.opportunityId); setEditorOpen(false); setEditing(null); toast({ title: t('Attività aggiornata', 'Actividad actualizada') }); },
        onError: () => toast({ variant: 'destructive', title: t('Salvataggio non riuscito', 'No se pudo guardar') }),
      });
    } else if (chosenOpportunity) {
      create.mutate({ opportunityId: chosenOpportunity, data: values as ActivityInput }, {
        onSuccess: () => { refresh(chosenOpportunity); setEditorOpen(false); toast({ title: t('Attività creata', 'Actividad creada') }); },
        onError: () => toast({ variant: 'destructive', title: t('Salvataggio non riuscito', 'No se pudo guardar') }),
      });
    }
  };
  const complete = (activity: ActivityListItem) => update.mutate({
    activityId: activity.id,
    data: { type: activity.type, title: activity.title, description: activity.description, dueDate: activity.dueDate.slice(0, 10), status: 'completed', priority: activity.priority },
  }, { onSuccess: () => refresh(activity.opportunityId), onError: () => toast({ variant: 'destructive', title: t('Aggiornamento non riuscito', 'No se pudo actualizar') }) });
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(); soon.setDate(soon.getDate() + 7);
  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get('open');
    if (!requestedId || activities.isLoading) return;
    const found = activities.data?.find((activity) => activity.id === requestedId);
    if (found) {
      window.requestAnimationFrame(() => document.getElementById(`activity-card-${requestedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      return;
    }
    if (status || priority || dueFrom || dueTo || opportunityId) {
      setStatus(''); setPriority(''); setDueFrom(''); setDueTo(''); setOpportunityId('');
    }
  }, [activities.data, activities.isLoading, dueFrom, dueTo, opportunityId, priority, status]);
  const tone = (a: ActivityListItem) => a.status === 'open' && a.dueDate.slice(0, 10) < today ? 'border-l-2 border-l-destructive bg-destructive/[.035]'
    : a.status === 'open' && a.dueDate.slice(0, 10) <= soon.toISOString().slice(0, 10) ? 'border-l-2 border-l-amber-400' : '';
  const openNew = () => {
    setEditing(null);
    const initialOpportunity = opportunityId || '';
    setChosenOpportunity(initialOpportunity);
    if (initialOpportunity) setEditorOpen(true);
    else setPickerOpen(true);
  };
  return <div>
    <PageHeader kicker={t('Agenda commerciale · spazio privato', 'Agenda comercial · espacio privado')}
      title={t('Attività', 'Actividades')}
      desc={t('Prossimi passi collegati alle opportunità.', 'Próximos pasos vinculados a oportunidades.')}
      actions={<Button onClick={() => openQuickAction('activity')} disabled={!opportunities.data?.length} data-testid="button-new-activity"><Plus className="mr-1.5 h-4 w-4" />{t('Nuova attività', 'Nueva actividad')}</Button>} />
    <section className="panel mb-4 grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-5" data-testid="filters-activities">
      <Field label={t('Stato', 'Estado')}><Select value={status || 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)}><SelectTrigger data-testid="filter-activity-status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutti gli stati', 'Todos los estados')}</SelectItem><SelectItem value="open">{t('Aperte', 'Abiertas')}</SelectItem><SelectItem value="completed">{t('Completate', 'Completadas')}</SelectItem></SelectContent></Select></Field>
      <Field label={t('Priorità', 'Prioridad')}><Select value={priority || 'all'} onValueChange={(v) => setPriority(v === 'all' ? '' : v)}><SelectTrigger data-testid="filter-activity-priority"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutte', 'Todas')}</SelectItem><SelectItem value="low">{t('Bassa', 'Baja')}</SelectItem><SelectItem value="normal">{t('Normale', 'Normal')}</SelectItem><SelectItem value="high">{t('Alta', 'Alta')}</SelectItem></SelectContent></Select></Field>
      <Field label={t('Scadenza dal', 'Vencimiento desde')}><Input type="date" value={dueFrom} onChange={(e) => setDueFrom(e.target.value)} data-testid="filter-activity-due-from" /></Field>
      <Field label={t('Scadenza al', 'Vencimiento hasta')}><Input type="date" value={dueTo} onChange={(e) => setDueTo(e.target.value)} data-testid="filter-activity-due-to" /></Field>
      <Field label={t('Opportunità', 'Oportunidad')}><Select value={opportunityId || 'all'} onValueChange={(v) => setOpportunityId(v === 'all' ? '' : v)}><SelectTrigger data-testid="filter-activity-opportunity"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutte le opportunità', 'Todas las oportunidades')}</SelectItem>{(opportunities.data ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.title}</SelectItem>)}</SelectContent></Select></Field>
    </section>
    {activities.isLoading ? <LoadingRows n={5} /> : activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={() => activities.refetch()} /> :
        !pageRows.length ? <EmptyBlock title={t('Nessuna attività per questi filtri', 'No hay actividades con estos filtros')} desc={t('Crea un’attività da un’opportunità per iniziare a registrare i prossimi passi.', 'Crea una actividad desde una oportunidad para registrar los próximos pasos.')} action={opportunities.data?.length ? <Button onClick={() => openQuickAction('activity')} data-testid="button-empty-new-activity"><Plus className="mr-1 h-4 w-4" />{t('Crea attività', 'Crear actividad')}</Button> : undefined} /> :
       <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-activities">{pageRows.map((a) => <li id={`activity-card-${a.id}`} key={a.id} className={`flex flex-col gap-3 p-4 transition-colors sm:flex-row sm:items-center ${tone(a)}`} data-testid={`row-activity-${a.id}`}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-primary/20 bg-primary/10 text-primary"><CalendarClock className="h-4 w-4" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="font-semibold" data-testid={`text-activity-title-${a.id}`}>{a.title}</h2><span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">{t(...activityType[a.type])}</span><span className={`text-[11px] ${a.priority === 'high' ? 'text-destructive' : 'text-muted-foreground'}`}>{a.priority === 'high' ? t('Priorità alta', 'Prioridad alta') : a.priority === 'low' ? t('Priorità bassa', 'Prioridad baja') : t('Priorità normale', 'Prioridad normal')}</span></div>
          <p className="mt-1 text-xs text-muted-foreground">{a.opportunityTitle} <span className="px-1">·</span>{new Date(`${a.dueDate.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)} <span className="px-1">·</span>{a.status === 'completed' ? t('Completata', 'Completada') : t('Aperta', 'Abierta')}</p>
          {a.description && <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{a.description}</p>}
          {tone(a).includes('destructive') && <p className="mt-1 text-xs font-medium text-destructive" data-testid={`status-overdue-${a.id}`}>{t('Scaduta', 'Vencida')}</p>}
          {tone(a).includes('amber') && <p className="mt-1 text-xs font-medium text-amber-500" data-testid={`status-due-soon-${a.id}`}>{t('In scadenza entro 7 giorni', 'Vence en los próximos 7 días')}</p>}
        </div>
         <div className="flex shrink-0 flex-wrap justify-end gap-1 self-end sm:self-center">
           {a.status === 'open' && <Button size="icon" variant="ghost" onClick={() => complete(a)} disabled={update.isPending} aria-label={t('Completa', 'Completar')} data-testid={`button-complete-${a.id}`}><Check className="h-4 w-4" /></Button>}
          <Button size="icon" variant="ghost" onClick={() => { setEditing(a); setEditorOpen(true); }} aria-label={t('Modifica', 'Editar')} data-testid={`button-edit-${a.id}`}><Pencil className="h-4 w-4" /></Button>
           <Button size="sm" variant="ghost" className="h-8 px-2 text-destructive hover:text-destructive" onClick={() => setDeleteTarget(a)} disabled={remove.isPending} aria-label={t(`Elimina attività ${a.title}`, `Eliminar actividad ${a.title}`)} data-testid={`button-delete-activity-${a.id}`}>
             <Trash2 className="mr-1 h-4 w-4" /><span>{t('Elimina', 'Eliminar')}</span>
           </Button>
        </div>
       </li>)}</ul>}
     {(pageRows.length > 0 || page > 0) && <PaginationControls
       page={page}
       hasNext={hasNext}
       onPrevious={() => setPage((current) => Math.max(0, current - 1))}
       onNext={() => setPage((current) => current + 1)}
       testid="pagination-activities"
     />}
    {!opportunities.isLoading && !opportunities.data?.length && <p className="mt-3 text-xs text-muted-foreground" data-testid="text-no-opportunities">{t('Crea prima un’opportunità per poter aggiungere attività.', 'Crea primero una oportunidad para poder añadir actividades.')}</p>}
     <ActivityEditor open={editorOpen} onOpenChange={(v) => { setEditorOpen(v); if (!v) setEditing(null); }} activity={editing} onDelete={() => editing && setDeleteTarget(editing)} pending={create.isPending || update.isPending || remove.isPending} onSave={save} />
     <ActivityDeleteConfirmation activity={deleteTarget} open={!!deleteTarget} pending={remove.isPending}
       onOpenChange={(open) => { if (!open && !remove.isPending) setDeleteTarget(null); }}
       onConfirm={deleteSelected} />
    {pickerOpen && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-background/70 p-4" aria-label={t('Seleziona opportunità', 'Seleccionar oportunidad')} data-testid="activity-opportunity-picker">
      <div className="panel w-full max-w-sm space-y-4 p-5">
        <h2 className="font-semibold">{t('Collega a un’opportunità', 'Vincular a una oportunidad')}</h2>
        {opportunities.data?.length ? (
          <Select value={chosenOpportunity} onValueChange={setChosenOpportunity}>
            <SelectTrigger data-testid="select-new-activity-opportunity" aria-label={t('Seleziona opportunità', 'Selecciona oportunidad')}>
              <SelectValue placeholder={t('Seleziona opportunità', 'Selecciona oportunidad')} />
            </SelectTrigger>
            <SelectContent className="z-[80] max-h-[min(18rem,var(--radix-select-content-available-height))] border-slate-500 bg-[#142536] text-slate-50 shadow-xl">
              {opportunities.data.map((o) => (
                <SelectItem
                  key={o.id}
                  value={o.id}
                  className="h-auto min-h-9 whitespace-normal break-words text-slate-50 focus:bg-cyan-300 focus:text-slate-950 data-[state=checked]:bg-cyan-300 data-[state=checked]:text-slate-950"
                >
                  {o.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="rounded-md border border-border bg-muted/60 px-3 py-2 text-sm text-foreground" role="status" data-testid="text-picker-no-opportunities">
            {t('Non ci sono opportunità disponibili. Creane una nel CRM prima di aggiungere un’attività.', 'No hay oportunidades disponibles. Crea una en el CRM antes de añadir una actividad.')}
          </p>
        )}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setPickerOpen(false)} data-testid="button-cancel-opportunity-picker">{t('Annulla', 'Cancelar')}</Button><Button onClick={() => { setPickerOpen(false); setEditorOpen(true); }} disabled={!chosenOpportunity} data-testid="button-confirm-opportunity-picker">{t('Continua', 'Continuar')}</Button></div>
      </div>
    </div>}
  </div>;
}
