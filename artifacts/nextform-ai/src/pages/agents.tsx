import { useEffect, useState } from 'react';
import { Save, Trash2, TriangleAlert } from 'lucide-react';
import {
  getListRecordsQueryKey, useCreateRecord, useDeleteRecord, useGetSettings, getGetSettingsQueryKey,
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
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';

type F = { title: string; content: string; context: string; constraints: string; clientId: string; agentType: string };
const empty = (): F => ({ title: '', content: '', context: '', constraints: '', clientId: '', agentType: 'conversational' });

export default function Agents() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [, setLocation] = useLocation();
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: 'agent' as const, search: dq } : { kind: 'agent' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const cp = { kind: 'client' as const };
  const clients = useListRecords(cp, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(cp) } });
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const [current, setCurrent] = useState<WorkRecord | null>(null);
  const [f, setF] = useState<F>(empty());
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState('');
  const set = (k: keyof F, v: string) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (!current || !list.data) return;
    const fr = list.data.find((r) => r.id === current.id);
    if (fr && fr.updatedAt !== current.updatedAt) setCurrent(fr);
  }, [list.data, current]);

  const select = (r: WorkRecord) => {
    setCurrent(r); setErr('');
    setF({ title: r.title, content: r.content ?? '', context: r.context ?? '', constraints: r.constraints ?? '', clientId: r.clientId ?? '', agentType: r.agentType ?? 'conversational' });
  };
  const fresh = () => { setCurrent(null); setF(empty()); setErr(''); };
  const save = () => {
    if (!f.title.trim()) { setErr(t('Il titolo è obbligatorio.', 'El título es obligatorio.')); return; }
    const body = clean({ ...f, kind: 'agent' as const }) as unknown as RecordInput;
    const ok = (r: WorkRecord) => { invalidate(); setCurrent(r); setErr(''); toast({ title: t('Agente salvato', 'Agente guardado') }); };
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
    setLocation(`/agents/${encodeURIComponent(agent.id)}/chat`);
  };
  const isTools = (current?.agentType ?? f.agentType) === 'tools';
  const savedTools = current?.agentType === 'tools';

  return (
    <div>
      <PageHeader kicker={t('Costruttore', 'Constructor')} title={t('Agenti testuali', 'Agentes textuales')}
        desc={t('Definisci istruzioni, documentazione di contesto e vincoli. Gli agenti sono solo testo: nessuna azione esterna viene eseguita.', 'Define instrucciones, documentación de contexto y restricciones. Los agentes son solo texto: no se ejecuta ninguna acción externa.')} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <RecordList items={list.data} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} selected={current?.id ?? null}
          onSelect={select} onNew={fresh} search={search} onSearch={setSearch} testid="agent"
          onChat={openSavedChat} />
        <div className="space-y-5 rise">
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
            {err && <p className="text-sm text-destructive sm:col-span-2" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button onClick={save} disabled={create.isPending || update.isPending} data-testid="button-save"><Save className="mr-1.5 h-4 w-4" />{current ? t('Aggiorna', 'Actualizar') : t('Salva', 'Guardar')}</Button>
              {current && <Button variant="ghost" onClick={() => setConfirm(true)} data-testid="button-delete"><Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>}
            </div>
          </div>
          <ChatTest key={current?.id ?? 'new'} recordId={current?.id} configured={settings.data?.configured} providerMode={settings.data?.providerMode}
            blocked={savedTools || isTools ? t('Gli agenti con strumenti non sono eseguibili: il test è disattivato.', 'Los agentes con herramientas no son ejecutables: la prueba está desactivada.') : undefined} />
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questo agente?', '¿Eliminar este agente?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
