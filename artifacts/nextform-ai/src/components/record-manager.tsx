import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  getGetOpportunityTimelineQueryKey, getListActivitiesQueryKey, getListRecordsQueryKey, getOpportunityTimeline, listDocuments, useCreateOpportunityActivity,
  useCreateRecord, useDeleteRecord, useListActivities, useListRecords, useUpdateRecord,
  type ActivityInput, type ActivityUpdate, type RecordInput, type RecordKind, type WorkRecord,
} from '@workspace/api-client-react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog, EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg, toInput } from '@/lib/records';
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { DocumentAttachments } from '@/components/document-archive';
import { ClientWorkspace, type ClientWorkspaceSection } from '@/components/client-workspace';
import { ActivityEditor } from '@/components/activity-editor';
import { openQuickAction } from '@/components/quick-action-center';
import { PaginationControls } from '@/components/pagination-controls';

export type FieldDef = {
  key: keyof RecordInput; label: [string, string]; type?: 'text' | 'textarea' | 'date' | 'url' | 'email' | 'tel';
  required?: boolean; options?: { value: string; label: [string, string] }[]; wide?: boolean;
};

type Props = {
  kind: RecordKind; fields: FieldDef[]; kicker: [string, string]; heading: [string, string]; desc: [string, string];
  newLabel: [string, string]; emptyTitle: [string, string]; emptyDesc: [string, string];
  withClient?: boolean; showDocuments?: boolean; clientWorkspace?: boolean; extraActions?: ReactNode; testid: string;
  meta?: (r: WorkRecord) => string;
};

