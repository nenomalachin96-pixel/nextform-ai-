import { useEffect, useState } from 'react';
import { Copy, FileText, Save, Trash2 } from 'lucide-react';
import {
  getListRecordsQueryKey, useCreateRecord, useDeleteRecord, useListRecords, useUpdateRecord, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { RecordList } from '@/components/record-list';
import { ConfirmDialog, copyText, Field, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg } from '@/lib/records';
import { useDebounced, useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';

type F = { title: string; draftType: string; clientId: string; projectId: string; objective: string; tone: string; content: string };
const empty = (): F => ({ title: '', draftType: 'message', clientId: '', projectId: '', objective: '', tone: '', content: '' });

export default function Drafts() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const invalidate = useInvalidate();
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim());
  const params = dq ? { kind: 'draft' as const, search: dq } : { kind: 'draft' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params) } });
  const cp = { kind: 'client' as const };
  const pp = { kind: 'project' as const };
  const clients = useListRecords(cp, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(cp) } });
  const projects = useListRecords(pp, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(pp) } });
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
    setF({ title: r.title, draftType: r.draftType ?? 'message', clientId: r.clientId ?? '', projectId: r.projectId ?? '', objective: r.objective ?? '', tone: r.tone ?? '', content: r.content ?? '' });
  };
  const fresh = () => { setCurrent(null); setF(empty()); setErr(''); };

  const template = () => {
    const client = clients.data?.find((c) => c.id === f.clientId)?.title || t('[Nome cliente]', '[Nombre del cliente]');
    const project = projects.data?.find((p) => p.id === f.projectId)?.title;
    const obj = f.objective.trim() || t('[obiettivo]', '[objetivo]');
    const tone = f.tone.trim();
    const text = f.draftType === 'offer'
      ? [t('OFFERTA: ', 'OFERTA: ') + (project || f.title || t('[titolo]', '[título]')), '',
        t('Destinatario: ', 'Destinatario: ') + client, '',
        t('1. Contesto e obiettivo', '1. Contexto y objetivo'), obj, '',
        t('2. Attività previste', '2. Actividades previstas'), '- [...]', '',
        t('3. Tempi', '3. Plazos'), '[...]', '',
        t('4. Condizioni economiche', '4. Condiciones económicas'), '[...]', '',
        t('5. Validità', '5. Validez'), '[...]', ...(tone ? ['', t('Tono: ', 'Tono: ') + tone] : [])].join('\n')
      : [t('Gentile ' + client + ',', 'Estimado/a ' + client + ','), '',
        t('ti scrivo per ' + obj + (project ? ' (progetto: ' + project + ')' : '') + '.', 'te escribo para ' + obj + (project ? ' (proyecto: ' + project + ')' : '') + '.'), '',
        '[...]', '',
        t('Resto a disposizione per qualsiasi chiarimento.', 'Quedo a tu disposición para cualquier aclaración.'), '',
        t('Cordiali saluti,', 'Un cordial saludo,'), 'Stefano', ...(tone ? ['', '(' + t('tono: ', 'tono: ') + tone + ')'] : [])].join('\n');
    set('content', text);
  };
  const save = () => {
    if (!f.title.trim()) { setErr(t('Il titolo è obbligatorio.', 'El título es obligatorio.')); return; }
    const body = clean({ ...f, kind: 'draft' as const }) as unknown as RecordInput;
    const ok = (r: WorkRecord) => { invalidate(); setCurrent(r); setErr(''); toast({ title: t('Bozza salvata (non inviata)', 'Borrador guardado (no enviado)') }); };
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

  return (
    <div>
      <PageHeader kicker={t('Preparazione', 'Preparación')} title={t('Bozze di messaggi e offerte', 'Borradores de mensajes y ofertas')}
        desc={t('Prepara testi con modelli deterministici modificabili. Nulla viene inviato: copia il testo e usalo nel tuo strumento.', 'Prepara textos con plantillas deterministas editables. No se envía nada: copia el texto y úsalo en tu herramienta.')} />
      <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
        <RecordList items={list.data} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} selected={current?.id ?? null}
          onSelect={select} onNew={fresh} search={search} onSearch={setSearch} testid="draft" />
        <div className="panel grid gap-4 p-4 sm:grid-cols-2 rise">
          <Field label={t('Titolo', 'Título') + ' *'}><Input value={f.title} onChange={(e) => set('title', e.target.value)} data-testid="input-title" /></Field>
          <Field label={t('Tipo', 'Tipo')}>
            <Pick value={f.draftType} onChange={(v) => set('draftType', v)} testid="select-draftType" options={[{ value: 'message', label: t('Messaggio', 'Mensaje') }, { value: 'offer', label: t('Offerta', 'Oferta') }]} />
          </Field>
          <Field label={t('Cliente', 'Cliente')}><Pick value={f.clientId} onChange={(v) => set('clientId', v)} allowNone={t('Nessun cliente', 'Sin cliente')} options={(clients.data ?? []).map((c) => ({ value: c.id, label: c.title }))} testid="select-clientId" /></Field>
          <Field label={t('Progetto', 'Proyecto')}><Pick value={f.projectId} onChange={(v) => set('projectId', v)} allowNone={t('Nessun progetto', 'Sin proyecto')} options={(projects.data ?? []).map((c) => ({ value: c.id, label: c.title }))} testid="select-projectId" /></Field>
          <Field label={t('Obiettivo', 'Objetivo')}><Input value={f.objective} onChange={(e) => set('objective', e.target.value)} data-testid="input-objective" /></Field>
          <Field label={t('Tono', 'Tono')}><Input value={f.tone} onChange={(e) => set('tone', e.target.value)} data-testid="input-tone" /></Field>
          <div className="sm:col-span-2"><Button variant="secondary" onClick={template} data-testid="button-template"><FileText className="mr-1.5 h-4 w-4" />{t('Genera dal modello', 'Generar desde la plantilla')}</Button></div>
          <div className="sm:col-span-2"><Field label={t('Testo (modificabile)', 'Texto (editable)')}><Textarea rows={14} className="font-mono text-sm" value={f.content} onChange={(e) => set('content', e.target.value)} data-testid="input-content" /></Field></div>
          {err && <p className="text-sm text-destructive sm:col-span-2" role="alert" data-testid="text-form-error">{err}</p>}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button onClick={save} disabled={create.isPending || update.isPending} data-testid="button-save"><Save className="mr-1.5 h-4 w-4" />{current ? t('Aggiorna', 'Actualizar') : t('Salva', 'Guardar')}</Button>
            <Button variant="outline" disabled={!f.content} data-testid="button-copy"
              onClick={() => copyText(f.content).then(() => toast({ title: t('Copiato', 'Copiado') }), () => toast({ variant: 'destructive', title: t('Copia non riuscita', 'Copia fallida') }))}><Copy className="mr-1.5 h-4 w-4" />{t('Copia', 'Copiar')}</Button>
            {current && <Button variant="ghost" onClick={() => setConfirm(true)} data-testid="button-delete"><Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>}
          </div>
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questa bozza?', '¿Eliminar este borrador?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
