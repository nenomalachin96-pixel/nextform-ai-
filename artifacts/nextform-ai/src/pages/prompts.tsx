import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Copy, RotateCcw, Save, Trash2, Wand2 } from 'lucide-react';
import {
  getListRecordsQueryKey, useCreateRecord, useDeleteRecord, useGetSettings, getGetSettingsQueryKey,
  useListRecords, useUpdateRecord, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ChatTest } from '@/components/chat-test';
import { RecordList } from '@/components/record-list';
import { ConfirmDialog, copyText, Field, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg } from '@/lib/records';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';

const KEYS = ['title', 'objective', 'context', 'audience', 'tone', 'constraints', 'format', 'content'] as const;
type F = Record<(typeof KEYS)[number], string>;
const empty = (): F => ({ title: '', objective: '', context: '', audience: '', tone: '', constraints: '', format: '', content: '' });

export default function Prompts() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const [, setLocation] = useLocation();
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: 'prompt' as const, search: dq } : { kind: 'prompt' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const [current, setCurrent] = useState<WorkRecord | null>(null);
  const [f, setF] = useState<F>(empty());
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const requestedPromptOpen = useRef<string | null>(null);
  const listed = useRef(list.data);
  listed.current = list.data;

  // keep current record (versions etc.) in sync with the list after saves
  useEffect(() => {
    if (!current || !list.data) return;
    const fresh = list.data.find((r) => r.id === current.id);
    if (fresh && fresh.updatedAt !== current.updatedAt) setCurrent(fresh);
  }, [list.data, current]);

  const select = (r: WorkRecord) => {
    setCurrent(r); setErr('');
    setF({ title: r.title, objective: r.objective ?? '', context: r.context ?? '', audience: r.audience ?? '', tone: r.tone ?? '', constraints: r.constraints ?? '', format: r.format ?? '', content: r.content ?? '' });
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
  const fresh = () => { setCurrent(null); setF(empty()); setErr(''); };
  const set = (k: keyof F, v: string) => setF((p) => ({ ...p, [k]: v }));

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

  const save = () => {
    if (!f.title.trim()) { setErr(t('Il titolo è obbligatorio.', 'El título es obligatorio.')); return; }
    const body = clean({ ...(current ? { clientId: current.clientId, projectId: current.projectId, status: current.status } : {}), ...f, kind: 'prompt' as const }) as RecordInput;
    const ok = (r: WorkRecord) => { invalidate(); setCurrent(r); setErr(''); toast({ title: t('Prompt salvato', 'Prompt guardado') }); };
    const bad = (e: unknown) => setErr(duplicateRecordIdFromError(e)
      ? t('Esiste già un prompt con questo titolo. Apri o modifica quello esistente.', 'Ya existe un prompt con este título. Abre o modifica el existente.')
      : errMsg(e));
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
  const versions = [...(current?.versions ?? [])].reverse();

  return (
    <div>
      <PageHeader kicker={t('Laboratorio', 'Laboratorio')} title={t('Laboratorio prompt', 'Laboratorio de prompts')}
        desc={t('Componi, testa e salva i tuoi prompt.', 'Compón, prueba y guarda tus prompts.')} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <RecordList items={list.data} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} selected={current?.id ?? null}
          onSelect={select} onNew={fresh} search={search} onSearch={setSearch} testid="prompt" />
        <div className="space-y-5 rise">
          <div className="panel grid gap-4 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label={t('Titolo', 'Título') + ' *'}><Input value={f.title} onChange={(e) => set('title', e.target.value)} data-testid="input-title" /></Field></div>
            <Field label={t('Obiettivo', 'Objetivo')}><Textarea rows={3} value={f.objective} onChange={(e) => set('objective', e.target.value)} data-testid="input-objective" /></Field>
            <Field label={t('Contesto', 'Contexto')}><Textarea rows={3} value={f.context} onChange={(e) => set('context', e.target.value)} data-testid="input-context" /></Field>
            <Field label={t('Pubblico', 'Audiencia')}><Input value={f.audience} onChange={(e) => set('audience', e.target.value)} data-testid="input-audience" /></Field>
            <Field label={t('Tono', 'Tono')}><Input value={f.tone} onChange={(e) => set('tone', e.target.value)} data-testid="input-tone" /></Field>
            <Field label={t('Vincoli', 'Restricciones')}><Textarea rows={2} value={f.constraints} onChange={(e) => set('constraints', e.target.value)} data-testid="input-constraints" /></Field>
            <Field label={t('Formato', 'Formato')}><Textarea rows={2} value={f.format} onChange={(e) => set('format', e.target.value)} data-testid="input-format" /></Field>
            <div className="sm:col-span-2"><Button variant="secondary" onClick={compose} data-testid="button-compose"><Wand2 className="mr-1.5 h-4 w-4" />{t('Componi prompt', 'Componer prompt')}</Button></div>
          </div>
          <div className="panel p-4">
            <Field label={t('Contenuto del prompt (modificabile)', 'Contenido del prompt (editable)')}>
              <Textarea rows={14} className="font-mono text-sm" value={f.content} onChange={(e) => set('content', e.target.value)} data-testid="input-content" />
            </Field>
            {err && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={save} disabled={create.isPending || update.isPending} data-testid="button-save"><Save className="mr-1.5 h-4 w-4" />{current ? t('Aggiorna', 'Actualizar') : t('Salva', 'Guardar')}</Button>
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
          <ChatTest key={current?.id ?? 'new'} recordId={current?.id} configured={settings.data?.configured} />
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questo prompt?', '¿Eliminar este prompt?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