export function RecordManager(p: Props) {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const params = {
    kind: p.kind,
    limit: pageSize + 1,
    offset: page * pageSize,
    ...(dq ? { search: dq } : {}),
  };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const pageRows = (list.data ?? []).slice(0, pageSize);
  const hasNext = (list.data?.length ?? 0) > pageSize;
  const cp = { kind: 'client' as const };
  const clients = useListRecords(cp, { query: { enabled: signedIn && !!p.withClient, queryKey: getListRecordsQueryKey(cp) } });
  const [editing, setEditing] = useState<WorkRecord | 'new' | null>(null);
  const opportunityParams = { kind: 'opportunity' as const };
  const projectParams = { kind: 'project' as const };
  const agentParams = { kind: 'agent' as const };
  const isClientWorkspaceRecord = p.kind === 'client' && !!p.clientWorkspace && !!editing && editing !== 'new';
  const opportunities = useListRecords(opportunityParams, { query: { enabled: signedIn && isClientWorkspaceRecord, queryKey: getListRecordsQueryKey(opportunityParams) } });
  const projects = useListRecords(projectParams, { query: { enabled: signedIn && isClientWorkspaceRecord, queryKey: getListRecordsQueryKey(projectParams) } });
  const agents = useListRecords(agentParams, { query: { enabled: signedIn && isClientWorkspaceRecord, queryKey: getListRecordsQueryKey(agentParams) } });
  const activityList = useListActivities({}, { query: { enabled: signedIn && isClientWorkspaceRecord, queryKey: getListActivitiesQueryKey() } });
  const activeClient = isClientWorkspaceRecord && editing.kind === 'client' ? editing : undefined;
  const linkedOpportunities = (opportunities.data ?? []).filter((record) => record.kind === 'opportunity' && record.clientId === activeClient?.id);
  const opportunityTimelines = useQueries({
    queries: linkedOpportunities.map((opportunity) => ({
      queryKey: getGetOpportunityTimelineQueryKey(opportunity.id),
      queryFn: () => getOpportunityTimeline(opportunity.id),
      enabled: signedIn && isClientWorkspaceRecord,
      refetchInterval: 15_000,
      refetchIntervalInBackground: false,
    })),
  });
  const clientTimeline = opportunityTimelines.flatMap((query, index) => (query.data ?? []).map((entry) => ({
    ...entry,
    opportunityId: linkedOpportunities[index]!.id,
    opportunityTitle: linkedOpportunities[index]!.title,
  }))).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
  const failedClientTimelines = opportunityTimelines.flatMap((query, index) => query.isError ? [{
    opportunityId: linkedOpportunities[index]!.id,
    opportunityTitle: linkedOpportunities[index]!.title,
    isFetching: query.isFetching,
  }] : []);
  const clientDocuments = useQuery({
    queryKey: ['documents', 'entity', 'client', activeClient?.id],
    queryFn: () => listDocuments({ clientId: activeClient!.id }),
    enabled: signedIn && !!activeClient,
  });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const createActivity = useCreateOpportunityActivity();
  const [form, setForm] = useState<Record<string, string>>({});
  const [delTarget, setDelTarget] = useState<WorkRecord | null>(null);
  const [err, setErr] = useState('');
  const [workspaceSection, setWorkspaceSection] = useState<ClientWorkspaceSection>('profile');
  const requestedRecordOpen = useRef<string | null>(null);
  const [workspaceSearch, setWorkspaceSearch] = useState('');
  const [documentsCount, setDocumentsCount] = useState(0);
  const [uploadRequested, setUploadRequested] = useState(false);
  const [activityPickerOpen, setActivityPickerOpen] = useState(false);
  const [activityEditorOpen, setActivityEditorOpen] = useState(false);
  const [activityOpportunityId, setActivityOpportunityId] = useState('');
  const [activityError, setActivityError] = useState('');
  const [agentPickerOpen, setAgentPickerOpen] = useState(false);

  const clientName = (id?: string) => clients.data?.find((c) => c.id === id)?.title;
  const open = (r: WorkRecord | 'new') => {
    const f: Record<string, string> = {};
    for (const fd of p.fields) {
      const v = r === 'new' ? '' : (r[fd.key] as string | undefined) ?? '';
      f[fd.key] = fd.type === 'date' ? String(v).slice(0, 10) : String(v);
    }
    f.clientId = r === 'new' ? '' : r.clientId ?? '';
    setForm(f); setErr(''); setEditing(r); setWorkspaceSection('profile'); setWorkspaceSearch('');
    setDocumentsCount(0); setUploadRequested(false); setActivityError('');
  };
  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get('open');
    if (!requestedId || !signedIn || !list.data || requestedRecordOpen.current === requestedId) return;
    const record = list.data.find((item) => item.kind === p.kind && item.id === requestedId);
    if (!record) return;
    requestedRecordOpen.current = requestedId;
    open(record);
    setLocation(window.location.pathname);
  }, [list.data, p.kind, setLocation, signedIn]);
  const missing = p.fields.some((fd) => fd.required && !(form[fd.key] ?? '').trim());
  const save = () => {
    if (missing) { setErr(t('Compila i campi obbligatori.', 'Completa los campos obligatorios.')); return; }
    if (p.kind === 'client' && form.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setErr(t('Inserisci un indirizzo email valido.', 'Introduce una dirección de correo válida.'));
      return;
    }
    const vals: Record<string, string> = { ...form };
    if (p.kind === 'client' && vals.email) vals.email = vals.email.trim();
    if (!p.withClient) delete vals.clientId;
    const base = editing && editing !== 'new' ? toInput(editing) : ({} as Partial<RecordInput>);
    const body = clean({ ...base, ...Object.fromEntries(p.fields.map((f) => [f.key, undefined])), clientId: undefined, ...vals, kind: p.kind }) as unknown as RecordInput;
    const opts = {
      onSuccess: () => { invalidate(); setEditing(null); toast({ title: t('Salvato', 'Guardado') }); },
      onError: (e: unknown) => setErr(errMsg(e)),
    };
    if (editing === 'new') create.mutate({ data: body }, opts);
    else if (editing) update.mutate({ id: editing.id, data: body }, opts);
  };
  const remove = () => {
    if (!delTarget) return;
    del.mutate({ id: delTarget.id }, {
      onSuccess: () => { invalidate(); toast({ title: t('Eliminato', 'Eliminado') }); },
      onError: (e) => toast({ variant: 'destructive', title: t('Eliminazione non riuscita', 'Eliminación fallida'), description: errMsg(e) }),
    });
  };
  const pending = create.isPending || update.isPending;
  const lab = (o: { value: string; label: [string, string] }) => ({ value: o.value, label: t(o.label[0], o.label[1]) });
  const statusFd = p.fields.find((f) => f.key === 'status' && f.options);
  const statusLabel = (v?: string) => {
    const o = statusFd?.options?.find((x) => x.value === v);
    return o ? t(o.label[0], o.label[1]) : v;
  };
  const linkedOpportunityIds = new Set(linkedOpportunities.map((record) => record.id));
  const linkedActivities = (activityList.data ?? []).filter((activity) => linkedOpportunityIds.has(activity.opportunityId));
  const linkedProjects = (projects.data ?? []).filter((record) => record.kind === 'project' && record.clientId === activeClient?.id);
  const linkedAgents = (agents.data ?? []).filter((record) =>
    record.kind === 'agent' && record.agentType !== 'tools' && (!record.clientId || record.clientId === activeClient?.id),
  );
  const workspaceLoading = opportunities.isLoading || activityList.isLoading || projects.isLoading || agents.isLoading;
  const timelineLoading = opportunityTimelines.some((query) => query.isLoading);
  const workspaceError = opportunities.isError || activityList.isError || projects.isError || agents.isError;
  const retryWorkspace = () => {
    void Promise.all([opportunities.refetch(), activityList.refetch(), projects.refetch(), agents.refetch(), clientDocuments.refetch()]);
    void Promise.all(opportunityTimelines.map((query) => query.refetch()));
  };
  const refreshTimeline = () => {
    void Promise.all(opportunityTimelines.map((query) => query.refetch()));
  };
  const retryClientTimeline = (opportunityId: string) => {
    const index = linkedOpportunities.findIndex((opportunity) => opportunity.id === opportunityId);
    if (index >= 0) void opportunityTimelines[index]?.refetch();
  };
  const profileContent = (
    <div className="grid gap-4 sm:grid-cols-2">
      {p.fields.map((fd) => (
        <div key={fd.key} className={fd.wide || fd.type === 'textarea' ? 'sm:col-span-2' : ''}>
          <Field label={t(...fd.label) + (fd.required ? ' *' : '')}>
            {fd.options ? (
              <Pick value={form[fd.key] ?? ''} onChange={(v) => setForm({ ...form, [fd.key]: v })} options={fd.options.map(lab)} allowNone="-" testid={'select-' + fd.key} />
            ) : fd.type === 'textarea' ? (
              <Textarea rows={4} value={form[fd.key] ?? ''} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} data-testid={'input-' + fd.key} />
            ) : (
              <Input
                type={fd.type === 'date' ? 'date' : fd.type === 'email' ? 'email' : fd.type === 'tel' ? 'tel' : fd.type === 'url' ? 'url' : 'text'}
                value={form[fd.key] ?? ''}
                onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })}
                data-testid={'input-' + fd.key}
              />
            )}
          </Field>
        </div>
      ))}
    </div>
  );
  const openNewActivity = () => {
    setActivityError('');
    setActivityOpportunityId(linkedOpportunities.length === 1 ? linkedOpportunities[0].id : '');
    setActivityPickerOpen(true);
  };
  const saveActivity = (values: ActivityInput | ActivityUpdate) => {
    if (!activityOpportunityId) return;
    setActivityError('');
    createActivity.mutate({ opportunityId: activityOpportunityId, data: values as ActivityInput }, {
      onSuccess: () => {
        setActivityEditorOpen(false);
        setActivityPickerOpen(false);
        queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey({ opportunityId: activityOpportunityId }) });
        toast({ title: t('Attività salvata', 'Actividad guardada') });
      },
      onError: (error) => setActivityError(errMsg(error)),
    });
  };
  const openClientAgent = (agentId: string) => {
    if (!activeClient) return;
    setAgentPickerOpen(false);
    setEditing(null);
    setLocation(`/agents/${encodeURIComponent(agentId)}/chat?clientId=${encodeURIComponent(activeClient.id)}`);
  };

  return (
    <div>
      <PageHeader kicker={t(...p.kicker)} title={t(...p.heading)} desc={t(...p.desc)} actions={<>
        {p.extraActions}
        <Button onClick={() => open('new')} data-testid={'button-new-' + p.testid}><Plus className="mr-1.5 h-4 w-4" />{t(...p.newLabel)}</Button>
      </>} />
      <div className="relative mb-4 max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} className="pl-9" placeholder={t('Cerca...', 'Buscar...')} data-testid={'input-search-' + p.testid} />
      </div>
      {list.isLoading ? <LoadingRows /> : list.isError ? <ErrorBlock onRetry={() => list.refetch()} message={errMsg(list.error)} /> :
        !pageRows.length ? (
          <EmptyBlock title={dq ? t('Nessun risultato', 'Sin resultados') : t(...p.emptyTitle)} desc={dq ? undefined : t(...p.emptyDesc)}
            action={dq ? undefined : <Button variant="outline" onClick={() => open('new')} data-testid={'button-empty-new-' + p.testid}>{t(...p.newLabel)}</Button>} />
        ) : (
          <ul className="rise grid gap-[clamp(14px,2vw,22px)] sm:grid-cols-2 xl:grid-cols-3">
           {pageRows.map((r) => {
              const sub = [p.meta?.(r), p.withClient ? clientName(r.clientId) : undefined, r.dueDate ? new Date(r.dueDate).toLocaleDateString(locale) : undefined].filter(Boolean).join('  /  ');
              return (
                <li key={r.id} className="panel group flex min-h-[168px] flex-col transition-colors hover:border-primary/40" data-testid={'row-' + p.testid + '-' + r.id}>
                  <div className="flex items-start justify-between gap-3 px-[22px] pt-5">
                    <p className="m-0 font-mono text-[11px] uppercase tracking-[0.06em] text-primary/80">{new Date(r.updatedAt).toLocaleDateString(locale)}</p>
                    {r.status && <Badge variant="outline" className="shrink-0 rounded-none border-primary/30 font-mono text-[10.5px] uppercase tracking-[0.05em] text-primary">{statusLabel(r.status)}</Badge>}
                  </div>
                  <div className="min-w-0 flex-1 px-[22px] pt-3">
                    <h3 className="m-0 truncate text-[16px] font-normal leading-[1.25] text-white/90" data-testid={'text-title-' + r.id}>{r.title}</h3>
                    {sub && <p className="m-0 mt-1.5 line-clamp-2 text-[13.5px] leading-[1.35] text-white/[.52]">{sub}</p>}
                  </div>
                  <div className="mt-4 flex border-t border-white/[.08]">
                    <button type="button" onClick={() => open(r)} aria-label={t('Modifica', 'Editar')} data-testid={'button-edit-' + r.id}
                      className="flex flex-1 items-center justify-center gap-2 py-2.5 font-mono text-[11px] uppercase tracking-[0.05em] text-white/60 transition-colors hover:bg-white/[.04] hover:text-primary">
                      <Pencil className="h-3.5 w-3.5" />{t('Apri', 'Abrir')}
                    </button>
                    <button type="button" onClick={() => setDelTarget(r)} aria-label={t('Elimina', 'Eliminar')} data-testid={'button-delete-' + r.id}
                      className="flex w-14 items-center justify-center border-l border-white/[.08] text-white/45 transition-colors hover:bg-destructive/10 hover:text-destructive">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      {(pageRows.length > 0 || page > 0) && <PaginationControls
        page={page}
        hasNext={hasNext}
        onPrevious={() => setPage((current) => Math.max(0, current - 1))}
        onNext={() => setPage((current) => current + 1)}
        testid={`pagination-${p.testid}`}
      />}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className={`max-h-[92dvh] overflow-y-auto ${isClientWorkspaceRecord ? 'sm:max-w-5xl' : 'sm:max-w-2xl'}`}>
          <DialogHeader>
            <DialogTitle>{editing === 'new' ? t(...p.newLabel) : t('Modifica record', 'Editar registro')}</DialogTitle>
            <DialogDescription>{t('Modifica i campi e salva.', 'Edita los campos y guarda.')}</DialogDescription>
          </DialogHeader>
          {isClientWorkspaceRecord && activeClient ? (
            <ClientWorkspace
              client={activeClient}
              opportunities={linkedOpportunities}
              timeline={clientTimeline}
              failedTimelines={failedClientTimelines}
              isTimelineLoading={timelineLoading}
              activities={linkedActivities}
              projects={linkedProjects}
              agents={linkedAgents}
              activeSection={workspaceSection}
              onSectionChange={setWorkspaceSection}
              search={workspaceSearch}
              onSearchChange={setWorkspaceSearch}
              documentsCount={clientDocuments.data?.length ?? documentsCount}
              isLoading={workspaceLoading}
              dataError={workspaceError}
              onRetry={retryWorkspace}
              onRefreshTimeline={refreshTimeline}
              onRetryTimeline={retryClientTimeline}
              profileContent={profileContent}
              documentsContent={
                <DocumentAttachments
                  entityKind="client"
                  entityId={activeClient.id}
                  searchTerm={workspaceSearch}
                  onCountChange={setDocumentsCount}
                  requestUpload={uploadRequested}
                  onRequestUploadHandled={() => setUploadRequested(false)}
                />
              }
              onNewOpportunity={() => openQuickAction('opportunity', { clientId: activeClient.id, title: activeClient.title, contact: activeClient.contact ?? '' })}
              onNewActivity={() => openQuickAction('activity', { opportunityId: linkedOpportunities.length === 1 ? linkedOpportunities[0].id : undefined })}
              onUploadDocument={() => openQuickAction('document', { clientId: activeClient.id })}
              onOpenAgent={() => setAgentPickerOpen(true)}
              onSelectAgent={openClientAgent}
              onOpenOpportunity={(opportunityId) => {
                setEditing(null);
                setLocation(`/opportunities?open=${encodeURIComponent(opportunityId)}`);
              }}
              onOpenProject={(projectId) => {
                setEditing(null);
                setLocation(`/projects?open=${encodeURIComponent(projectId)}`);
              }}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {p.fields.map((fd) => (
                <div key={fd.key} className={fd.wide || fd.type === 'textarea' ? 'sm:col-span-2' : ''}>
                  <Field label={t(...fd.label) + (fd.required ? ' *' : '')}>
                    {fd.options ? (
                      <Pick value={form[fd.key] ?? ''} onChange={(v) => setForm({ ...form, [fd.key]: v })} options={fd.options.map(lab)} allowNone="-" testid={'select-' + fd.key} />
                    ) : fd.type === 'textarea' ? (
                      <Textarea rows={4} value={form[fd.key] ?? ''} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} data-testid={'input-' + fd.key} />
                    ) : (
                      <Input
                        type={fd.type === 'date' ? 'date' : fd.type === 'email' ? 'email' : fd.type === 'tel' ? 'tel' : fd.type === 'url' ? 'url' : 'text'}
                        value={form[fd.key] ?? ''}
                        onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })}
                        data-testid={'input-' + fd.key}
                      />
                    )}
                  </Field>
                </div>
              ))}
            </div>
          )}
          {!isClientWorkspaceRecord && p.withClient && (
            <div className="sm:col-span-2">
              <Field label={t('Cliente', 'Cliente')}>
                <Pick value={form.clientId ?? ''} onChange={(v) => setForm({ ...form, clientId: v })} allowNone={t('Nessun cliente', 'Sin cliente')}
                  options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.title }))} testid="select-clientId" />
              </Field>
            </div>
          )}
          {p.showDocuments && !p.clientWorkspace && editing !== 'new' && editing && (p.kind === 'client' || p.kind === 'project') && (
            <DocumentAttachments entityKind={p.kind} entityId={editing.id} />
          )}
          {err && <p className="text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)} data-testid="button-cancel">{t('Annulla', 'Cancelar')}</Button>
            <Button onClick={save} disabled={pending} data-testid="button-save">{pending ? t('Salvataggio...', 'Guardando...') : t('Salva', 'Guardar')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={activityPickerOpen} onOpenChange={setActivityPickerOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('Nuova attività', 'Nueva actividad')}</DialogTitle>
            <DialogDescription>{t('Collega l’attività a una delle opportunità del cliente.', 'Vincula la actividad a una de las oportunidades del cliente.')}</DialogDescription>
          </DialogHeader>
          {linkedOpportunities.length ? (
            <Field label={t('Opportunità', 'Oportunidad')}>
              <Pick value={activityOpportunityId} onChange={setActivityOpportunityId}
                options={linkedOpportunities.map((record) => ({ value: record.id, label: record.title }))}
                placeholder={t('Seleziona un’opportunità', 'Selecciona una oportunidad')} testid="select-client-activity-opportunity" />
            </Field>
          ) : <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
            {t('Per creare un’attività, collega prima un’opportunità a questo cliente.', 'Para crear una actividad, primero vincula una oportunidad a este cliente.')}
          </p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setActivityPickerOpen(false)}>{t('Annulla', 'Cancelar')}</Button>
            {linkedOpportunities.length > 0 && <Button type="button" onClick={() => { setActivityError(''); setActivityPickerOpen(false); setActivityEditorOpen(true); }} disabled={!activityOpportunityId}>
              {t('Continua', 'Continuar')}
            </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ActivityEditor
        open={activityEditorOpen}
        onOpenChange={setActivityEditorOpen}
        onSave={saveActivity}
        pending={createActivity.isPending}
        externalError={activityError}
        opportunityName={linkedOpportunities.find((record) => record.id === activityOpportunityId)?.title}
      />
      <Dialog open={agentPickerOpen} onOpenChange={setAgentPickerOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('Apri agente', 'Abrir agente')}</DialogTitle>
            <DialogDescription>{t('La chat riceverà i dati del cliente come contesto.', 'El chat recibirá los datos del cliente como contexto.')}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {linkedAgents.map((agent) => <li key={agent.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm">{agent.title}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => openClientAgent(agent.id)}>{t('Apri chat', 'Abrir chat')}</Button>
            </li>)}
          </ul>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!delTarget} onOpenChange={(o) => !o && setDelTarget(null)} onConfirm={remove}
        title={t('Eliminare questo record?', '¿Eliminar este registro?')} desc={delTarget?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
