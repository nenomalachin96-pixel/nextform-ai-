import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Bot, Copy, RotateCcw, Save, Trash2, Wand2 } from 'lucide-react';
import {
  getListRecordsQueryKey, useCreateRecord, useDeleteRecord, useGetSettings, getGetSettingsQueryKey,
  useListRecords, useUpdateRecord, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ChatTest } from '@/components/chat-test';
import { RecordList } from '@/components/record-list';
import { ConfirmDialog, copyText, Field, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg } from '@/lib/records';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { agentFromPromptUrl, promptForm, promptHasChanges, type PromptForm } from '@/lib/prompt-agent-workflow';

export default function Prompts() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const [, setLocation] = useLocation();
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: 'prompt' as const, search: dq } : { kind: 'prompt' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const companyParams = { kind: 'client' as const };
  const companies = useListRecords(companyParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(companyParams) } });
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const [current, setCurrent] = useState<WorkRecord | null>(null);
  const [f, setF] = useState<PromptForm>(() => promptForm());
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const [pendingSelection, setPendingSelection] = useState<WorkRecord | 'new' | null>(null);
  const [companyContextNotice, setCompanyContextNotice] = useState(false);
  const editRevision = useRef(0);
  const saveLock = useRef(false);
  const dirty = promptHasChanges(f, current);
  const saving = create.isPending || update.isPending;
  const requestedPromptOpen = useRef<string | null>(null);
  const listed = useRef(list.data);
  listed.current = list.data;

  // keep current record (versions etc.) in sync with the list after saves
  useEffect(() => {
    if (!current || !list.data) return;
    const fresh = list.data.find((r) => r.id === current.id);
    if (fresh && Date.parse(fresh.updatedAt) > Date.parse(current.updatedAt)) setCurrent(fresh);
  }, [list.data, current]);

  const select = (r: WorkRecord) => {
    setCurrent(r); setErr(''); setCompanyContextNotice(false);
    editRevision.current += 1;
    setF(promptForm(r));
  };
  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get('open');
    if (!requestedId || !signedIn || !list.data || requestedPromptOpen.current === requestedId) return;
    const requestedRecord = list.data.find((record) => record.id === requestedId);
    if (!requestedRecord) {
      if (dq) setSearch('');
      return;
    }
    requestedPromptOpen.current = requestedId;
    select(requestedRecord);
    setLocation('/prompts');
  }, [dq, list.data, setLocation, signedIn]);
  const fresh = () => { editRevision.current += 1; setCurrent(null); setF(promptForm()); setErr(''); setCompanyContextNotice(false); };
  const choose = (next: WorkRecord | 'new') => {
    if (saveLock.current) return;
    if (dirty) { setPendingSelection(next); return; }
    if (next === 'new') fresh(); else select(next);
  };
  const set = (k: keyof PromptForm, v: string) => { editRevision.current += 1; setF((p) => ({ ...p, [k]: v })); };
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const chooseCompany = (id: string) => {
    editRevision.current += 1;
    const company = companies.data?.find((record) => record.id === id);
    setCompanyContextNotice(!!f.context && f.clientId !== id);
    setF((previous) => ({ ...previous, clientId: id,
      context: previous.context || (company ? [company.title, company.content, company.context].filter(Boolean).join('\n\n') : ''),
    }));
  };

  const compose = () => {
    const parts: string[] = [];
    const add = (h: string, v: string) => { if (v.trim()) parts.push('## ' + h + '\n' + v.trim()); };
    add(t('Ruolo e obiettivo', 'Rol y objetivo'), f.objective);
    add(t('Contesto', 'Contexto'), f.context);
    add(t('Pubblico', 'Audiencia'), f.audience);
    add(t('Tono', 'Tono'), f.tone);
    add(t('Vincoli', 'Restricciones'), f.constraints);
    add(t('Formato di output', 'Formato de salida'), f.format);
    if (!parts.length) { setErr(t('Compila almeno un campo guida per comporre il prompt.', 'Completa al menos un campo guía para componer el prompt.')); return; }
    setErr('');
    set('content', parts.join('\n\n'));
  };

  const save = (next: 'save' | 'agent' = 'save') => {
    if (saveLock.current) return;
    if (!f.title.trim()) { setErr(t('Il titolo è obbligatorio.', 'El título es obligatorio.')); return; }
    if (next === 'agent' && !f.content.trim()) { setErr(t('Scrivi o componi le istruzioni prima di creare l’agente.', 'Escribe o compón las instrucciones antes de crear el agente.')); return; }
    if (next === 'agent' && current && !dirty) { setLocation(agentFromPromptUrl(current)); return; }
    const revision = editRevision.current;
    saveLock.current = true;
    const body = clean({ ...(current ? { projectId: current.projectId, status: current.status } : {}), ...f, kind: 'prompt' as const }) as RecordInput;
    const ok = (r: WorkRecord) => {
      invalidate(); setCurrent(r); setErr('');
      // Edits made while saving remain in the editor and must not be discarded by navigation.
      if (revision === editRevision.current) {
        setF(promptForm(r));
        if (next === 'agent') { setLocation(agentFromPromptUrl(r)); return; }
      }
      toast({ title: t('Prompt salvato', 'Prompt guardado') });
    };
    const bad = (e: unknown) => setErr(duplicateRecordIdFromError(e)
      ? t('Esiste già un prompt con questo titolo. Apri o modifica quello esistente.', 'Ya existe un prompt con este título. Abre o modifica el existente.')
      : errMsg(e));
    const callbacks = { onSuccess: ok, onError: bad, onSettled: () => { saveLock.current = false; } };
    if (current) update.mutate({ id: current.id, data: body }, callbacks);
    else create.mutate({ data: body }, callbacks);
  };
  const remove = () => {
    if (!current) return;
    del.mutate({ id: current.id }, {
      onSuccess: () => { invalidate(); fresh(); toast({ title: t('Eliminato', 'Eliminado') }); },
      onError: (e) => toast({ variant: 'destructive', title: errMsg(e) }),
    });
  };
  const versions = [...(current?.versions ?? [])].reverse();

  return (
    <div>
      <PageHeader kicker={t('Laboratorio', 'Laboratorio')} title={t('Laboratorio prompt', 'Laboratorio de prompts')}
        desc={t('Parti dall’azienda, prepara le istruzioni e trasformale in un agente.', 'Empieza por la empresa, prepara las instrucciones y conviértelas en un agente.')} />
      <ol className="mb-5 grid gap-2 text-sm sm:grid-cols-3" aria-label={t('Percorso di creazione', 'Proceso de creación')}>
        {[t('1 · Azienda e obiettivo', '1 · Empresa y objetivo'), t('2 · Istruzioni e prova', '2 · Instrucciones y prueba'), t('3 · Crea agente', '3 · Crear agente')].map((step) => <li key={step} className="rounded border border-border p-3">{step}</li>)}
      </ol>
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <RecordList items={list.data} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} selected={current?.id ?? null}
          onSelect={(record) => choose(record)} onNew={() => choose('new')} search={search} onSearch={setSearch} testid="prompt" />
        <div className="space-y-5 rise">
          <div className="panel grid gap-4 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label={t('Azienda associata', 'Empresa asociada')}><Pick value={f.clientId} onChange={chooseCompany} allowNone={t('Nessuna azienda', 'Sin empresa')} options={(companies.data ?? []).map((company) => ({ value: company.id, label: company.title }))} testid="select-prompt-company" /></Field>
              <p className="mt-1 text-xs text-muted-foreground">{t('Il contesto disponibile viene proposto se il campo è vuoto. Le tue istruzioni restano modificabili.', 'El contexto disponible se propone si el campo está vacío. Puedes editar las instrucciones.')}</p>
              {companyContextNotice && <p className="mt-2 text-sm text-primary" role="status">{t('Hai cambiato azienda. Il testo del contesto è stato conservato: verifica che riguardi l’azienda selezionata.', 'Has cambiado de empresa. Se ha conservado el contexto: comprueba que corresponda a la empresa seleccionada.')}</p>}
              {companies.isError && <p className="mt-1 text-xs text-destructive" role="alert">{t('Aziende non disponibili. Puoi continuare a scrivere e riprovare il caricamento.', 'Empresas no disponibles. Puedes seguir escribiendo y reintentar la carga.')} <button type="button" className="underline" onClick={() => companies.refetch()}>{t('Riprova', 'Reintentar')}</button></p>}
            </div>
            <div className="sm:col-span-2"><Field label={t('Titolo', 'Título') + ' *'}><Input value={f.title} onChange={(e) => set('title', e.target.value)} data-testid="input-title" /></Field></div>
            <Field label={t('Obiettivo', 'Objetivo')}><Textarea rows={3} value={f.objective} onChange={(e) => set('objective', e.target.value)} data-testid="input-objective" /></Field>
            <Field label={t('Contesto', 'Contexto')}><Textarea rows={3} value={f.context} onChange={(e) => set('context', e.target.value)} data-testid="input-context" /></Field>
            <Field label={t('Pubblico', 'Audiencia')}><Input value={f.audience} onChange={(e) => set('audience', e.target.value)} data-testid="input-audience" /></Field>
            <Field label={t('Tono', 'Tono')}><Input value={f.tone} onChange={(e) => set('tone', e.target.value)} data-testid="input-tone" /></Field>
            <Field label={t('Vincoli', 'Restricciones')}><Textarea rows={2} value={f.constraints} onChange={(e) => set('constraints', e.target.value)} data-testid="input-constraints" /></Field>
            <Field label={t('Formato', 'Formato')}><Textarea rows={2} value={f.format} onChange={(e) => set('format', e.target.value)} data-testid="input-format" /></Field>
            <div className="sm:col-span-2"><Button variant="secondary" onClick={compose} data-testid="button-compose"><Wand2 className="mr-1.5 h-4 w-4" />{t('Componi prompt', 'Componer prompt')}</Button><p className="mt-2 text-xs text-muted-foreground">{t('Compone i campi guida senza chiamate IA. Puoi modificare il testo prima della prova.', 'Combina los campos guía sin llamadas a IA. Puedes editar el texto antes de probarlo.')}</p></div>
          </div>
          <div className="panel p-4">
            <Field label={t('Contenuto del prompt (modificabile)', 'Contenido del prompt (editable)')}>
              <Textarea rows={14} className="font-mono text-sm" value={f.content} onChange={(e) => set('content', e.target.value)} data-testid="input-content" />
            </Field>
            {err && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => save()} disabled={saving} data-testid="button-save"><Save className="mr-1.5 h-4 w-4" />{saving ? t('Salvataggio…', 'Guardando…') : current ? t('Aggiorna', 'Actualizar') : t('Salva', 'Guardar')}</Button>
              <Button variant="secondary" onClick={() => save('agent')} disabled={saving || !f.content.trim()} data-testid="button-create-agent-from-prompt"><Bot className="mr-1.5 h-4 w-4" />{dirty || !current ? t('Salva e crea agente', 'Guardar y crear agente') : t('Crea agente', 'Crear agente')}</Button>
              <Button variant="outline" disabled={!f.content} data-testid="button-copy"
                onClick={() => copyText(f.content).then(() => toast({ title: t('Copiato', 'Copiado') }), () => toast({ variant: 'destructive', title: t('Copia non riuscita', 'Copia fallida') }))}><Copy className="mr-1.5 h-4 w-4" />{t('Copia', 'Copiar')}</Button>
              {current && <Button variant="ghost" onClick={() => setConfirm(true)} data-testid="button-delete"><Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>}
            </div>
          </div>
          {current && (
            <div className="panel p-4" data-testid="panel-versions">
              <div className="kicker mb-3">{t('Versioni', 'Versiones')}</div>
              {!versions.length ? <p className="text-sm text-muted-foreground">{t('Nessuna versione precedente.', 'Sin versiones anteriores.')}</p> : (
                <ul className="divide-y divide-border">
                  {versions.map((v, i) => (
                    <li key={v.savedAt + i} className="flex items-center gap-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-xs text-muted-foreground">{new Date(v.savedAt).toLocaleString(locale)}</div>
                        <div className="truncate text-sm">{v.content.slice(0, 120) || '-'}</div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => { set('content', v.content); toast({ title: t('Versione caricata nell\'editor, non ancora salvata', 'Versión cargada en el editor, aún sin guardar') }); }} data-testid={'button-restore-' + i}>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" />{t('Ripristina', 'Restaurar')}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {dirty && current && <p className="rounded border border-primary/30 p-3 text-sm" role="status" data-testid="text-prompt-unsaved">{t('Hai modifiche da salvare. La prova riprenderà sulla nuova versione dopo il salvataggio.', 'Tienes cambios sin guardar. La prueba usará la nueva versión después de guardarla.')}</p>}
          <ChatTest key={`${current?.id ?? 'new'}:${current?.updatedAt ?? ''}`} recordId={current?.id} recordVersion={current?.updatedAt} configured={settings.data?.configured} providerMode={settings.data?.providerMode}
            blocked={dirty && current ? t('Salva le modifiche prima di provare questo prompt.', 'Guarda los cambios antes de probar este prompt.') : saving ? t('Attendi il salvataggio.', 'Espera a que se guarde.') : undefined} />
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questo prompt?', '¿Eliminar este prompt?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
      <ConfirmDialog open={pendingSelection !== null} onOpenChange={(open) => { if (!open) setPendingSelection(null); }}
        onConfirm={() => { const next = pendingSelection; setPendingSelection(null); if (next === 'new') fresh(); else if (next) select(next); }}
        title={t('Scartare le modifiche non salvate?', '¿Descartar los cambios sin guardar?')} desc={t('Puoi annullare per tornare all’editor e salvare il lavoro.', 'Puedes cancelar para volver al editor y guardar el trabajo.')} confirmLabel={t('Scarta modifiche', 'Descartar cambios')} />
    </div>
  );
}
