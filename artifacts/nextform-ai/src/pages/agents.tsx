import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Save, Trash2, TriangleAlert } from 'lucide-react';
import {
  getListRecordsQueryKey, getListAiModelsQueryKey, getListAgentActionsQueryKey,
  getListAgentInstructionVersionsQueryKey, useListAiModels, useListAgentActions,
  useListAgentInstructionVersions, useCreateRecord, useDeleteRecord, useGetSettings, getGetSettingsQueryKey,
  useListRecords, useUpdateRecord, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ChatTest } from '@/components/chat-test';
import { RecordList } from '@/components/record-list';
import { ConfirmDialog, Field, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg } from '@/lib/records';
import { resolveAgentChatActions } from '@/lib/agent-action-permissions';
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { promptCanSeedAgent } from '@/lib/prompt-agent-workflow';

type F = { title: string; content: string; context: string; constraints: string; clientId: string; agentType: string; aiProvider: string; aiModel: string; aiFallbackModel: string; maxTokens: string; outputSchema: string; allowedActions: string[] };
const DEFAULT_ACTIVITY_ACTION = 'crm.activity.create';
const empty = (): F => ({ title: '', content: '', context: '', constraints: '', clientId: '', agentType: 'conversational', aiProvider: 'openai', aiModel: '', aiFallbackModel: '', maxTokens: '2048', outputSchema: '', allowedActions: [DEFAULT_ACTIVITY_ACTION] });

