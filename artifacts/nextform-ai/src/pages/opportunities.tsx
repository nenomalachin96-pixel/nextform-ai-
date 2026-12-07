import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  BriefcaseBusiness, CalendarDays, ChevronDown, Clock3, Columns3, FileUp, History,
  List, MessageCircle, Plus, RefreshCw, Search, Trash2, TrendingUp, UserRound,
} from 'lucide-react';
import {
  getGetOpportunityAcquisitionProvenanceQueryKey, getGetOpportunityHistoryQueryKey,
  getGetOpportunityTimelineQueryKey, getListRecordsQueryKey, useConvertWonOpportunity,
  useCreateRecord, useDeleteRecord, useGetOpportunityAcquisitionProvenance, useGetOpportunityHistory, useImportOpportunities,
  useListRecords, useUpdateRecord,
  type OpportunityStage, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PageHeader, Field, EmptyBlock, ErrorBlock, LoadingRows, ConfirmDialog } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { clean, errMsg, toInput } from '@/lib/records';
import { DocumentAttachments } from '@/components/document-archive';
import { useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { OpportunityActivityTimeline } from '@/components/opportunity-activity-timeline';
import { dateAfterLocalDays, getStageGuidance } from '@/lib/opportunity-automation';
import { openQuickAction } from '@/components/quick-action-center';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';

const stages: { value: OpportunityStage; label: [string, string]; tone: string }[] = [
  { value: 'new', label: ['Nuova', 'Nueva'], tone: 'stage-new' },
  { value: 'qualified', label: ['Qualificata', 'Cualificada'], tone: 'stage-qualified' },
  { value: 'contact_due', label: ['Contatto da fare', 'Contacto pendiente'], tone: 'stage-contact' },
  { value: 'conversation', label: ['In dialogo', 'En diálogo'], tone: 'stage-conversation' },
  { value: 'proposal_sent', label: ['Proposta inviata', 'Propuesta enviada'], tone: 'stage-proposal' },
  { value: 'negotiation', label: ['Negoziazione', 'Negociación'], tone: 'stage-negotiation' },
  { value: 'won', label: ['Vinta', 'Ganada'], tone: 'stage-won' },
  { value: 'lost', label: ['Persa', 'Perdida'], tone: 'stage-lost' },
];
const ACTIVE = new Set<string>(stages.map((s) => s.value).filter((s) => s !== 'won' && s !== 'lost'));
const HEADER = 'title,source,website,sector,area,status,nextAction,nextActionDate,contact,estimatedValue,probability,need,interestedService,notes,owner\n';

type FormValues = Record<string, string>;
const fresh = (): FormValues => ({
  title: '', contact: '', clientId: '', estimatedValue: '', probability: '', source: '', notes: '',
  need: '', interestedService: '',
  nextAction: '', nextActionDate: '', lastContactDate: '', owner: '', website: '', sector: '',
  area: '', status: 'new',
});
const fieldKeys = Object.keys(fresh());
const numericFieldKeys = new Set(['estimatedValue', 'probability']);

function formFieldValuesEqual(key: string, current: string | undefined, initial: string | undefined) {
  if (current === initial) return true;
  if (!numericFieldKeys.has(key)) return false;
  const currentIsBlank = current === undefined || current.trim() === '';
  const initialIsBlank = initial === undefined || initial.trim() === '';
  if (currentIsBlank || initialIsBlank) return currentIsBlank && initialIsBlank;
  const currentNumber = Number(current);
  const initialNumber = Number(initial);
  return Number.isFinite(currentNumber) && Number.isFinite(initialNumber) && currentNumber === initialNumber;
}

function money(value: number | undefined, locale: string) {
  if (value === undefined || value === null) return '—';
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'it-IT', {
    style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
  }).format(value ?? 0);
}
function labelFor(value: string | undefined, t: (it: string, es: string) => string) {
  const stage = stages.find((s) => s.value === value);
  return stage ? t(stage.label[0], stage.label[1]) : value ?? '—';
}
function dateLabel(value: string | undefined, locale: string) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale === 'es' ? 'es-ES' : 'it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
}
function acquisitionDateLabel(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString(locale === 'es' ? 'es-ES' : 'it-IT', { dateStyle: 'medium', timeStyle: 'short' });
}
function safeSourceHref(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}
function fromRecord(record: WorkRecord): FormValues {
  const values = fresh();
  for (const key of fieldKeys) {
    const value = record[key as keyof WorkRecord];
    const text = value === undefined || value === null ? '' : String(value);
    values[key] = key.endsWith('Date') ? text.slice(0, 10) : text;
  }
  values.status = stages.some((s) => s.value === record.status) ? record.status! : 'new';
  return values;
}
function toRecordInput(values: FormValues): RecordInput {
  return clean({
    kind: 'opportunity',
    title: values.title.trim(),
    clientId: values.clientId || undefined,
    status: values.status as OpportunityStage,
    contact: values.contact,
    need: values.need,
    interestedService: values.interestedService,
    estimatedValue: values.estimatedValue === '' ? undefined : Number(values.estimatedValue),
    probability: values.probability === '' ? undefined : Number(values.probability),
    source: values.source,
    notes: values.notes,
    nextAction: values.nextAction,
    nextActionDate: values.nextActionDate,
    lastContactDate: values.lastContactDate,
    owner: values.owner,
    website: values.website,
    sector: values.sector,
    area: values.area,
  }) as RecordInput;
}

