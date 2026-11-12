import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, FileText, Image as ImageIcon, Plus, Trash2, Upload } from 'lucide-react';
import {
  deleteDocument, finalizeDocumentUpload, listDocuments, listPendingDocuments, requestDocumentUpload,
  type DocumentCategory, type DocumentEntityKind, type DocumentItem, type ListDocumentsParams,
  useListRecords,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog, EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useDebounced, useSignedIn } from '@/lib/use-auth-query';
import { PaginationControls } from '@/components/pagination-controls';
import { safeRequestDiagnostic } from '@/lib/safe-request-diagnostic';

const categories: { value: DocumentCategory; label: [string, string] }[] = [
  { value: 'invoice', label: ['Fattura', 'Factura'] },
  { value: 'payment', label: ['Pagamento', 'Pago'] },
  { value: 'contract', label: ['Contratto', 'Contrato'] },
  { value: 'quote', label: ['Preventivo', 'Presupuesto'] },
  { value: 'client_document', label: ['Documento cliente', 'Documento del cliente'] },
  { value: 'image', label: ['Immagine', 'Imagen'] },
  { value: 'other', label: ['Altro', 'Otro'] },
];

const acceptedFiles = '.png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.csv';
const maxBytes = 20 * 1024 * 1024;

function apiCode(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as { data?: { error?: unknown }; message?: unknown };
    if (typeof candidate.data?.error === 'string') return candidate.data.error;
    if (typeof candidate.message === 'string') return candidate.message;
  }
  return '';
}

function uploadError(error: unknown, t: (it: string, es: string) => string) {
  const code = apiCode(error);
  if (code.includes('FILE_TOO_LARGE')) return t('Il file supera il limite di 20 MB.', 'El archivo supera el límite de 20 MB.');
  if (code.includes('UNSUPPORTED_FILE_TYPE')) return t('Formato file non supportato. Scegli PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV.', 'Formato de archivo no compatible. Elige PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV.');
  if (code.includes('FILE_TYPE_MISMATCH')) return t('Il contenuto del file non corrisponde al formato dichiarato.', 'El contenido del archivo no coincide con el formato indicado.');
  if (code.includes('INVALID_DATE')) return t('Inserisci una data valida.', 'Introduce una fecha válida.');
  if (code.includes('UPLOAD_SIZE_MISMATCH')) return t('La dimensione del file caricato non corrisponde.', 'El tamaño del archivo cargado no coincide.');
  if (code.includes('UPLOAD_EXPIRED')) return t('Il caricamento è scaduto. Carica di nuovo il file.', 'La carga ha caducado. Vuelve a subir el archivo.');
  if (code.includes('DOCUMENT_STORAGE_UNAVAILABLE') || code.includes('OBJECT_STORAGE')) return t('Archivio file non disponibile. Riprova più tardi.', 'El archivo no está disponible. Inténtalo más tarde.');
  return t('Operazione non riuscita. Controlla la connessione e riprova.', 'No se pudo completar. Comprueba la conexión e inténtalo de nuevo.');
}

function uploadWithProgress(url: string, file: File, contentType: string, onProgress: (percent: number | null) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', contentType);
    request.upload.onprogress = (event) => {
      onProgress(event.lengthComputable && event.total > 0
        ? Math.min(100, Math.round((event.loaded / event.total) * 100))
        : null);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error('SIGNED_UPLOAD_FAILED'));
    };
    request.onerror = () => reject(new Error('SIGNED_UPLOAD_FAILED'));
    request.onabort = () => reject(new Error('SIGNED_UPLOAD_FAILED'));
    request.send(file);
  });
}

function entityKindLabel(kind: DocumentEntityKind, t: (it: string, es: string) => string) {
  if (kind === 'client') return t('Cliente', 'Cliente');
  if (kind === 'opportunity') return t('Opportunità', 'Oportunidad');
  return t('Progetto', 'Proyecto');
}