export default function Agents() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const signedIn = useSignedIn();
  const [, setLocation] = useLocation();
  const sourceParams = new URLSearchParams(window.location.search);
  const fromPromptId = sourceParams.get('fromPrompt') ?? '';
  const fromPromptVersion = sourceParams.get('promptVersion') ?? '';
  const sourcePromptParams = { kind: 'prompt' as const };
  const sourcePrompts = useListRecords(sourcePromptParams, { query: { enabled: signedIn && !!fromPromptId, queryKey: getListRecordsQueryKey(sourcePromptParams) } });
  const consumedSource = useRef('');
  const [seededFrom, setSeededFrom] = useState('');
  const [seedError, setSeedError] = useState(false);
  const leadIdForChat = new URLSearchParams(window.location.search).get('leadId')?.trim() ?? '';
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: 'agent' as const, search: dq } : { kind: 'agent' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const cp = { kind: 'client' as const };
  const clients = useListRecords(cp, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(cp) } });
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const models = useListAiModels({ query: { enabled: signedIn, queryKey: getListAiModelsQueryKey() } });
  const actions = useListAgentActions({ query: { enabled: signedIn, queryKey: getListAgentActionsQueryKey() } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const [current, setCurrent] = useState<WorkRecord | null>(null);
  const versions = useListAgentInstructionVersions(current?.id ?? '', { query: { enabled: signedIn && !!current?.id, queryKey: getListAgentInstructionVersionsQueryKey(current?.id ?? '') } });
  const [f, setF] = useState<F>(empty());
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof F, v: string) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (!current || !list.data) return;
    const fr = list.data.find((r) => r.id === current.id);
    if (fr && Date.parse(fr.updatedAt) > Date.parse(current.updatedAt)) setCurrent(fr);
  }, [list.data, current]);

  const select = (r: WorkRecord) => {
    setCurrent(r); setErr('');
    setF({ title: r.title, content: r.content ?? '', context: r.context ?? '', constraints: r.constraints ?? '', clientId: r.clientId ?? '', agentType: r.agentType ?? 'conversational', aiProvider: String(r.aiProvider ?? 'openai'), aiModel: r.aiModel ?? '', aiFallbackModel: r.aiFallbackModel ?? '', maxTokens: String(r.maxTokens ?? 2048), outputSchema: r.outputSchema ?? '', allowedActions: resolveAgentChatActions(r.allowedActions) });
  };
  const fresh = () => { setCurrent(null); setF(empty()); setErr(''); setSeededFrom(''); };
  useEffect(() => {
    if (!fromPromptId || !sourcePrompts.data || sourcePrompts.isFetching) return;
    const sourceKey = `${fromPromptId}:${fromPromptVersion}`;
    if (consumedSource.current === sourceKey) return;
    const source = sourcePrompts.data.find((record) => record.id === fromPromptId);
    if (!source || !promptCanSeedAgent(source, fromPromptVersion)) { setSeedError(true); return; }
    consumedSource.current = sourceKey;
    setCurrent(null);
    setF({ ...empty(), title: source.title, content: source.content ?? '', context: source.context ?? '',
      constraints: source.constraints ?? '', clientId: source.clientId ?? '', allowedActions: [] });
    setSeedError(false); setSeededFrom(source.title); setErr('');
    setLocation('/agents');
  }, [fromPromptId, fromPromptVersion, sourcePrompts.data, sourcePrompts.isFetching, setLocation]);
  const save = () => {
    if (!f.title.trim()) { setErr(t('Il titolo è obbligatorio.', 'El título es obligatorio.')); return; }
    if (f.aiProvider !== 'openai') { setErr(t('Provider non configurato. Seleziona OpenAI per usare il motore IA disponibile.', 'Proveedor no configurado. Selecciona OpenAI para usar el motor de IA disponible.')); return; }
    const maxTokens = Number(f.maxTokens);
    if (!Number.isInteger(maxTokens) || maxTokens < 1024 || maxTokens > 4096) { setErr(t('maxTokens deve essere un intero tra 1024 e 4096.', 'maxTokens debe ser un entero entre 1024 y 4096.')); return; }
    if (f.outputSchema.trim()) {
      try {
        const schema = JSON.parse(f.outputSchema);
        if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('schema');
      } catch { setErr(t('Lo schema di output deve essere un oggetto JSON valido.', 'El esquema de salida debe ser un objeto JSON válido.')); return; }
    }
    const body = clean({ ...f, maxTokens, aiProvider: 'openai' as const, kind: 'agent' as const }) as unknown as RecordInput;
    if (actions.data && !actions.isError) {
      const availableIds = new Set(actions.data.filter((action) => action.available).map((action) => action.id));
      body.allowedActions = f.allowedActions.filter((id) => availableIds.has(id));
    } else {
      body.allowedActions = [...new Set(f.allowedActions)];
    }
    body.aiModel = f.aiModel.trim();
    body.aiFallbackModel = f.aiFallbackModel.trim();
    body.outputSchema = f.outputSchema.trim();
    const ok = (r: WorkRecord) => { invalidate(); setCurrent(r); setErr(''); void queryClient.invalidateQueries({ queryKey: getListAgentInstructionVersionsQueryKey(r.id) }); toast({ title: t('Agente salvato', 'Agente guardado') }); };
    const bad = (e: unknown) => setErr(errMsg(e));
    if (current) update.mutate({ id: current.id, data: body }, { onSuccess: ok, onError: bad });
    else create.mutate({ data: body }, { onSuccess: ok, onError: bad });
  };
  const remove = () => {
    if (!current) return;
    del.mutate({ id: current.id }, {
      onSuccess: () => { invalidate(); fresh(); toast({ title: t('Eliminato', 'Eliminado') }); },
      onError: (e) => toast({ variant: 'destructive', title: errMsg(e) }),
    });
  };
  const openSavedChat = (agent: WorkRecord) => {
    if (agent.kind !== 'agent' || agent.agentType === 'tools') return;
    const leadContext = leadIdForChat ? `?leadId=${encodeURIComponent(leadIdForChat)}` : '';
    setLocation(`/agents/${encodeURIComponent(agent.id)}/chat${leadContext}`);
  };
  const isTools = (current?.agentType ?? f.agentType) === 'tools';
  const savedTools = current?.agentType === 'tools';
  const providerStatus = !current?.aiProvider
    ? t('Provider non configurato', 'Proveedor no configurado')
    : current.aiProvider !== 'openai'
      ? t('Provider non collegato', 'Proveedor no conectado')
      : settings.isLoading
        ? t('Verifica stato…', 'Comprobando estado…')
        : settings.data?.configured
          ? t('Chiave presente', 'Clave presente')
          : t('Chiave non configurata', 'Clave no configurada');
  const availableActions = (actions.data ?? []).filter((action) => action.available);
  const availableActionIds = new Set(availableActions.map((action) => action.id));
  const unavailableSavedPermissionCount = actions.data === undefined || actions.isError
    ? 0
    : f.allowedActions.filter((id) => !availableActionIds.has(id)).length;
  const permissionGroups = [
    { id: 'crm', label: t('CRM', 'CRM'), match: ['crm', 'record', 'lead'] },
    { id: 'documents', label: t('Documenti', 'Documentos'), match: ['document', 'file'] },
    { id: 'email', label: t('Email', 'Email'), match: ['email'] },
    { id: 'calendar', label: t('Calendario', 'Calendario'), match: ['calendar'] },
    { id: 'messaging', label: t('Messaggistica', 'Mensajería'), match: ['message', 'messaging', 'social'] },
  ].map((group) => ({
    ...group,
    items: availableActions.filter((action) => {
      const category = `${action.category} ${action.permission} ${action.id}`.toLowerCase();
      return group.match.some((term) => category.includes(term));
    }),
  }));
  const groupedActionIds = new Set(permissionGroups.flatMap((group) => group.items.map((action) => action.id)));
  const otherActions = availableActions.filter((action) => !groupedActionIds.has(action.id));
  const actionLabel = (id: string) => {
    const labels: Record<string, [string, string]> = {
      'crm.opportunity.create': ['Crea opportunità', 'Crear oportunidad'],
      'crm.opportunity.update': ['Aggiorna opportunità', 'Actualizar oportunidad'],
      'crm.lead.create': ['Crea lead', 'Crear lead'],
      'crm.lead.update': ['Aggiorna lead', 'Actualizar lead'],
      'crm.activity.create': ['Crea attività', 'Crear actividad'],
      'crm.activity.update': ['Aggiorna attività', 'Actualizar actividad'],
      'email.draft.create': ['Crea bozza email', 'Crear borrador de correo'],
      'calendar.event.create': ['Proponi evento calendario', 'Proponer evento de calendario'],
      'email.send': ['Invia email', 'Enviar correo'],
      'whatsapp.message.send': ['Invia messaggio WhatsApp', 'Enviar mensaje de WhatsApp'],
      'documents.upload': ['Carica documento', 'Subir documento'],
      'documents.delete': ['Elimina documento', 'Eliminar documento'],
    };
    const label = labels[id];
    return label ? t(...label) : id;
  };

  if (fromPromptId) return <div>
    <PageHeader kicker={t('Crea agente', 'Crear agente')} title={t('Istruzioni dal Laboratorio', 'Instrucciones del laboratorio')} />
    <section className="panel space-y-3 p-4" aria-busy={sourcePrompts.isFetching}>
      {sourcePrompts.isError ? <><p role="alert">{t('Impossibile caricare il prompt. Il tuo agente non è stato creato.', 'No se puede cargar el prompt. No se ha creado ningún agente.')}</p><Button onClick={() => sourcePrompts.refetch()}>{t('Riprova', 'Reintentar')}</Button></>
        : seedError ? <><p role="alert" data-testid="text-prompt-seed-error">{t('Il prompt non è disponibile, è vuoto oppure la versione è cambiata. Riaprilo nel Laboratorio prima di creare l’agente.', 'El prompt no está disponible, está vacío o su versión ha cambiado. Vuelve a abrirlo en el laboratorio antes de crear el agente.')}</p><Button onClick={() => setLocation(`/prompts?open=${encodeURIComponent(fromPromptId)}`)}>{t('Apri Laboratorio', 'Abrir laboratorio')}</Button></>
          : <p role="status">{t('Caricamento della versione salvata…', 'Cargando la versión guardada…')}</p>}
      <Button variant="outline" onClick={() => { fresh(); setSeedError(false); setLocation('/agents'); }}>{t('Crea un agente vuoto', 'Crear un agente vacío')}</Button>
    </section>
  </div>;

  return (
    <div>
      <PageHeader kicker={t('Configurazione AI', 'Configuración de IA')} title={t('Agenti', 'Agentes')}
        desc={t('Istruzioni e chat dei tuoi agenti.', 'Instrucciones y chat de tus agentes.')} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <RecordList items={list.data} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} selected={current?.id ?? null}
          onSelect={select} onNew={fresh} search={search} onSearch={setSearch} testid="agent"
          onChat={openSavedChat} />
        <div className="space-y-5 rise">
          {seededFrom && !current && <section className="panel border-primary/30 p-4" role="status" data-testid="text-agent-from-prompt"><p className="font-semibold">{t('Istruzioni e azienda riportate dal Laboratorio', 'Instrucciones y empresa copiadas del laboratorio')}</p><p className="mt-1 text-sm text-muted-foreground">{seededFrom} · {t('Verifica il nome e scegli i permessi, poi salva la bozza. Nessun canale viene attivato.', 'Revisa el nombre y elige los permisos; después guarda el borrador. No se activa ningún canal.')}</p></section>}
          {current && <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="agent-status-summary">
            <span className="rounded border border-border px-2 py-1 font-medium">{current.title}</span>
            <span className="rounded border border-border px-2 py-1 text-muted-foreground">{current.agentType === 'tools' ? t('Descrittivo', 'Descriptivo') : t('Conversazionale', 'Conversacional')}</span>
            <span className="rounded border border-primary/25 bg-primary/5 px-2 py-1 text-primary">{current.aiProvider === 'openai' ? 'OpenAI' : current.aiProvider || t('Nessun provider', 'Sin proveedor')}</span>
            <span className="text-muted-foreground" data-testid="agent-provider-status">{providerStatus}</span>
          </div>}
          <div className="panel grid gap-4 p-4 sm:grid-cols-2">
            <Field label={t('Nome agente', 'Nombre del agente') + ' *'}><Input value={f.title} onChange={(e) => set('title', e.target.value)} data-testid="input-title" /></Field>
            <Field label={t('Cliente associato', 'Cliente asociado')}>
              <Pick value={f.clientId} onChange={(v) => set('clientId', v)} allowNone={t('Nessun cliente', 'Sin cliente')} options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.title }))} testid="select-clientId" />
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('Tipo di agente', 'Tipo de agente')}>
                <Pick value={f.agentType} onChange={(v) => set('agentType', v)} testid="select-agentType"
                  options={[{ value: 'conversational', label: t('Conversazionale', 'Conversacional') }, { value: 'tools', label: t('Con strumenti (solo descrizione)', 'Con herramientas (solo descripción)') }]} />
              </Field>
              {isTools && (
                <p className="mt-2 flex items-start gap-2 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="text-tools-warning">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  {t('Gli agenti con strumenti sono solo una descrizione testuale: non sono eseguibili, non compiono azioni esterne e non possono essere testati.', 'Los agentes con herramientas son solo una descripción textual: no son ejecutables, no realizan acciones externas y no se pueden probar.')}
                </p>
              )}
            </div>
            <div className="sm:col-span-2"><Field label={t('Istruzioni', 'Instrucciones')}><Textarea rows={8} className="font-mono text-sm" value={f.content} onChange={(e) => set('content', e.target.value)} data-testid="input-content" /></Field></div>
            <div className="sm:col-span-2"><Field label={t('Documentazione di contesto (testo)', 'Documentación de contexto (texto)')}><Textarea rows={6} value={f.context} onChange={(e) => set('context', e.target.value)} data-testid="input-context" /></Field></div>
            <div className="sm:col-span-2"><Field label={t('Vincoli', 'Restricciones')}><Textarea rows={3} value={f.constraints} onChange={(e) => set('constraints', e.target.value)} data-testid="input-constraints" /></Field></div>
            <details className="sm:col-span-2 border-t border-border pt-4">
              <summary className="cursor-pointer text-sm font-semibold">{t('Impostazioni avanzate', 'Configuración avanzada')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Modello, limiti e schema', 'Modelo, límites y esquema')}</span></summary>
              <div className="mt-4">
              <div className="kicker mb-3">{t('Runtime AI', 'Runtime de IA')}</div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('Provider', 'Proveedor')}>
                  <select value={f.aiProvider} onChange={(e) => set('aiProvider', e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="select-ai-provider">
                    {!f.aiProvider && <option value="">{t('Provider non configurato', 'Proveedor no configurado')}</option>}
                    {f.aiProvider && f.aiProvider !== 'openai' && <option value={f.aiProvider}>{t('Provider corrente · non configurato', 'Proveedor actual · no configurado')}</option>}
                    <option value="openai">OpenAI</option>
                  </select>
                  <p className="mt-1 text-[11px] text-muted-foreground">{t('La chiave OPENAI_API_KEY viene letta solo dal server; non serve una connessione separata.', 'La clave OPENAI_API_KEY se lee solo en el servidor; no hace falta una conexión independiente.')}</p>
                  {f.aiProvider !== 'openai' && <p className="mt-1 text-xs text-destructive" role="alert">{t('Provider non configurato. Seleziona OpenAI e salva l’agente.', 'Proveedor no configurado. Selecciona OpenAI y guarda el agente.')}</p>}
                </Field>
                <Field label={t('Modello principale', 'Modelo principal')}>
                  <select value={f.aiModel} onChange={(e) => set('aiModel', e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="select-ai-model">
                    <option value="">{t('Usa modello predefinito workspace', 'Usar el modelo predeterminado del espacio')}</option>
                    {(models.data?.models ?? []).map((model) => <option key={model.id} value={model.id}>{model.label}{model.recommended ? ` · ${t('consigliato', 'recomendado')}` : ''}</option>)}
                  </select>
                  {models.isError && <p className="mt-1 text-xs text-destructive" role="alert">{t('Catalogo modelli non disponibile; il modello workspace resta invariato.', 'Catálogo de modelos no disponible; se mantiene el modelo del espacio.')}</p>}
                </Field>
                <Field label={t('Fallback (opzionale)', 'Fallback (opcional)')}>
                  <select value={f.aiFallbackModel} onChange={(e) => set('aiFallbackModel', e.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="select-ai-fallback">
                    <option value="">{t('Nessun fallback', 'Sin fallback')}</option>
                    {(models.data?.models ?? []).filter((model) => model.id !== f.aiModel).map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                  </select>
                  <p className="mt-1 text-[11px] text-muted-foreground">{t('È solo una preferenza salvata; non commuta provider automaticamente.', 'Solo es una preferencia guardada; no cambia de proveedor automáticamente.')}</p>
                </Field>
                <Field label={t('maxTokens (1024–4096)', 'maxTokens (1024–4096)')}><Input type="number" min={1024} max={4096} step={1} value={f.maxTokens} onChange={(e) => set('maxTokens', e.target.value)} data-testid="input-agent-max-tokens" /></Field>
                <div className="sm:col-span-2"><Field label={t('Schema JSON di output (opzionale)', 'Esquema JSON de salida (opcional)')}><Textarea rows={5} className="font-mono text-xs" value={f.outputSchema} onChange={(e) => set('outputSchema', e.target.value)} placeholder={'{\n  "type": "object",\n  "properties": {}\n}'} data-testid="input-output-schema" /></Field></div>
              </div></div>
            </details>
            <details className="sm:col-span-2 border-t border-border pt-4">
              <summary className="cursor-pointer text-sm font-semibold">{t('Permessi e strumenti', 'Permisos y herramientas')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Azioni CRM configurabili · altre azioni pianificate', 'Acciones CRM configurables · otras acciones planificadas')}</span></summary>
              <div className="mt-4">
               <div className="kicker mb-1">{t('Azioni disponibili', 'Acciones disponibles')}</div>
                <p className="mb-3 text-xs text-muted-foreground">{t('Le proposte CRM rispettano i permessi selezionati; ogni salvataggio richiede conferma.', 'Las propuestas CRM respetan los permisos seleccionados; cada guardado requiere confirmación.')}</p>
              <p className="mb-3 text-xs text-muted-foreground">{t('Seleziona solo le azioni autorizzate: l’agente mostrerà una bozza e richiederà conferma.', 'Selecciona solo las acciones autorizadas: el agente mostrará un borrador y pedirá confirmación.')}{unavailableSavedPermissionCount > 0 && <> · {t(`${unavailableSavedPermissionCount} permessi non disponibili saranno rimossi al salvataggio.`, `${unavailableSavedPermissionCount} permisos no disponibles se quitarán al guardar.`)}</>}</p>
              {actions.isLoading ? <div className="h-16 animate-pulse rounded bg-muted/50" /> : actions.isError ? <p className="text-xs text-destructive" role="alert">{t('Elenco azioni non disponibile. Nessun permesso modificato.', 'Lista de acciones no disponible. No se modificaron permisos.')}</p> : !availableActions.length ? <p className="rounded border border-dashed border-border p-3 text-xs text-muted-foreground">{t('Nessuna azione disponibile.', 'No hay acciones disponibles.')}</p> :
                 <div className="space-y-4">{[...permissionGroups.map((group) => ({ id: group.id, label: group.label, items: group.items })), ...(otherActions.length ? [{ id: 'other', label: t('Altri', 'Otros'), items: otherActions }] : [])].filter((group) => group.items.length > 0).map((group) => <section key={group.id}><h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</h3><div className="grid gap-2 sm:grid-cols-2">{group.items.map((action) => {
                   return <label key={action.id} className="flex items-start gap-2 rounded-md border border-border p-3 text-sm">
                      <input type="checkbox" checked={f.allowedActions.includes(action.id)} onChange={(e) => setF((prev) => ({ ...prev, allowedActions: e.target.checked ? [...new Set([...prev.allowedActions, action.id])] : prev.allowedActions.filter((id) => id !== action.id) }))} data-testid={`checkbox-agent-action-${action.id}`} />
                      <span className="min-w-0"><span className="block font-medium">{actionLabel(action.id)}</span><span className="block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{action.category} · {action.id}</span><span className="mt-1 block text-[11px] text-muted-foreground">{action.available ? t('Disponibile · proposta soggetta a permesso', 'Disponible · propuesta sujeta a permiso') : t('Non disponibile', 'No disponible')}{action.requiresConfirmation ? ` · ${t('richiederà conferma', 'requerirá confirmación')}` : ''}</span></span>
                   </label>;
                 })}</div></section>)}</div>}
              </div>
            </details>
            {err && <p className="text-sm text-destructive sm:col-span-2" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button onClick={save} disabled={create.isPending || update.isPending} data-testid="button-save"><Save className="mr-1.5 h-4 w-4" />{current ? t('Aggiorna', 'Actualizar') : t('Salva', 'Guardar')}</Button>
              {current && <Button variant="ghost" onClick={() => setConfirm(true)} data-testid="button-delete"><Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>}
            </div>
          </div>
          {current && <section className="panel p-4" data-testid="panel-agent-instruction-versions">
            <div className="flex items-center justify-between gap-3"><div><div className="kicker">{t('Registro istruzioni', 'Historial de instrucciones')}</div><h3 className="font-semibold">{t('Versioni salvate', 'Versiones guardadas')}</h3></div><Button size="sm" variant="outline" onClick={() => versions.refetch()} disabled={versions.isFetching} data-testid="button-refresh-versions">{t('Aggiorna', 'Actualizar')}</Button></div>
            {versions.isLoading ? <div className="mt-3 h-12 animate-pulse rounded bg-muted/50" /> : versions.isError ? <p className="mt-3 text-sm text-destructive" role="alert">{t('Cronologia non disponibile.', 'Historial no disponible.')}</p> : !versions.data?.length ? <p className="mt-3 text-sm text-muted-foreground">{t('Nessuna versione registrata.', 'No hay versiones registradas.')}</p> : <ol className="mt-3 divide-y divide-border">{versions.data.map((version) => <li key={version.version} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0" data-testid={`row-instruction-version-${version.version}`}><div><span className="font-mono text-xs text-primary">v{version.version}</span><span className="ml-2 text-sm font-medium">{version.title}</span><p className="mt-1 max-w-2xl whitespace-pre-wrap text-xs text-muted-foreground">{version.instructions.slice(0, 220)}{version.instructions.length > 220 ? '…' : ''}</p></div><time className="font-mono text-[10px] text-muted-foreground">{new Date(version.createdAt).toLocaleString()}</time></li>)}</ol>}
            <p className="mt-2 text-[11px] text-muted-foreground">{t('Le versioni vengono registrate dal server al salvataggio. Le istruzioni scritte dall’utente non vengono tradotte.', 'El servidor registra las versiones al guardar. Las instrucciones escritas por el usuario no se traducen.')}</p>
          </section>}
          <ChatTest key={`${current?.id ?? 'new'}:${current?.updatedAt ?? ''}`} recordId={current?.id} recordVersion={current?.updatedAt} configured={settings.data?.configured} providerMode={settings.data?.providerMode}
            blocked={savedTools || isTools ? t('Gli agenti con strumenti non sono eseguibili: il test è disattivato.', 'Los agentes con herramientas no son ejecutables: la prueba está desactivada.')
              : current && (f.content !== (current.content ?? '') || f.context !== (current.context ?? '') || f.constraints !== (current.constraints ?? '')) ? t('Salva le istruzioni modificate prima di provare l’agente.', 'Guarda las instrucciones modificadas antes de probar el agente.') : undefined} />
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questo agente?', '¿Eliminar este agente?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