function OpportunityAcquisitionProvenance({ opportunityId }: { opportunityId: string }) {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const query = useGetOpportunityAcquisitionProvenance(opportunityId, {
    query: {
      enabled: signedIn && !!opportunityId,
      queryKey: getGetOpportunityAcquisitionProvenanceQueryKey(opportunityId),
    },
  });
  const items = query.data?.items ?? [];
  const providerLabel = (provider: string) => provider === 'openstreetmap'
    ? 'OpenStreetMap'
    : provider === 'google_places'
      ? 'Google Places'
    : provider === 'authorized_url'
      ? t('URL autorizzato', 'URL autorizado')
      : t('URL autorizzati', 'URLs autorizadas');

  return <section className="space-y-2 rounded-md border border-border bg-muted/15 p-3" data-testid="opportunity-acquisition-provenance">
    <div>
      <h3 className="text-sm font-semibold">{t('Provenienza', 'Procedencia')}</h3>
      <p className="text-xs text-muted-foreground">{t('Origine salvata dal lead importato.', 'Origen guardado desde el lead importado.')}</p>
    </div>
    {query.isLoading ? <p className="text-sm text-muted-foreground">{t('Caricamento provenienza…', 'Cargando procedencia…')}</p>
      : query.isError ? <ErrorBlock message={errMsg(query.error)} onRetry={() => query.refetch()} />
        : items.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="opportunity-provenance-empty">
          {t('Origine non registrata', 'Origen no registrada')}
        </p>
          : <ul className="space-y-3">
            {items.map((item) => {
              const sourceHref = safeSourceHref(item.sourceUrl);
              const scraperHref = `/business-scraper?${new URLSearchParams({
                ...(item.strategyId ? { strategyId: item.strategyId } : {}),
                scanId: item.scanId,
              }).toString()}`;
              return <li key={`${item.leadId}:${item.candidateId}`} className="space-y-1.5 border-t border-border/70 pt-2 first:border-0 first:pt-0">
                <p className="text-sm">
                  <span className="font-medium">{t('Lead collegato', 'Lead vinculado')}: </span>
                  <Link className="text-primary underline underline-offset-2" href={`/lead-inbox?open=${encodeURIComponent(item.leadId)}`} data-testid="link-provenance-lead">
                    {item.companyName || item.leadName || t('Apri lead', 'Abrir lead')}
                  </Link>
                </p>
                <p className="text-sm">
                  <span className="font-medium">{t('Strategia', 'Estrategia')}: </span>
                  {item.strategyId && item.strategyTitle
                    ? <Link className="text-primary underline underline-offset-2" href={`/acquisition-strategy/${encodeURIComponent(item.strategyId)}`} data-testid="link-provenance-strategy">{item.strategyTitle}</Link>
                    : <span className="text-muted-foreground">{t('Strategia non collegata', 'Estrategia no vinculada')}</span>}
                </p>
                <p className="text-sm">
                  <span className="font-medium">{t('Scansione', 'Búsqueda')}: </span>
                  {providerLabel(item.scanProvider)} · {item.scanSector} · {item.scanNiche} · {item.scanLocation}
                  <span className="text-muted-foreground"> · {acquisitionDateLabel(item.scanCreatedAt, locale)}</span>
                </p>
                <p className="text-sm">
                  <span className="font-medium">{t('Candidato', 'Candidato')}: </span>
                  {item.candidateName} · {providerLabel(item.candidateSourceProvider)}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{t('Raccolto il', 'Recopilado el')} {acquisitionDateLabel(item.collectedAt, locale)}</span>
                  {item.sourceUrl && sourceHref
                    ? <a className="break-all text-primary underline underline-offset-2" href={sourceHref} target="_blank" rel="noreferrer">{t('Apri fonte', 'Abrir fuente')}</a>
                    : item.sourceUrl && <span className="break-all">{item.sourceUrl}</span>}
                  <Link className="text-primary underline underline-offset-2" href={scraperHref} data-testid="link-provenance-scan">
                    {t('Apri scansione', 'Abrir búsqueda')}
                  </Link>
                </div>
              </li>;
            })}
          </ul>}
  </section>;
}

