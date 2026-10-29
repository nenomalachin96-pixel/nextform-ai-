import { useState, type ReactNode } from 'react';
import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  useCreateRecord, useDeleteRecord, useListRecords, useUpdateRecord, getListRecordsQueryKey,
  type RecordInput, type RecordKind, type WorkRecord,
} from '@workspace/api-client-react';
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

export type FieldDef = {
  key: keyof RecordInput; label: [string, string]; type?: 'text' | 'textarea' | 'date' | 'url';
  required?: boolean; options?: { value: string; label: [string, string] }[]; wide?: boolean;
};

type Props = {
  kind: RecordKind; fields: FieldDef[]; kicker: [string, string]; heading: [string, string]; desc: [string, string];
  newLabel: [string, string]; emptyTitle: [string, string]; emptyDesc: [string, string];
  withClient?: boolean; showDocuments?: boolean; extraActions?: ReactNode; testid: string;
  meta?: (r: WorkRecord) => string;
};

export function RecordManager(p: Props) {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: p.kind, search: dq } : { kind: p.kind };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const cp = { kind: 'client' as const };
  const clients = useListRecords(cp, { query: { enabled: signedIn && !!p.withClient, queryKey: getListRecordsQueryKey(cp) } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const del = useDeleteRecord();
  const [editing, setEditing] = useState<WorkRecord | 'new' | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [delTarget, setDelTarget] = useState<WorkRecord | null>(null);
  const [err, setErr] = useState('');

  const clientName = (id?: string) => clients.data?.find((c) => c.id === id)?.title;
  const open = (r: WorkRecord | 'new') => {
    const f: Record<string, string> = {};
    for (const fd of p.fields) {
      const v = r === 'new' ? '' : (r[fd.key] as string | undefined) ?? '';
      f[fd.key] = fd.type === 'date' ? String(v).slice(0, 10) : String(v);
    }
    f.clientId = r === 'new' ? '' : r.clientId ?? '';
    setForm(f); setErr(''); setEditing(r);
  };
  const missing = p.fields.some((fd) => fd.required && !(form[fd.key] ?? '').trim());
  const save = () => {
    if (missing) { setErr(t('Compila i campi obbligatori.', 'Completa los campos obligatorios.')); return; }
    const vals: Record<string, string> = { ...form };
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

  return (
    <div>
      <PageHeader kicker={t(...p.kicker)} title={t(...p.heading)} desc={t(...p.desc)} actions={<>
        {p.extraActions}
        <Button onClick={() => open('new')} data-testid={'button-new-' + p.testid}><Plus className="mr-1.5 h-4 w-4" />{t(...p.newLabel)}</Button>
      </>} />
      <div className="relative mb-4 max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" placeholder={t('Cerca...', 'Buscar...')} data-testid={'input-search-' + p.testid} />
      </div>
      {list.isLoading ? <LoadingRows /> : list.isError ? <ErrorBlock onRetry={() => list.refetch()} message={errMsg(list.error)} /> :
        !list.data?.length ? (
          <EmptyBlock title={dq ? t('Nessun risultato', 'Sin resultados') : t(...p.emptyTitle)} desc={dq ? undefined : t(...p.emptyDesc)}
            action={dq ? undefined : <Button variant="outline" onClick={() => open('new')} data-testid={'button-empty-new-' + p.testid}>{t(...p.newLabel)}</Button>} />
        ) : (
          <ul className="panel divide-y divide-border overflow-hidden rise">
            {list.data.map((r) => {
              const sub = [p.meta?.(r), p.withClient ? clientName(r.clientId) : undefined, r.dueDate ? new Date(r.dueDate).toLocaleDateString(locale) : undefined].filter(Boolean).join('  /  ');
              return (
                <li key={r.id} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40" data-testid={'row-' + p.testid + '-' + r.id}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium" data-testid={'text-title-' + r.id}>{r.title}</div>
                    {sub && <div className="truncate font-mono text-xs text-muted-foreground">{sub}</div>}
                  </div>
                  {r.status && <Badge variant="outline" className="shrink-0 font-mono text-[11px]">{statusLabel(r.status)}</Badge>}
                  <Button size="icon" variant="ghost" onClick={() => open(r)} aria-label={t('Modifica', 'Editar')} data-testid={'button-edit-' + r.id}><Pencil className="h-4 w-4" /></Button>
                  <Button size="icon" variant="ghost" onClick={() => setDelTarget(r)} aria-label={t('Elimina', 'Eliminar')} data-testid={'button-delete-' + r.id}><Trash2 className="h-4 w-4" /></Button>
                </li>
              );
            })}
          </ul>
        )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing === 'new' ? t(...p.newLabel) : t('Modifica record', 'Editar registro')}</DialogTitle>
            <DialogDescription>{t('Tutti i dati restano nel tuo archivio privato.', 'Todos los datos permanecen en tu archivo privado.')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {p.fields.map((fd) => (
              <div key={fd.key} className={fd.wide || fd.type === 'textarea' ? 'sm:col-span-2' : ''}>
                <Field label={t(...fd.label) + (fd.required ? ' *' : '')}>
                  {fd.options ? (
                    <Pick value={form[fd.key] ?? ''} onChange={(v) => setForm({ ...form, [fd.key]: v })} options={fd.options.map(lab)} allowNone="-" testid={'select-' + fd.key} />
                  ) : fd.type === 'textarea' ? (
                    <Textarea rows={4} value={form[fd.key] ?? ''} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} data-testid={'input-' + fd.key} />
                  ) : (
                    <Input type={fd.type === 'date' ? 'date' : 'text'} value={form[fd.key] ?? ''} onChange={(e) => setForm({ ...form, [fd.key]: e.target.value })} data-testid={'input-' + fd.key} />
                  )}
                </Field>
              </div>
            ))}
            {p.withClient && (
              <div className="sm:col-span-2">
                <Field label={t('Cliente', 'Cliente')}>
                  <Pick value={form.clientId ?? ''} onChange={(v) => setForm({ ...form, clientId: v })} allowNone={t('Nessun cliente', 'Sin cliente')}
                    options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.title }))} testid="select-clientId" />
                </Field>
              </div>
            )}
          </div>
          {p.showDocuments && editing !== 'new' && editing && (p.kind === 'client' || p.kind === 'project') && (
            <DocumentAttachments entityKind={p.kind} entityId={editing.id} />
          )}
          {err && <p className="text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)} data-testid="button-cancel">{t('Annulla', 'Cancelar')}</Button>
            <Button onClick={save} disabled={pending} data-testid="button-save">{pending ? t('Salvataggio...', 'Guardando...') : t('Salva', 'Guardar')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!delTarget} onOpenChange={(o) => !o && setDelTarget(null)} onConfirm={remove}
        title={t('Eliminare questo record?', '¿Eliminar este registro?')} desc={delTarget?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