function entityUrl(kind: DocumentEntityKind, id: string) {
  const route = kind === 'client' ? 'clients' : kind === 'opportunity' ? 'opportunities' : 'projects';
  return `/${route}?open=${encodeURIComponent(id)}`;
}

function categoryLabel(category: DocumentCategory, t: (it: string, es: string) => string) {
  return t(...(categories.find((item) => item.value === category)?.label ?? ['Altro', 'Otro']));
}

function documentUrl(documentId: string, action: 'file' | 'download') {
  return `/api/documents/${encodeURIComponent(documentId)}/${action}`;
}

function DocumentCard({ document, onDeleted }: { document: DocumentItem; onDeleted: () => void }) {
  const { t, locale } = useI18n();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const canPreview = document.mimeType === 'application/pdf' || document.mimeType.startsWith('image/');
  const isImage = document.mimeType.startsWith('image/');

  const remove = async () => {
    setDeleting(true);
    setError('');
    try {
      await deleteDocument(document.id);
      setDeleteOpen(false);
      onDeleted();
    } catch (e) {
      setError(uploadError(e, t));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <article id={`document-card-${document.id}`} className="panel min-w-0 overflow-hidden" data-testid={`document-${document.id}`} data-document-id={document.id}>
      <div className="flex gap-3 p-3">
        {isImage ? (
          <button type="button" onClick={() => setPreviewOpen(true)} className="h-16 w-16 shrink-0 overflow-hidden rounded-md border border-border bg-muted" aria-label={t('Anteprima immagine', 'Vista previa de imagen')}>
            <img src={documentUrl(document.id, 'file')} alt={document.fileName} className="h-full w-full object-cover" loading="lazy" />
          </button>
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-primary">
            {document.mimeType === 'application/pdf' ? <FileText className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold" title={document.fileName}>{document.fileName}</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {categoryLabel(document.category, t)} · {new Date(`${document.documentDate}T00:00:00`).toLocaleDateString(locale)}
          </div>
          <div className="mt-1 truncate text-xs text-muted-foreground">
            {entityKindLabel(document.entityKind, t)}:{' '}
            {document.entityTitle ? (
              <a href={entityUrl(document.entityKind, document.entityId)} className="font-medium text-primary underline-offset-2 hover:underline" data-testid="document-record-link">
                {document.entityTitle}
              </a>
            ) : t('Record non più disponibile', 'Registro no disponible')}
          </div>
          <div className="text-xs text-muted-foreground">{(document.fileSize / 1024 / 1024).toFixed(2)} MB</div>
        </div>
      </div>
      {document.description && <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">{document.description}</p>}
      <div className="flex items-center justify-end gap-1 border-t border-border px-2 py-1.5">
        {canPreview && <Button type="button" size="icon" variant="ghost" onClick={() => setPreviewOpen(true)} aria-label={t('Anteprima', 'Vista previa')}><Eye className="h-4 w-4" /></Button>}
        <a href={documentUrl(document.id, 'download')} download={document.fileName} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground" aria-label={t('Scarica', 'Descargar')}>
          <Download className="h-4 w-4" />
        </a>
        <Button type="button" size="icon" variant="ghost" onClick={() => setDeleteOpen(true)} aria-label={t('Elimina allegato', 'Eliminar archivo')}><Trash2 className="h-4 w-4" /></Button>
      </div>
      {error && <p className="px-3 pb-2 text-xs text-destructive" role="alert">{error}</p>}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-h-[92dvh] sm:max-w-4xl">
          <DialogHeader><DialogTitle>{document.fileName}</DialogTitle><DialogDescription>{categoryLabel(document.category, t)}</DialogDescription></DialogHeader>
          {isImage ? (
            <div className="flex max-h-[70dvh] items-center justify-center overflow-auto rounded-md bg-black/20 p-2">
              <img src={documentUrl(document.id, 'file')} alt={document.fileName} className="max-h-[68dvh] max-w-full object-contain" />
            </div>
          ) : (
            <iframe title={document.fileName} src={documentUrl(document.id, 'file')} className="h-[70dvh] w-full rounded-md border border-border bg-background" />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={() => void remove()}
        title={t('Eliminare questo allegato?', '¿Eliminar este archivo?')} desc={document.fileName}
        confirmLabel={deleting ? t('Eliminazione…', 'Eliminando…') : t('Elimina', 'Eliminar')} />
    </article>
  );
}

type DocumentRecordChoice = { id: string; title: string };
type DocumentRecordOptions = Record<DocumentEntityKind, DocumentRecordChoice[]>;

export function DocumentAttachments({
  entityKind,
  entityId,
  initialEntityKind,
  initialEntityId,
  mode = 'attachments',
  records,
  searchTerm = '',
  onCountChange,
  requestUpload = false,
  onRequestUploadHandled,
  autoOpen = false,
  active = true,
  hideTrigger = false,
  onUploaded,
  onBusyChange,
}: {
  entityKind?: DocumentEntityKind;
  entityId?: string;
  initialEntityKind?: DocumentEntityKind;
  initialEntityId?: string;
  mode?: 'attachments' | 'global';
  records?: DocumentRecordOptions;
  searchTerm?: string;
  onCountChange?: (count: number) => void;
  requestUpload?: boolean;
  onRequestUploadHandled?: () => void;
  autoOpen?: boolean;
  active?: boolean;
  hideTrigger?: boolean;
  onUploaded?: (document: { id: string; entityKind: DocumentEntityKind; entityId: string }) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelPendingRef = useRef<HTMLButtonElement>(null);
  const retryVerificationRef = useRef<HTMLButtonElement>(null);
  const [category, setCategory] = useState<DocumentCategory>('other');
  const [selectedKind, setSelectedKind] = useState<DocumentEntityKind>(initialEntityKind ?? 'client');
  const [selectedEntityId, setSelectedEntityId] = useState(initialEntityId ?? '');
  const [documentDate, setDocumentDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [cleanupNeeded, setCleanupNeeded] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  const globalMode = mode === 'global';
  const activeKind = entityKind ?? selectedKind;
  const activeEntityId = entityId ?? selectedEntityId;
  const entityRecords = records?.[selectedKind] ?? [];
  const params: ListDocumentsParams = entityKind === 'client'
    ? { clientId: entityId }
    : entityKind === 'opportunity' ? { opportunityId: entityId } : { projectId: entityId };
  const query = useQuery({
    queryKey: ['documents', 'entity', entityKind, entityId],
    queryFn: () => listDocuments(params),
    enabled: signedIn && !globalMode && !!entityId,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['documents'] });
  const resetForm = () => {
    setFile(null);
    setCategory('other');
    setDocumentDate(new Date().toISOString().slice(0, 10));
    setDescription('');
    setPendingId(null);
    setCleanupNeeded(false);
    setProgress(null);
    setVerifying(false);
    setError('');
  };
  useEffect(() => {
    if (!autoOpen || !globalMode) return;
    if (!file && !pendingId) {
      resetForm();
      setSelectedKind(initialEntityKind ?? 'client');
      setSelectedEntityId(initialEntityId ?? '');
    }
    setOpen(true);
  }, [autoOpen, globalMode, initialEntityKind, initialEntityId]);
  const filteredDocuments = useMemo(() => {
    const term = searchTerm.trim().toLocaleLowerCase();
    return (query.data ?? []).filter((document) => !term ||
      [document.fileName, document.category, document.description, document.entityTitle]
        .some((value) => value?.toLocaleLowerCase().includes(term)));
  }, [query.data, searchTerm]);
  useEffect(() => {
    if (!globalMode) onCountChange?.(query.data?.length ?? 0);
  }, [globalMode, onCountChange, query.data]);
  useEffect(() => {
    if (!requestUpload || globalMode) return;
    resetForm();
    setOpen(true);
    onRequestUploadHandled?.();
  }, [requestUpload, globalMode, onRequestUploadHandled]);

  const finalize = async (id: string) => {
    setBusy(true);
    setVerifying(true);
    setProgress(100);
    setError('');
    try {
      await finalizeDocumentUpload(id);
      setPendingId(null);
      setOpen(false);
      resetForm();
      await invalidate();
      onUploaded?.({ id, entityKind: activeKind, entityId: activeEntityId });
    } catch (e) {
      const code = apiCode(e);
      if (code.includes('FILE_TYPE_MISMATCH') || code.includes('UPLOAD_SIZE_MISMATCH') ||
          code.includes('UPLOAD_NOT_FOUND') || code.includes('UPLOAD_NOT_AVAILABLE')) {
        setPendingId(null);
        setCleanupNeeded(false);
        setFile(null);
      }
      setError(uploadError(e, t));
    } finally {
      setBusy(false);
      setVerifying(false);
    }
  };

  const upload = async () => {
    if (!file) {
      setError(t('Seleziona un file da caricare.', 'Selecciona un archivo.'));
      return;
    }
    if (!activeEntityId) {
      setError(t('Collega il documento a un cliente, un’opportunità o un progetto.', 'Vincula el documento a un cliente, una oportunidad o un proyecto.'));
      return;
    }
    if (file.size <= 0 || file.size > maxBytes) {
      setError(t('Il file non può superare 20 MB.', 'El archivo no puede superar los 20 MB.'));
      return;
    }
    setBusy(true);
    setCleanupNeeded(false);
    setVerifying(false);
    setProgress(null);
    setError('');
    let id: string | null = null;
    let uploadedToStorage = false;
    try {
      const grant = await requestDocumentUpload({
        fileName: file.name,
        fileSize: file.size,
        entityKind: activeKind,
        entityId: activeEntityId,
        category,
        documentDate,
        description: description.trim(),
      });
      id = grant.id;
      await uploadWithProgress(grant.uploadUrl, file, grant.contentType, setProgress);
      uploadedToStorage = true;
      setPendingId(grant.id);
      setVerifying(true);
      await finalize(grant.id);
    } catch (e) {
      if (id && !uploadedToStorage) {
        try {
          await deleteDocument(id);
        } catch (cleanupError) {
          setPendingId(id);
          setCleanupNeeded(true);
          setError(uploadError(cleanupError, t));
          return;
        }
      }
      setError(uploadError(e, t));
    } finally {
      setBusy(false);
      setVerifying(false);
    }
  };

  const cancelPending = async () => {
    if (!pendingId) return;
    setBusy(true);
    try {
      await deleteDocument(pendingId);
      setPendingId(null);
      setCleanupNeeded(false);
      setError('');
      resetForm();
    } catch (e) {
      setError(uploadError(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {globalMode ? (
        !hideTrigger && <Button type="button" onClick={() => { resetForm(); setSelectedKind(initialEntityKind ?? 'client'); setSelectedEntityId(initialEntityId ?? ''); setOpen(true); }} data-testid="button-global-document-upload">
          <Upload className="mr-1.5 h-4 w-4" />{t('Carica documento', 'Subir documento')}
        </Button>
      ) : (
        <section className="space-y-3 border-t border-border pt-4" data-testid={`attachments-${entityKind}-${entityId}`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t('Documenti e allegati', 'Documentos y archivos')}</h3>
              <p className="text-xs text-muted-foreground">{t('Archiviazione interna di file privati, massimo 20 MB ciascuno.', 'Archivo interno de documentos privados, máximo 20 MB cada uno.')}</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => { resetForm(); setOpen(true); }}>
              <Plus className="mr-1.5 h-4 w-4" />{t('Allega', 'Adjuntar')}
            </Button>
          </div>
          {query.isLoading ? <LoadingRows n={2} /> : query.isError ? <ErrorBlock
            message={t('Impossibile caricare gli allegati.', 'No se pudieron cargar los archivos.')}
            onRetry={() => void query.refetch()}
            diagnostic={safeRequestDiagnostic(query.error, {
              method: 'GET',
              path: '/api/documents?opportunityId={id}',
              sessionAuthenticated: signedIn,
            })}
          /> :
            filteredDocuments.length ? <div className="grid gap-3 sm:grid-cols-2">{filteredDocuments.map((item) => <DocumentCard key={item.id} document={item} onDeleted={() => void invalidate()} />)}</div> :
              <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">{searchTerm.trim() ? t('Nessun documento corrisponde alla ricerca.', 'Ningún documento coincide con la búsqueda.') : t('Nessun documento archiviato per questo record.', 'No hay documentos archivados para este registro.')}</p>}
        </section>
      )}

      <Dialog open={open && (!globalMode || active)} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent
          className="max-h-[92dvh] overflow-y-auto sm:max-w-xl"
          data-testid="dialog-document-upload"
          onOpenAutoFocus={(event) => {
            if (!globalMode) return;
            event.preventDefault();
            if (pendingId) {
              (cleanupNeeded ? cancelPendingRef : retryVerificationRef).current?.focus();
            } else {
              fileInputRef.current?.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('Carica documento', 'Subir documento')}</DialogTitle>
            <DialogDescription>{t('Archivio interno di file e metadati: non emette fatture, registra incassi o gestisce adempimenti fiscali, validità legale o firme elettroniche. PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV, massimo 20 MB.', 'Archivo interno de archivos y metadatos: no emite facturas, registra cobros ni gestiona obligaciones fiscales, validez legal o firmas electrónicas. PNG, JPG, WEBP, PDF, DOCX, XLSX o CSV, máximo 20 MB.')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Field label={t('File', 'Archivo')}>
              <Input ref={fileInputRef} autoFocus={autoOpen} type="file" accept={acceptedFiles} disabled={busy || !!pendingId} onChange={(event) => setFile(event.target.files?.[0] ?? null)} data-testid="input-document-file" />
              {file && <p className="mt-1 text-xs text-muted-foreground">{file.name} · {(file.size / 1024 / 1024).toFixed(2)} MB</p>}
            </Field>
            {globalMode && (
              <>
                <Field label={t('Collega a', 'Vincular a')}>
                  <Pick value={selectedKind} onChange={(value) => { setSelectedKind(value as DocumentEntityKind); setSelectedEntityId(''); }}
                    disabled={busy || !!pendingId}
                    options={[
                      { value: 'client', label: t('Cliente', 'Cliente') },
                      { value: 'opportunity', label: t('Opportunità', 'Oportunidad') },
                      { value: 'project', label: t('Progetto', 'Proyecto') },
                    ]}
                    testid="select-document-entity-kind" />
                </Field>
                <Field label={entityKindLabel(selectedKind, t)} hint={t('Obbligatorio: il documento va collegato a un record.', 'Obligatorio: el documento debe vincularse a un registro.')}>
                  <Pick value={selectedEntityId} onChange={setSelectedEntityId}
                    disabled={busy || !!pendingId || entityRecords.length === 0}
                    placeholder={t('Seleziona un record', 'Selecciona un registro')}
                    options={entityRecords.map((record) => ({ value: record.id, label: record.title }))}
                    testid="select-document-entity" />
                  {entityRecords.length === 0 && <p className="text-xs text-muted-foreground">{t('Non ci sono record disponibili di questo tipo.', 'No hay registros disponibles de este tipo.')}</p>}
                </Field>
              </>
            )}
            <Field label={t('Categoria', 'Categoría')}>
              <Pick value={category} onChange={(value) => setCategory(value as DocumentCategory)} disabled={busy || !!pendingId} options={categories.map((item) => ({ value: item.value, label: t(...item.label) }))} testid="select-document-category" />
            </Field>
            <Field label={t('Data del documento', 'Fecha del documento')}>
              <Input type="date" value={documentDate} disabled={busy || !!pendingId} onChange={(event) => setDocumentDate(event.target.value)} data-testid="input-document-date" />
            </Field>
            <Field label={t('Descrizione opzionale', 'Descripción opcional')}>
              <Textarea value={description} disabled={busy || !!pendingId} maxLength={2000} rows={3} onChange={(event) => setDescription(event.target.value)} data-testid="input-document-description" />
            </Field>
          </div>
          {(busy || (!!pendingId && !cleanupNeeded)) && (
            <div className="space-y-2" aria-live="polite">
              <Progress value={progress} aria-label={verifying ? t('Verifica del file', 'Verificación del archivo') : t('Avanzamento caricamento', 'Progreso de carga')} />
              <p className="text-xs text-muted-foreground">
                {verifying
                  ? t('Verifica del file e salvataggio…', 'Verificando y guardando el archivo…')
                  : pendingId
                    ? t('File trasferito al 100%.', 'Archivo transferido al 100%.')
                    : progress === null
                      ? t('Caricamento in corso…', 'Carga en curso…')
                      : `${t('Caricamento', 'Cargando')} ${progress}%`}
              </p>
            </div>
          )}
          {error && <p className="text-sm text-destructive" role="alert" data-testid="document-upload-error">{error}</p>}
            {pendingId && <p className="text-xs text-muted-foreground">
              {cleanupNeeded
                ? t('Caricamento interrotto. Nessun allegato è stato salvato; rimuovi il file temporaneo prima di riprovare.', 'Carga interrumpida. No se guardó ningún archivo; elimina el archivo temporal antes de volver a intentarlo.')
                : t('File caricato. Completa la verifica prima di salvarlo.', 'Archivo cargado. Completa la verificación antes de guardarlo.')}
            </p>}
          <DialogFooter className="flex-wrap">
            {pendingId ? (
              <>
                <Button ref={cancelPendingRef} type="button" variant="ghost" disabled={busy} onClick={() => setCancelConfirm(true)}>{t('Elimina caricamento', 'Eliminar carga')}</Button>
                {!cleanupNeeded && <Button ref={retryVerificationRef} type="button" disabled={busy} onClick={() => void finalize(pendingId)}>{busy ? t('Verifica…', 'Verificando…') : t('Riprova verifica', 'Reintentar verificación')}</Button>}
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t('Annulla', 'Cancelar')}</Button>
                <Button type="button" disabled={busy || !file || (globalMode && !selectedEntityId)} onClick={() => void upload()}>
                  {busy ? t('Caricamento…', 'Cargando…') : <><Upload className="mr-1.5 h-4 w-4" />{globalMode ? t('Carica documento', 'Subir documento') : t('Carica allegato', 'Subir archivo')}</>}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={cancelConfirm} onOpenChange={setCancelConfirm} onConfirm={() => void cancelPending()}
        title={t('Eliminare il caricamento incompleto?', '¿Eliminar la carga incompleta?')}
        desc={t('Il file temporaneo e la relativa scheda verranno rimossi.', 'Se eliminarán el archivo temporal y su ficha.')}
        confirmLabel={busy ? t('Eliminazione…', 'Eliminando…') : t('Elimina', 'Eliminar')} />
    </>
  );
}

export function DocumentsPage() {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search.trim());
  const [category, setCategory] = useState('');
  const [clientId, setClientId] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const clients = useListRecords({ kind: 'client' }, { query: { enabled: signedIn } });
  const opportunities = useListRecords({ kind: 'opportunity' }, { query: { enabled: signedIn } });
  const projects = useListRecords({ kind: 'project' }, { query: { enabled: signedIn } });

  const params = useMemo<ListDocumentsParams>(() => ({
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(category ? { category: category as DocumentCategory } : {}),
    ...(clientId ? { clientId } : {}),
    ...(opportunityId ? { opportunityId } : {}),
    ...(projectId ? { projectId } : {}),
    limit: pageSize + 1,
    offset: page * pageSize,
  }), [debouncedSearch, category, clientId, opportunityId, projectId, page]);
  const query = useQuery({
    queryKey: ['documents', 'all', params],
    queryFn: () => listDocuments(params),
    enabled: signedIn,
  });
  const pendingQuery = useQuery({
    queryKey: ['documents', 'pending'],
    queryFn: () => listPendingDocuments(),
    enabled: signedIn,
  });
  const pageRows = (query.data ?? []).slice(0, pageSize);
  const hasNext = (query.data?.length ?? 0) > pageSize;
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['documents'] });
  useEffect(() => { setPage(0); }, [debouncedSearch, category, clientId, opportunityId, projectId]);
  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get('open');
    if (!requestedId || !query.data?.some((document) => document.id === requestedId)) return;
    window.requestAnimationFrame(() => document.getElementById(`document-card-${requestedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }, [query.data]);

  return (
    <div>
      <PageHeader kicker={t('Archivio privato', 'Archivo privado')} title={t('Documenti', 'Documentos')}
        desc={t('File e metadati collegati ai record CRM. Non emette fatture e non gestisce incassi, adempimenti fiscali, validità legale o firme elettroniche.', 'Archivos y metadatos vinculados a registros CRM. No emite facturas ni gestiona cobros, obligaciones fiscales, validez legal o firmas electrónicas.')}
        actions={<DocumentAttachments mode="global" records={{
          client: (clients.data ?? []).map((item) => ({ id: item.id, title: item.title })),
          opportunity: (opportunities.data ?? []).map((item) => ({ id: item.id, title: item.title })),
          project: (projects.data ?? []).map((item) => ({ id: item.id, title: item.title })),
        }} />} />
      {(pendingQuery.isLoading || pendingQuery.isError || (pendingQuery.data?.length ?? 0) > 0) && (
        <section className="panel mb-5 space-y-3 p-4" aria-labelledby="pending-documents-title" data-testid="pending-documents">
          <div>
            <h2 id="pending-documents-title" className="text-sm font-semibold">
              {t('Caricamenti da completare', 'Cargas pendientes')}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('Riprendi la verifica o elimina un caricamento rimasto incompleto.', 'Reanuda la verificación o elimina una carga incompleta.')}
            </p>
          </div>
          {pendingQuery.isLoading ? <LoadingRows n={1} /> : pendingQuery.isError ? (
            <ErrorBlock
              message={t('Impossibile caricare i caricamenti in sospeso.', 'No se pudieron cargar las cargas pendientes.')}
              onRetry={() => void pendingQuery.refetch()}
            />
          ) : pendingQuery.data?.map((item) => (
            <PendingDocumentCard key={item.id} document={item} onChanged={invalidate} />
          ))}
        </section>
      )}
      <div className="panel mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('Cerca', 'Buscar')}>
          <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder={t('Nome, descrizione o record', 'Nombre, descripción o registro')} data-testid="input-documents-search" />
        </Field>
        <Field label={t('Categoria', 'Categoría')}>
          <Pick value={category} onChange={(value) => { setCategory(value); setPage(0); }} allowNone={t('Tutte', 'Todas')} options={categories.map((item) => ({ value: item.value, label: t(...item.label) }))} testid="filter-document-category" />
        </Field>
        <Field label={t('Cliente', 'Cliente')}>
          <Pick value={clientId} onChange={(value) => { setClientId(value); setPage(0); }} allowNone={t('Tutti i clienti', 'Todos los clientes')} options={(clients.data ?? []).map((item) => ({ value: item.id, label: item.title }))} testid="filter-document-client" />
        </Field>
        <Field label={t('Opportunità', 'Oportunidad')}>
          <Pick value={opportunityId} onChange={(value) => { setOpportunityId(value); setPage(0); }} allowNone={t('Tutte le opportunità', 'Todas las oportunidades')} options={(opportunities.data ?? []).map((item) => ({ value: item.id, label: item.title }))} testid="filter-document-opportunity" />
        </Field>
        <Field label={t('Progetto', 'Proyecto')}>
          <Pick value={projectId} onChange={(value) => { setProjectId(value); setPage(0); }} allowNone={t('Tutti i progetti', 'Todos los proyectos')} options={(projects.data ?? []).map((item) => ({ value: item.id, label: item.title }))} testid="filter-document-project" />
        </Field>
      </div>
      {query.isLoading ? <LoadingRows /> : query.isError ? <ErrorBlock message={t('Impossibile caricare i documenti.', 'No se pudieron cargar los documentos.')} onRetry={() => void query.refetch()} /> :
        pageRows.length ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{pageRows.map((item) => <DocumentCard key={item.id} document={item} onDeleted={() => void invalidate()} />)}</div> :
          <EmptyBlock title={t('Nessun documento archiviato', 'No hay documentos archivados')} desc={t('Carica un file per archiviarlo e collegarlo a un cliente, un’opportunità o un progetto. Questa operazione non emette fatture.', 'Sube un archivo para archivarlo y vincularlo a un cliente, una oportunidad o un proyecto. Esta operación no emite facturas.')} />}
      {(pageRows.length > 0 || page > 0) && <PaginationControls page={page} hasNext={hasNext} onPrevious={() => setPage((current) => Math.max(0, current - 1))} onNext={() => setPage((current) => current + 1)} testid="pagination-documents" />}
    </div>
  );
}

function PendingDocumentCard({
  document,
  onChanged,
}: {
  document: DocumentItem;
  onChanged: () => Promise<unknown>;
}) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState<'retry' | 'delete' | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [error, setError] = useState('');

  const retry = async () => {
    setBusy('retry');
    setError('');
    try {
      await finalizeDocumentUpload(document.id);
      await onChanged();
    } catch (e) {
      setError(uploadError(e, t));
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    setError('');
    try {
      await deleteDocument(document.id);
      setDeleteOpen(false);
      await onChanged();
    } catch (e) {
      setError(uploadError(e, t));
    } finally {
      setBusy(null);
    }
  };

  return (
    <article className="rounded-md border border-border p-3" data-testid={`pending-document-${document.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium" title={document.fileName}>{document.fileName}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {entityKindLabel(document.entityKind, t)}: {document.entityTitle || t('Record non più disponibile', 'Registro no disponible')}
            {' · '}{categoryLabel(document.category, t)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t('Creato', 'Creado')} {new Date(document.createdAt).toLocaleString(locale)}
            {' · '}{(document.fileSize / 1024 / 1024).toFixed(2)} MB
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => void retry()}
            data-testid={`button-retry-pending-document-${document.id}`}>
            {busy === 'retry' ? t('Verifica…', 'Verificando…') : t('Riprova verifica', 'Reintentar verificación')}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy !== null}
            onClick={() => setDeleteOpen(true)}
            data-testid={`button-delete-pending-document-${document.id}`}>
            {t('Elimina caricamento', 'Eliminar carga')}
          </Button>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
      <ConfirmDialog open={deleteOpen} onOpenChange={setDeleteOpen} onConfirm={() => void remove()}
        title={t('Eliminare il caricamento incompleto?', '¿Eliminar la carga incompleta?')}
        desc={document.fileName}
        confirmLabel={busy === 'delete' ? t('Eliminazione…', 'Eliminando…') : t('Elimina', 'Eliminar')} />
    </article>
  );
}