function CsvImport({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imp = useImportOpportunities();
  const download = () => {
    const url = URL.createObjectURL(new Blob([HEADER], { type: 'text/csv' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'nextform-opportunities.csv'; anchor.click(); URL.revokeObjectURL(url);
  };
  const run = () => {
    setMessage(null);
    imp.mutate({ data: { csv } }, {
      onSuccess: (result) => {
        onDone();
        setMessage({ ok: true, text: t(`Importate: ${result.imported} · Saltate: ${result.skipped}`, `Importadas: ${result.imported} · Omitidas: ${result.skipped}`) });
        setCsv('');
      },
      onError: (error) => setMessage({ ok: false, text: errMsg(error) }),
    });
  };
  return <>
    <Button variant="outline" onClick={() => { setOpen(true); setMessage(null); }}><FileUp className="mr-2 h-4 w-4" />CSV</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Importa opportunità', 'Importar oportunidades')}</DialogTitle>
          <DialogDescription>{t('Importa solo record reali. Intestazioni richieste: title e source.', 'Importa solo registros reales. Encabezados obligatorios: title y source.')}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={download}><FileUp className="mr-2 h-4 w-4" />{t('Scarica intestazione CSV', 'Descargar cabecera CSV')}</Button>
          <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>{t('Scegli file', 'Elegir archivo')}</Button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={async (event) => {
            const file = event.target.files?.[0]; if (file) setCsv(await file.text()); event.target.value = '';
          }} />
        </div>
        <Textarea rows={9} className="font-mono text-xs" value={csv} onChange={(event) => setCsv(event.target.value)} placeholder={HEADER.trim()} />
        {message && <p role="status" className={`text-sm ${message.ok ? 'text-primary' : 'text-destructive'}`}>{message.text}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{t('Chiudi', 'Cerrar')}</Button>
          <Button disabled={!csv.trim() || imp.isPending} onClick={run}>{imp.isPending ? t('Importazione…', 'Importando…') : t('Importa', 'Importar')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

export default function Opportunities() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const params = { kind: 'opportunity' as const };
  const agentParams = { kind: 'agent' as const };
  const clientParams = { kind: 'client' as const };
  const list = useListRecords(params, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(params), refetchOnMount: 'always' } });
  const agentList = useListRecords(agentParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(agentParams) } });
  const clientList = useListRecords(clientParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(clientParams) } });
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const removeMutation = useDeleteRecord();
  const convert = useConvertWonOpportunity();
  const pending = create.isPending || update.isPending;
  const records = (list.data ?? []).filter((record) => record.kind === 'opportunity');
  const [view, setView] = useState<'board' | 'table'>('board');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [editing, setEditing] = useState<WorkRecord | 'new' | null>(null);
  const [form, setForm] = useState<FormValues>(fresh());
  const [formError, setFormError] = useState('');
  const [historyTarget, setHistoryTarget] = useState<WorkRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkRecord | null>(null);
  const [convertTarget, setConvertTarget] = useState<WorkRecord | null>(null);
  const [chatTarget, setChatTarget] = useState<WorkRecord | null>(null);
  const [stageChangeTarget, setStageChangeTarget] = useState<{ record: WorkRecord; status: OpportunityStage } | null>(null);
  const [discardConfirmationOpen, setDiscardConfirmationOpen] = useState(false);
  const [chatAgentId, setChatAgentId] = useState('');
  const [savingStageId, setSavingStageId] = useState('');
  const initialFormRef = useRef<FormValues | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const requestedClientCreate = useRef<string | null>(null);
  const requestedOpportunityOpen = useRef<string | null>(null);
  const history = useGetOpportunityHistory(historyTarget?.id ?? '', {
    query: { enabled: !!historyTarget && signedIn, queryKey: getGetOpportunityHistoryQueryKey(historyTarget?.id ?? '') },
  });
  useEffect(() => {
    if (discardConfirmationOpen || !returnFocusRef.current) return;
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    requestAnimationFrame(() => {
      if (target.isConnected) target.focus();
    });
  }, [discardConfirmationOpen]);

  const sources = useMemo(() => [...new Set(records.map((record) => record.source).filter((value): value is string => !!value))].sort((a, b) => a.localeCompare(b)), [records]);
  const chatAgents = (agentList.data ?? []).filter((record) => record.kind === 'agent' && record.agentType !== 'tools');
  useEffect(() => {
    if (chatTarget && !chatAgentId && chatAgents.length) setChatAgentId(chatAgents[0].id);
  }, [chatTarget, chatAgentId, chatAgents]);
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const clientId = searchParams.get('clientId');
    const createFromClient = searchParams.get('new') === '1' && !!clientId;
    if (!createFromClient) {
      requestedClientCreate.current = null;
      return;
    }
    if (!signedIn || !clientList.data || requestedClientCreate.current === clientId) return;
    const linkedClient = clientList.data.find((record) => record.kind === 'client' && record.id === clientId);
    requestedClientCreate.current = clientId;
    if (!linkedClient) {
      toast({ variant: 'destructive', title: t('Cliente non disponibile', 'Cliente no disponible') });
      setLocation('/opportunities');
      return;
    }
    initialFormRef.current = null;
    setForm({ ...fresh(), clientId: linkedClient.id, title: linkedClient.title, contact: linkedClient.contact ?? '' });
    setFormError('');
    setEditing('new');
    setLocation('/opportunities');
  }, [clientList.data, signedIn, setLocation, t]);
  useEffect(() => {
    const opportunityId = new URLSearchParams(window.location.search).get('open');
    if (!opportunityId || !signedIn || !list.data || requestedOpportunityOpen.current === opportunityId) return;
    const opportunity = list.data.find((record) => record.kind === 'opportunity' && record.id === opportunityId);
    if (!opportunity) return;
    requestedOpportunityOpen.current = opportunityId;
    openForm(opportunity);
    setLocation('/opportunities');
  }, [list.data, signedIn, setLocation]);
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return records.filter((record) => {
      const matchesTerm = !term || [record.title, record.contact, record.source, record.owner, record.sector, record.area, record.need, record.interestedService]
        .some((value) => value?.toLocaleLowerCase().includes(term));
      const actionDate = record.nextActionDate?.slice(0, 10) ?? '';
      return matchesTerm && (!stageFilter || record.status === stageFilter) && (!sourceFilter || record.source === sourceFilter)
        && (!dateFrom || (actionDate && actionDate >= dateFrom)) && (!dateTo || (actionDate && actionDate <= dateTo));
    });
  }, [records, search, stageFilter, sourceFilter, dateFrom, dateTo]);

  const openForm = (record: WorkRecord | 'new') => {
    const values = record === 'new' ? fresh() : fromRecord(record);
    initialFormRef.current = record === 'new' ? null : { ...values };
    returnFocusRef.current = null;
    setForm(values);
    setFormError('');
    setDiscardConfirmationOpen(false);
    setEditing(record);
  };
  const finishEditing = () => {
    initialFormRef.current = null;
    returnFocusRef.current = null;
    setDiscardConfirmationOpen(false);
    setEditing(null);
    setForm(fresh());
    setFormError('');
  };
  const hasUnsavedChanges = () => {
    const initial = initialFormRef.current;
    return editing !== null && editing !== 'new' && initial !== null
      && fieldKeys.some((key) => !formFieldValuesEqual(key, form[key], initial[key]));
  };
  const requestEditorClose = () => {
    if (!editing || pending) return;
    if (hasUnsavedChanges()) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDiscardConfirmationOpen(true);
      return;
    }
    finishEditing();
  };
  const stageRequiresAction = (status: string) => ACTIVE.has(status);
  const validationMessage = (values: FormValues) => {
    if (!values.title.trim()) return t('Il nome dell’opportunità è obbligatorio.', 'El nombre de la oportunidad es obligatorio.');
    if (!values.source.trim()) return t('La fonte è obbligatoria.', 'La fuente es obligatoria.');
    if (stageRequiresAction(values.status) && !values.nextAction.trim()) return t('Per una fase attiva, indica la prossima azione.', 'Para una fase activa, indica la siguiente acción.');
    if (stageRequiresAction(values.status) && !values.nextActionDate) return t('Per una fase attiva, indica la data della prossima azione.', 'Para una fase activa, indica la fecha de la siguiente acción.');
    if (values.estimatedValue && (!Number.isFinite(Number(values.estimatedValue)) || Number(values.estimatedValue) < 0 || Number(values.estimatedValue) > 1000000000)) return t('Inserisci un valore stimato valido (massimo 1.000.000.000 €).', 'Introduce un valor estimado válido (máximo 1.000.000.000 €).');
    if (values.probability && (!Number.isInteger(Number(values.probability)) || Number(values.probability) < 0 || Number(values.probability) > 100)) return t('La probabilità deve essere un intero tra 0 e 100.', 'La probabilidad debe ser un entero entre 0 y 100.');
    return '';
  };
  const save = () => {
    const validation = validationMessage(form);
    if (validation) { setFormError(validation); return; }
    const input = toRecordInput(form);
    if (editing !== 'new' && editing) {
      const previous = toInput(editing);
      update.mutate({ id: editing.id, data: { ...previous, ...input } }, {
        onSuccess: () => {
          invalidate();
          queryClient.invalidateQueries({ queryKey: getGetOpportunityHistoryQueryKey(editing.id) });
          queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(editing.id) });
          finishEditing();
          toast({ title: t('Opportunità salvata', 'Oportunidad guardada') });
        },
        onError: (error) => setFormError(errMsg(error)),
      });
    } else if (editing === 'new') {
      create.mutate({ data: input }, {
        onSuccess: () => { invalidate(); finishEditing(); toast({ title: t('Opportunità creata', 'Oportunidad creada') }); },
        onError: (error) => setFormError(duplicateRecordIdFromError(error)
          ? t('Esiste già un’opportunità equivalente. Apri o modifica quella esistente.', 'Ya existe una oportunidad equivalente. Abre o modifica la existente.')
          : errMsg(error)),
      });
    }
  };
  const changeStage = (record: WorkRecord, status: string) => {
    if (status === record.status) return;
    setStageChangeTarget({ record, status: status as OpportunityStage });
  };
  const persistStageChange = (applySuggestion: boolean) => {
    if (!stageChangeTarget) return;
    const { record, status } = stageChangeTarget;
    const current = fromRecord(record);
    const guidance = getStageGuidance(status);
    const nextValues: FormValues = { ...current, status };
    const data = {
      ...toInput(record),
      status,
      ...(applySuggestion ? {
        nextAction: t(...guidance.nextAction),
        nextActionDate: dateAfterLocalDays(guidance.daysUntil),
        probability: guidance.probability,
      } : {}),
    } as RecordInput;
    if (applySuggestion) {
      nextValues.nextAction = t(...guidance.nextAction);
      nextValues.nextActionDate = dateAfterLocalDays(guidance.daysUntil);
      nextValues.probability = String(guidance.probability);
    }
    const validation = validationMessage(nextValues);
    if (validation) {
      setStageChangeTarget(null);
      openForm(record);
      setForm(nextValues);
      setFormError(validation);
      return;
    }
    setSavingStageId(record.id);
    update.mutate({ id: record.id, data }, {
      onSuccess: () => {
        invalidate();
        queryClient.invalidateQueries({ queryKey: getGetOpportunityHistoryQueryKey(record.id) });
        queryClient.invalidateQueries({ queryKey: getGetOpportunityTimelineQueryKey(record.id) });
        setStageChangeTarget(null);
        toast({ title: t('Fase aggiornata', 'Fase actualizada') });
      },
      onError: (error) => toast({ variant: 'destructive', title: t('Aggiornamento non riuscito', 'No se pudo actualizar'), description: errMsg(error) }),
      onSettled: () => setSavingStageId(''),
    });
  };
  const deleteRecord = () => {
    if (!deleteTarget) return;
    removeMutation.mutate({ id: deleteTarget.id }, {
      onSuccess: () => { invalidate(); setDeleteTarget(null); toast({ title: t('Opportunità eliminata', 'Oportunidad eliminada') }); },
      onError: (error) => toast({ variant: 'destructive', title: t('Eliminazione non riuscita', 'No se pudo eliminar'), description: errMsg(error) }),
    });
  };
  const convertRecord = () => {
    if (!convertTarget) return;
    convert.mutate({ opportunityId: convertTarget.id }, {
      onSuccess: (result) => {
        invalidate();
        setConvertTarget(null);
        toast({ title: result.alreadyConverted ? t('Cliente già collegato', 'Cliente ya vinculado') : t('Cliente creato e collegato', 'Cliente creado y vinculado'), description: result.client.title });
      },
      onError: (error) => toast({ variant: 'destructive', title: t('Conversione non riuscita', 'No se pudo convertir'), description: errMsg(error) }),
    });
  };
  const openAgentChat = (record: WorkRecord) => {
    setChatTarget(record);
    setChatAgentId(chatAgents[0]?.id ?? '');
  };
  const goToAgentChat = () => {
    if (!chatTarget || !chatAgentId) return;
    setLocation(`/agents/${encodeURIComponent(chatAgentId)}/chat?opportunityId=${encodeURIComponent(chatTarget.id)}`);
    setChatTarget(null);
  };
  const weightedTotal = filtered.reduce((total, record) => total + (record.estimatedValue ?? 0) * ((record.probability ?? 0) / 100), 0);
  return <main className="space-y-5">
    <PageHeader
      kicker={t('Sviluppo commerciale · archivio privato', 'Desarrollo comercial · archivo privado')}
      title={t('Opportunità', 'Oportunidades')}
      desc={t('Gestisci fasi e prossime azioni.', 'Gestiona fases y próximos pasos.')}
      actions={<>
        <CsvImport onDone={invalidate} />
        <Button onClick={() => openQuickAction('opportunity')} data-testid="button-new-opportunity-quick"><Plus className="mr-2 h-4 w-4" />{t('Nuova opportunità', 'Nueva oportunidad')}</Button>
      </>}
    />

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div className="panel flex items-center gap-3 p-4"><div className="rounded-md bg-primary/10 p-2 text-primary"><BriefcaseBusiness className="h-4 w-4" /></div><div><p className="kicker">{t('Opportunità mostrate', 'Oportunidades visibles')}</p><p className="mt-1 text-xl font-semibold tabular-nums">{filtered.length}</p></div></div>
      <div className="panel flex items-center gap-3 p-4"><div className="rounded-md bg-primary/10 p-2 text-primary"><TrendingUp className="h-4 w-4" /></div><div><p className="kicker">{t('Valore ponderato', 'Valor ponderado')}</p><p className="mt-1 text-xl font-semibold tabular-nums">{money(weightedTotal, locale)}</p></div></div>
      <div className="panel flex items-center gap-3 p-4"><div className="rounded-md bg-primary/10 p-2 text-primary"><CalendarDays className="h-4 w-4" /></div><div><p className="kicker">{t('Azioni in scadenza', 'Acciones pendientes')}</p><p className="mt-1 text-xl font-semibold tabular-nums">{records.filter((record) => record.nextActionDate && record.nextActionDate.slice(0, 10) <= new Date().toISOString().slice(0, 10) && ACTIVE.has(record.status ?? '')).length}</p></div></div>
      <div className="panel flex items-center gap-3 p-4"><div className="rounded-md bg-primary/10 p-2 text-primary"><UserRound className="h-4 w-4" /></div><div><p className="kicker">{t('Fonti registrate', 'Fuentes registradas')}</p><p className="mt-1 text-xl font-semibold tabular-nums">{sources.length}</p></div></div>
    </section>

    <section className="panel space-y-3 p-3 md:p-4">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <div className="relative min-w-52 flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-opportunity-search" value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" placeholder={t('Cerca azienda, contatto o responsabile', 'Buscar empresa, contacto o responsable')} /></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:flex">
          <Select value={stageFilter || 'all'} onValueChange={(value) => setStageFilter(value === 'all' ? '' : value)}><SelectTrigger className="min-w-36"><SelectValue placeholder={t('Tutte le fasi', 'Todas las fases')} /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutte le fasi', 'Todas las fases')}</SelectItem>{stages.map((stage) => <SelectItem key={stage.value} value={stage.value}>{t(...stage.label)}</SelectItem>)}</SelectContent></Select>
          <Select value={sourceFilter || 'all'} onValueChange={(value) => setSourceFilter(value === 'all' ? '' : value)}><SelectTrigger className="min-w-36"><SelectValue placeholder={t('Tutte le fonti', 'Todas las fuentes')} /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutte le fonti', 'Todas las fuentes')}</SelectItem>{sources.map((source) => <SelectItem key={source} value={source}>{source}</SelectItem>)}</SelectContent></Select>
          <Input aria-label={t('Prossima azione dal', 'Siguiente acción desde')} type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          <Input aria-label={t('Prossima azione al', 'Siguiente acción hasta')} type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
        </div>
        <div className="flex gap-1 rounded-md border border-border p-1">
          <Button size="sm" variant={view === 'board' ? 'secondary' : 'ghost'} onClick={() => setView('board')} aria-label={t('Vista kanban', 'Vista kanban')}><Columns3 className="h-4 w-4" /></Button>
          <Button size="sm" variant={view === 'table' ? 'secondary' : 'ghost'} onClick={() => setView('table')} aria-label={t('Vista tabella', 'Vista tabla')}><List className="h-4 w-4" /></Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span>{t('Intervallo date riferito alla prossima azione.', 'El intervalo de fechas se refiere a la siguiente acción.')}</span>
        <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setStageFilter(''); setSourceFilter(''); setDateFrom(''); setDateTo(''); }}><RefreshCw className="mr-2 h-3.5 w-3.5" />{t('Azzera filtri', 'Limpiar filtros')}</Button>
      </div>
    </section>

    {list.isLoading ? <LoadingRows n={5} /> : list.isError ? <ErrorBlock message={errMsg(list.error)} onRetry={() => list.refetch()} /> :
      !records.length ? <EmptyBlock title={t('Pipeline ancora vuota', 'Pipeline aún vacía')} desc={t('Aggiungi un’opportunità reale o importa un CSV. Nessun record dimostrativo viene mostrato.', 'Añade una oportunidad real o importa un CSV. No se muestran registros de demostración.')} action={<Button onClick={() => openQuickAction('opportunity')} data-testid="button-empty-create-opportunity"><Plus className="mr-2 h-4 w-4" />{t('Crea opportunità', 'Crear oportunidad')}</Button>} /> :
      !filtered.length ? <EmptyBlock title={t('Nessun risultato con questi filtri', 'Sin resultados con estos filtros')} desc={t('Modifica o azzera i filtri per vedere altre opportunità.', 'Cambia o limpia los filtros para ver otras oportunidades.')} /> :
      view === 'board' ? <div role="region" tabIndex={0} className="flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-4 [scrollbar-color:hsl(var(--primary)/.35)_transparent]" aria-label={t('Colonne della pipeline. Scorri orizzontalmente per vedere tutte le fasi.', 'Columnas del pipeline. Desplázate horizontalmente para ver todas las fases.')}>
        {stages.map((stage) => {
          const stageRecords = filtered.filter((record) => record.status === stage.value);
          const sum = stageRecords.reduce((total, record) => total + (record.estimatedValue ?? 0) * ((record.probability ?? 0) / 100), 0);
          return <section key={stage.value} className="w-[min(84vw,300px)] min-w-[min(84vw,300px)] snap-start rounded-lg border border-border bg-muted/25 p-3 sm:w-[300px] sm:min-w-[300px]" data-testid={`column-${stage.value}`}>
            <header className="mb-2 flex items-start justify-between gap-2 rounded-md border-b border-border bg-card px-2 py-2.5">
              <div className="min-w-0"><h2 className="truncate text-sm font-semibold">{t(...stage.label)}</h2><p className="mt-1 font-mono text-[11px] text-muted-foreground">{stageRecords.length} · {money(sum, locale)}</p></div>
              <Badge variant="outline" className={`shrink-0 ${stage.tone}`}>{stageRecords.length}</Badge>
            </header>
            <div className="space-y-2">
              {stageRecords.map((record) => <article key={record.id} className="panel group p-3 transition-colors hover:border-primary/35" data-testid={`card-opportunity-${record.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <button className="min-w-0 text-left" onClick={() => openForm(record)}><h3 className="truncate text-sm font-semibold">{record.title}</h3><p className="mt-0.5 truncate text-xs text-muted-foreground">{record.contact || record.source}</p></button>
                   <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 opacity-70" onClick={() => openAgentChat(record)} aria-label={t('Apri chat agente', 'Abrir chat del agente')} title={t('Apri chat agente', 'Abrir chat del agente')}><MessageCircle className="h-3.5 w-3.5" /></Button>
                  <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 opacity-70" onClick={() => setHistoryTarget(record)} aria-label={t('Cronologia fasi', 'Historial de fases')}><History className="h-3.5 w-3.5" /></Button>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2"><span className="font-mono text-xs font-medium">{money(record.estimatedValue, locale)}</span><span className="font-mono text-[11px] text-muted-foreground">{record.probability ?? 0}%</span></div>
                 {record.need && <p className="mt-2 line-clamp-2 text-xs text-muted-foreground"><span className="font-medium">{t('Esigenza:', 'Necesidad:')}</span> {record.need}</p>}
                 {record.interestedService && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground"><span className="font-medium">{t('Servizio:', 'Servicio:')}</span> {record.interestedService}</p>}
                {record.nextAction && <div className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"><Clock3 className="mt-0.5 h-3 w-3 shrink-0" /><span className="line-clamp-2">{record.nextAction}</span></div>}
                {record.nextActionDate && <p className="mt-1 pl-[18px] text-[11px] text-muted-foreground">{dateLabel(record.nextActionDate, locale)}</p>}
                <div className="mt-3 flex items-center justify-between border-t border-border pt-2">
                  <Select value={record.status ?? 'new'} onValueChange={(value) => changeStage(record, value)} disabled={savingStageId === record.id}>
                    <SelectTrigger className="h-7 w-[155px] border-0 bg-transparent px-1 text-[11px] shadow-none"><SelectValue /><ChevronDown className="ml-1 h-3 w-3 opacity-50" /></SelectTrigger>
                    <SelectContent>{stages.map((item) => <SelectItem key={item.value} value={item.value}>{t(...item.label)}</SelectItem>)}</SelectContent>
                  </Select>
                  {record.status === 'won' && (record.convertedClientId
                    ? <Badge variant="secondary">{t('Cliente collegato', 'Cliente vinculado')}</Badge>
                    : <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setConvertTarget(record)}>{t('Crea cliente', 'Crear cliente')}</Button>)}
                </div>
              </article>)}
              {!stageRecords.length && <div className="rounded-md border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground">{t('Nessuna opportunità', 'Sin oportunidades')}</div>}
            </div>
          </section>;
        })}
      </div> :
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="border-b border-border bg-muted/35 text-[11px] uppercase tracking-wide text-muted-foreground"><tr>
            <th className="px-4 py-3">{t('Azienda / contatto', 'Empresa / contacto')}</th><th className="px-4 py-3">{t('Fase', 'Fase')}</th><th className="px-4 py-3">{t('Valore / probabilità', 'Valor / probabilidad')}</th><th className="px-4 py-3">{t('Prossima azione', 'Siguiente acción')}</th><th className="px-4 py-3">{t('Fonte / responsabile', 'Fuente / responsable')}</th><th className="px-4 py-3 text-right">{t('Azioni', 'Acciones')}</th>
          </tr></thead>
          <tbody className="divide-y divide-border">
            {filtered.map((record) => <tr key={record.id} className="transition-colors hover:bg-accent/25" data-testid={`row-opportunity-${record.id}`}>
              <td className="px-4 py-3"><button onClick={() => openForm(record)} className="text-left font-medium hover:text-primary">{record.title}</button><p className="mt-0.5 text-xs text-muted-foreground">{record.contact || '—'}</p></td>
              <td className="px-4 py-3"><Select value={record.status ?? 'new'} onValueChange={(value) => changeStage(record, value)} disabled={savingStageId === record.id}><SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger><SelectContent>{stages.map((stage) => <SelectItem key={stage.value} value={stage.value}>{t(...stage.label)}</SelectItem>)}</SelectContent></Select></td>
              <td className="px-4 py-3 tabular-nums">{money(record.estimatedValue, locale)} <span className="text-xs text-muted-foreground">· {record.probability ?? 0}%</span></td>
              <td className="px-4 py-3"><p className="max-w-56 truncate">{record.nextAction || '—'}</p><p className="mt-0.5 text-xs text-muted-foreground">{dateLabel(record.nextActionDate, locale)}</p></td>
              <td className="px-4 py-3"><p>{record.source || '—'}</p><p className="mt-0.5 text-xs text-muted-foreground">{record.owner || '—'}</p></td>
              <td className="px-4 py-3"><div className="flex justify-end gap-1">
                {record.status === 'won' && !record.convertedClientId && <Button size="sm" variant="outline" onClick={() => setConvertTarget(record)}>{t('Crea cliente', 'Crear cliente')}</Button>}
                <Button size="icon" variant="ghost" onClick={() => setHistoryTarget(record)} aria-label={t('Cronologia', 'Historial')}><History className="h-4 w-4" /></Button>
               <Button size="icon" variant="ghost" onClick={() => openAgentChat(record)} aria-label={t('Apri chat agente', 'Abrir chat del agente')} title={t('Apri chat agente', 'Abrir chat del agente')}><MessageCircle className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" onClick={() => setDeleteTarget(record)} aria-label={t('Elimina', 'Eliminar')}><Trash2 className="h-4 w-4" /></Button>
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>}

    <Dialog open={!!chatTarget} onOpenChange={(open) => !open && setChatTarget(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Apri la chat per questa opportunità', 'Abrir el chat para esta oportunidad')}</DialogTitle>
          <DialogDescription>{chatTarget?.title}</DialogDescription>
        </DialogHeader>
        {agentList.isLoading ? <LoadingRows n={2} /> : agentList.isError ? (
          <ErrorBlock message={errMsg(agentList.error)} onRetry={() => agentList.refetch()} />
        ) : !chatAgents.length ? (
          <EmptyBlock title={t('Nessun agente conversazionale', 'No hay agentes conversacionales')} desc={t('Crea prima un agente testuale di tipo conversazionale.', 'Crea primero un agente textual de tipo conversacional.')} />
        ) : (
          <Field label={t('Agente', 'Agente')}>
            <Select value={chatAgentId || chatAgents[0]?.id || ''} onValueChange={setChatAgentId}>
              <SelectTrigger data-testid="select-opportunity-chat-agent"><SelectValue placeholder={t('Seleziona agente', 'Selecciona agente')} /></SelectTrigger>
              <SelectContent>{chatAgents.map((agent) => <SelectItem key={agent.id} value={agent.id}>{agent.title}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setChatTarget(null)}>{t('Annulla', 'Cancelar')}</Button>
          <Button onClick={goToAgentChat} disabled={agentList.isLoading || agentList.isError || !chatAgents.length || !(chatAgentId || chatAgents[0]?.id)} data-testid="button-open-opportunity-chat">
            <MessageCircle className="mr-1.5 h-4 w-4" />{t('Apri chat', 'Abrir chat')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!editing} onOpenChange={(open) => !open && requestEditorClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl" data-testid="dialog-edit-opportunity">
        <DialogHeader><DialogTitle>{editing === 'new' ? t('Nuova opportunità', 'Nueva oportunidad') : t('Modifica opportunità', 'Editar oportunidad')}</DialogTitle><DialogDescription>{t('Record privato dell’agenzia. Fonte e fase commerciale sono sempre esplicite.', 'Registro privado de la agencia. La fuente y la fase comercial siempre son explícitas.')}</DialogDescription></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Azienda / titolo *', 'Empresa / título *')}><Input maxLength={200} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} autoFocus /></Field>
          <Field label={t('Contatto', 'Contacto')}><Input value={form.contact} onChange={(event) => setForm({ ...form, contact: event.target.value })} /></Field>
          <div className="sm:col-span-2">
            <Field label={t('Cliente collegato', 'Cliente vinculado')}>
              <Select value={form.clientId || 'none'} onValueChange={(clientId) => setForm({ ...form, clientId: clientId === 'none' ? '' : clientId })}>
              <SelectTrigger data-testid="select-opportunity-client"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('Nessun cliente', 'Sin cliente')}</SelectItem>
                  {(clientList.data ?? []).filter((record) => record.kind === 'client').map((record) => (
                    <SelectItem key={record.id} value={record.id}>{record.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <div className="sm:col-span-2"><Field label={t('Esigenza', 'Necesidad')}><Textarea maxLength={10000} rows={3} value={form.need} onChange={(event) => setForm({ ...form, need: event.target.value })} /></Field></div>
          <div className="sm:col-span-2"><Field label={t('Servizio interessato', 'Servicio de interés')}><Textarea maxLength={3000} rows={2} value={form.interestedService} onChange={(event) => setForm({ ...form, interestedService: event.target.value })} /></Field></div>
          <Field label={t('Fase', 'Fase')}><Select value={form.status} onValueChange={(status) => setForm({ ...form, status })}><SelectTrigger data-testid="select-opportunity-form-stage"><SelectValue /></SelectTrigger><SelectContent>{stages.map((stage) => <SelectItem key={stage.value} value={stage.value}>{t(...stage.label)}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t('Fonte *', 'Fuente *')}><Input data-testid="input-opportunity-source" value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} /></Field>
          <Field label={t('Valore stimato (€)', 'Valor estimado (€)')}><Input data-testid="input-opportunity-estimated-value" type="number" min="0" max="1000000000" step="100" value={form.estimatedValue} onChange={(event) => setForm({ ...form, estimatedValue: event.target.value })} /></Field>
          <Field label={t('Probabilità (%)', 'Probabilidad (%)')}><Input type="number" min="0" max="100" step="1" value={form.probability} onChange={(event) => setForm({ ...form, probability: event.target.value })} /></Field>
          <Field label={t('Prossima azione', 'Siguiente acción')} hint={stageRequiresAction(form.status) ? t('Obbligatoria per le fasi attive.', 'Obligatoria en las fases activas.') : undefined}><Input data-testid="input-opportunity-next-action" value={form.nextAction} onChange={(event) => setForm({ ...form, nextAction: event.target.value })} /></Field>
          <Field label={t('Data prossima azione', 'Fecha de siguiente acción')}><Input data-testid="input-opportunity-next-action-date" type="date" value={form.nextActionDate} onChange={(event) => setForm({ ...form, nextActionDate: event.target.value })} /></Field>
          <Field label={t('Ultimo contatto', 'Último contacto')}><Input type="date" value={form.lastContactDate} onChange={(event) => setForm({ ...form, lastContactDate: event.target.value })} /></Field>
          <Field label={t('Responsabile', 'Responsable')}><Input value={form.owner} onChange={(event) => setForm({ ...form, owner: event.target.value })} /></Field>
          <Field label={t('Sito web', 'Sitio web')}><Input type="url" placeholder="https://" value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} /></Field>
          <Field label={t('Settore', 'Sector')}><Input value={form.sector} onChange={(event) => setForm({ ...form, sector: event.target.value })} /></Field>
          <Field label={t('Area', 'Zona')}><Input value={form.area} onChange={(event) => setForm({ ...form, area: event.target.value })} /></Field>
          <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}><Textarea data-testid="input-opportunity-notes" rows={4} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field></div>
        </div>
        {editing !== 'new' && editing && form.status !== editing.status && (() => {
          const guidance = getStageGuidance(form.status as OpportunityStage);
          return <section className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="opportunity-stage-suggestion">
            <p className="font-medium">{t('Suggerimento per la fase selezionata', 'Sugerencia para la fase seleccionada')}</p>
            <p className="mt-1 text-muted-foreground">{t(...guidance.nextAction)} · {t('probabilità suggerita', 'probabilidad sugerida')}: {guidance.probability}%</p>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setForm({
              ...form,
              nextAction: t(...guidance.nextAction),
              nextActionDate: dateAfterLocalDays(guidance.daysUntil),
              probability: String(guidance.probability),
            })} data-testid="button-apply-stage-suggestion">{t('Applica suggerimenti', 'Aplicar sugerencias')}</Button>
          </section>;
        })()}
        {formError && <p className="text-sm text-destructive" role="alert">{formError}</p>}
        {editing !== 'new' && editing && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button variant="ghost" size="sm" onClick={() => setHistoryTarget(editing)}><History className="mr-2 h-4 w-4" />{t('Visualizza cronologia fasi', 'Ver historial de fases')}</Button>
          {editing.status === 'won' && (editing.convertedClientId ? <Badge variant="secondary">{t('Cliente già collegato', 'Cliente ya vinculado')}</Badge> : <Button variant="outline" size="sm" onClick={() => setConvertTarget(editing)}>{t('Converti in cliente', 'Convertir en cliente')}</Button>)}
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDeleteTarget(editing)}><Trash2 className="mr-2 h-4 w-4" />{t('Elimina', 'Eliminar')}</Button>
        </div>}
        {editing !== 'new' && editing && <OpportunityAcquisitionProvenance opportunityId={editing.id} />}
        {editing !== 'new' && editing && <OpportunityActivityTimeline opportunityId={editing.id} opportunityName={editing.title} />}
        {editing !== 'new' && editing && <DocumentAttachments entityKind="opportunity" entityId={editing.id} />}
        <DialogFooter><Button data-testid="button-cancel-opportunity-edit" variant="ghost" onClick={requestEditorClose}>{t('Annulla', 'Cancelar')}</Button><Button data-testid="button-save-opportunity-edit" onClick={save} disabled={pending}>{pending ? t('Salvataggio…', 'Guardando…') : t('Salva opportunità', 'Guardar oportunidad')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={discardConfirmationOpen} onOpenChange={setDiscardConfirmationOpen}>
      <AlertDialogContent
        className="left-4 right-4 w-auto max-w-lg !translate-x-0 sm:left-1/2 sm:right-auto sm:w-[calc(100vw-2rem)] sm:!translate-x-[-50%]"
        data-testid="dialog-discard-opportunity-changes"
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('Scartare le modifiche non salvate?', '¿Descartar los cambios sin guardar?')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('Le modifiche inserite non saranno salvate.', 'Los cambios introducidos no se guardarán.')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-continue-editing">
            {t('Continua a modificare', 'Seguir editando')}
          </AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            data-testid="button-discard-opportunity-changes"
            onClick={(event) => {
              event.preventDefault();
              finishEditing();
            }}
          >
            {t('Scarta modifiche', 'Descartar cambios')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <Dialog open={!!historyTarget} onOpenChange={(open) => !open && setHistoryTarget(null)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{t('Cronologia delle fasi', 'Historial de fases')}</DialogTitle><DialogDescription>{historyTarget?.title}</DialogDescription></DialogHeader>
        {history.isLoading ? <LoadingRows n={3} /> : history.isError ? <ErrorBlock message={errMsg(history.error)} onRetry={() => history.refetch()} /> : !history.data?.length
          ? <EmptyBlock title={t('Nessun cambio di fase registrato', 'No hay cambios de fase registrados')} desc={t('Le transizioni successive saranno mostrate qui.', 'Las próximas transiciones aparecerán aquí.')} />
          : <ol className="relative ml-2 space-y-0 border-l border-border pl-5">{history.data.map((item) => <li key={item.id} className="relative pb-5 last:pb-0"><span className="absolute -left-[25px] top-1 h-2.5 w-2.5 rounded-full border-2 border-primary bg-background" /><p className="text-sm font-medium">{item.fromStage ? labelFor(item.fromStage, t) : t('Creata', 'Creada')} <span className="px-1 text-muted-foreground">→</span> {labelFor(item.toStage, t)}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(item.changedAt).toLocaleString(locale === 'es' ? 'es-ES' : 'it-IT', { dateStyle: 'medium', timeStyle: 'short' })}</p></li>)}</ol>}
        <DialogFooter><Button variant="outline" onClick={() => setHistoryTarget(null)}>{t('Chiudi', 'Cerrar')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={!!stageChangeTarget} onOpenChange={(open) => !open && setStageChangeTarget(null)}>
      <DialogContent className="sm:max-w-lg" data-testid="dialog-stage-change">
        <DialogHeader>
          <DialogTitle>{t('Conferma il cambio di fase', 'Confirma el cambio de fase')}</DialogTitle>
          <DialogDescription>
            {stageChangeTarget && <>
              {stageChangeTarget.record.title} · {labelFor(stageChangeTarget.status, t)}
            </>}
          </DialogDescription>
        </DialogHeader>
        {stageChangeTarget && (() => {
          const guidance = getStageGuidance(stageChangeTarget.status);
          return <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
            <p className="font-medium">{t(...guidance.nextAction)}</p>
            <p className="mt-1 text-muted-foreground">{t('Probabilità suggerita', 'Probabilidad sugerida')}: {guidance.probability}% · {t('entro', 'en')} {guidance.daysUntil} {t('giorni', 'días')}</p>
          </div>;
        })()}
        <DialogFooter className="flex-wrap">
          <Button variant="ghost" onClick={() => setStageChangeTarget(null)}>{t('Annulla', 'Cancelar')}</Button>
          <Button variant="outline" onClick={() => persistStageChange(false)} disabled={!!savingStageId} data-testid="button-stage-only">{t('Solo fase', 'Solo fase')}</Button>
          <Button onClick={() => persistStageChange(true)} disabled={!!savingStageId} data-testid="button-stage-apply-guidance">{t('Fase e suggerimenti', 'Fase y sugerencias')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}
      title={t('Eliminare questa opportunità?', '¿Eliminar esta oportunidad?')}
      desc={deleteTarget?.title ?? ''} confirmLabel={removeMutation.isPending ? t('Eliminazione…', 'Eliminando…') : t('Elimina', 'Eliminar')} onConfirm={deleteRecord} />
    <ConfirmDialog open={!!convertTarget} onOpenChange={(open) => !open && setConvertTarget(null)}
      title={t('Creare un cliente collegato?', '¿Crear un cliente vinculado?')}
      desc={t(`“${convertTarget?.title ?? ''}” verrà convertita in un record cliente collegato a questa opportunità.`, `“${convertTarget?.title ?? ''}” se convertirá en un registro de cliente vinculado a esta oportunidad.`)}
      confirmLabel={convert.isPending ? t('Conversione…', 'Convirtiendo…') : t('Conferma conversione', 'Confirmar conversión')} onConfirm={convertRecord} />
  </main>;
}
