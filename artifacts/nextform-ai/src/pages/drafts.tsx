import { useEffect, useState } from 'react';
import { Copy, FileText, Paperclip, Save, Send, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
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

type Doc = { id: string; fileName: string; fileSize: number; entityTitle: string };
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
const formatSize = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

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
  const [mail, setMail] = useState<{ to: string; subject: string; signature: string; savedSignature: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [mailErr, setMailErr] = useState('');
  const [docs, setDocs] = useState<Doc[]>([]);
  const [attached, setAttached] = useState<string[]>([]);
  const attachedBytes = docs.filter((d) => attached.includes(d.id)).reduce((sum, d) => sum + d.fileSize, 0);
  const attachmentsTooLarge = attachedBytes > MAX_ATTACHMENT_BYTES;
  const toggleAttachment = (id: string) => setAttached((prev) => prev.includes(id)
    ? prev.filter((x) => x !== id)
    : prev.length >= MAX_ATTACHMENTS ? prev : [...prev, id]);
  const loadDocs = async () => {
    const queries = [f.clientId && `clientId=${encodeURIComponent(f.clientId)}`, f.projectId && `projectId=${encodeURIComponent(f.projectId)}`].filter(Boolean) as string[];
    const lists = await Promise.all(queries.map((q) => fetch(`/api/documents?${q}&limit=50`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : [])).catch(() => [])));
    const seen = new Set<string>();
    return (lists.flat() as Doc[]).filter((d) => d && typeof d.id === 'string' && !seen.has(d.id) && (seen.add(d.id), true));
  };

  const openSend = async () => {
    const client = clients.data?.find((c) => c.id === f.clientId);
    setMailErr('');
    const saved = await fetch('/api/integration-hub/outlook-email/signature', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { signature: '' })).then((d) => String(d?.signature ?? '')).catch(() => '');
    setAttached([]);
    setDocs(await loadDocs());
    setMail({ to: client?.email ?? '', subject: f.title, signature: saved, savedSignature: saved });
  };
  const sendMessages: Record<string, [string, string]> = {
    INTEGRATION_NOT_CONNECTED: ['Outlook non è collegato. Collegalo in Connessioni.', 'Outlook no está conectado. Conéctalo en Conexiones.'],
    INTEGRATION_TOKEN_EXPIRED: ['La connessione Outlook è scaduta. Ricollegala in Connessioni.', 'La conexión de Outlook ha caducado. Vuelve a conectarla en Conexiones.'],
    OUTLOOK_SEND_PERMISSION_REQUIRED: ['Manca il permesso di invio. Ricollega Outlook in Connessioni.', 'Falta el permiso de envío. Vuelve a conectar Outlook en Conexiones.'],
    OUTLOOK_SEND_NOT_ALLOWED_IN_TEST_SCOPE: ['Invio disattivato in modalità dati di prova.', 'Envío desactivado en modo de datos de prueba.'],
    INVALID_EMAIL_INPUT: ['Controlla destinatario, oggetto e testo.', 'Revisa destinatario, asunto y texto.'],
    ATTACHMENT_NOT_FOUND: ['Un allegato non è più disponibile. Riapri la finestra.', 'Un adjunto ya no está disponible. Vuelve a abrir la ventana.'],
    ATTACHMENTS_TOO_LARGE: ['Allegati troppo grandi: massimo 3 MB in totale.', 'Adjuntos demasiado grandes: máximo 3 MB en total.'],
    ATTACHMENT_STORAGE_UNAVAILABLE: ['Impossibile leggere gli allegati dall’archivio. Riprova.', 'No se pudieron leer los adjuntos del almacenamiento. Inténtalo de nuevo.'],
  };
  const send = async () => {
    if (!mail) return;
    setSending(true); setMailErr('');
    try {
      if (mail.signature.trim() !== mail.savedSignature.trim()) {
        const saved = await fetch('/api/integration-hub/outlook-email/signature', {
          method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ signature: mail.signature }),
        });
        if (!saved.ok) { setMailErr(t('Impossibile salvare la firma.', 'No se ha podido guardar la firma.')); return; }
      }
      const response = await fetch('/api/integration-hub/outlook-email/send', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ to: mail.to.trim(), subject: mail.subject.trim(), body: f.content, ...(attached.length ? { attachmentIds: attached } : {}), confirmed: true }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const m = sendMessages[data?.error];
        setMailErr(m ? t(...m) : t('Invio non riuscito. Riprova.', 'El envío ha fallado. Inténtalo de nuevo.'));
        return;
      }
      setMail(null);
      toast({ title: t('Email inviata da Outlook a ', 'Correo enviado desde Outlook a ') + mail.to.trim()
        + (attached.length ? t(` con ${attached.length} allegati`, ` con ${attached.length} adjuntos`) : '') });
    } catch {
      setMailErr(t('Server non raggiungibile.', 'No se puede conectar con el servidor.'));
    } finally {
      setSending(false);
    }
  };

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
        t('Cordiali saluti,', 'Un cordial saludo,'), t('[Nome]', '[Nombre]'), ...(tone ? ['', '(' + t('tono: ', 'tono: ') + tone + ')'] : [])].join('\n');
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
        desc={t('Prepara, modifica e copia i tuoi testi.', 'Prepara, edita y copia tus textos.')} />
      <p className="mb-4 -mt-3 text-xs text-muted-foreground">{t('Le bozze non vengono inviate finché non premi «Invia con Outlook» e confermi.', 'Los borradores no se envían hasta que pulsas «Enviar con Outlook» y confirmas.')}</p>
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
            <Button variant="outline" disabled={!f.content.trim()} onClick={openSend} data-testid="button-send-outlook"><Send className="mr-1.5 h-4 w-4" />{t('Invia con Outlook', 'Enviar con Outlook')}</Button>
            {current && <Button variant="ghost" onClick={() => setConfirm(true)} data-testid="button-delete"><Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>}
          </div>
        </div>
      </div>
      <Dialog open={mail !== null} onOpenChange={(open) => { if (!open && !sending) setMail(null); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('Inviare con Outlook?', '¿Enviar con Outlook?')}</DialogTitle>
            <DialogDescription>{t('L’email parte subito dalla tua casella Outlook e resta tra gli elementi inviati. Non si può annullare.', 'El correo sale de inmediato desde tu buzón de Outlook y queda en Enviados. No se puede deshacer.')}</DialogDescription>
          </DialogHeader>
          {mail && <div className="grid gap-3">
            <Field label={t('A', 'Para')}><Input type="email" value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} placeholder="cliente@ejemplo.com" data-testid="input-mail-to" /></Field>
            <Field label={t('Oggetto', 'Asunto')}><Input value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} data-testid="input-mail-subject" /></Field>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-xs">{f.content}</pre>
            <Field label={t('Allegati (documenti del cliente e del progetto)', 'Adjuntos (documentos del cliente y del proyecto)')}>
              {docs.length ? <div className="grid max-h-40 gap-1 overflow-auto rounded-md border border-border p-2" data-testid="mail-attachments">
                {docs.map((d) => <label key={d.id} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={attached.includes(d.id)} onChange={() => toggleAttachment(d.id)}
                    disabled={!attached.includes(d.id) && attached.length >= MAX_ATTACHMENTS} data-testid={`checkbox-attach-${d.id}`} />
                  <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{d.fileName}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{formatSize(d.fileSize)}</span>
                </label>)}
              </div> : <p className="text-xs text-muted-foreground">{f.clientId || f.projectId
                ? t('Nessun documento caricato per questo cliente o progetto.', 'No hay documentos subidos para este cliente o proyecto.')
                : t('Scegli un cliente o un progetto nella bozza per allegare i suoi documenti.', 'Elige un cliente o un proyecto en el borrador para adjuntar sus documentos.')}</p>}
              {attached.length > 0 && <p className={`mt-1 text-xs ${attachmentsTooLarge ? 'text-destructive' : 'text-muted-foreground'}`}>
                {attached.length}/{MAX_ATTACHMENTS} · {formatSize(attachedBytes)} {t('su 3 MB massimi', 'de 3 MB máximo')}
              </p>}
            </Field>
            <Field label={t('Firma (sotto il logo, salvata per i prossimi invii)', 'Firma (bajo el logo, se guarda para los próximos envíos)')}>
              <Textarea rows={4} maxLength={2000} value={mail.signature} onChange={(e) => setMail({ ...mail, signature: e.target.value })}
                placeholder={t('Nome Cognome\nRuolo · NEXTFORM AI\n+39 ...\nsito web', 'Nombre Apellido\nCargo · NEXTFORM AI\n+34 ...\nsitio web')} data-testid="input-mail-signature" />
            </Field>
            {mailErr && <p role="alert" className="text-sm text-destructive">{mailErr}</p>}
          </div>}
          <DialogFooter>
            <Button variant="ghost" disabled={sending} onClick={() => setMail(null)}>{t('Annulla', 'Cancelar')}</Button>
            <Button disabled={sending || attachmentsTooLarge || !mail?.to.trim() || !mail?.subject.trim()} onClick={send} data-testid="button-confirm-send"><Send className="mr-1.5 h-4 w-4" />{sending ? t('Invio…', 'Enviando…') : t('Invia ora', 'Enviar ahora')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} onConfirm={remove} title={t('Eliminare questa bozza?', '¿Eliminar este borrador?')} desc={current?.title ?? ''} confirmLabel={t('Elimina', 'Eliminar')} />
    </div>
  );
}
