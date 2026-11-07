import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import { ArrowRight, ArrowUpRight, AtSign, Building2, Check, ChevronRight, CircleAlert, Inbox, Mail, MessageSquareText, Plus, RefreshCw, Search, X } from 'lucide-react';
import {
  getGetLeadInboxItemQueryKey, getListLeadInboxQueryKey, getListLeadInboxMessagesQueryKey, getListRecordsQueryKey,
  getGetIntegrationHubQueryKey, useListLeadInbox, useReceiveLeadInbox, useUpdateLeadInbox,
  useGetLeadInboxItem, useListLeadInboxMessages, useUpdateLeadInboxMessage, useConvertLeadInbox, useCreateLeadOpportunity, useListRecords, useGetIntegrationHub,
  type LeadInboxItem, type LeadInboxReceive, type LeadInboxStatus, type LeadInboxSource,
  type LeadInboxConversionInput, type LeadInboxMessage, type LeadInboxOpportunityInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useDebounced, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { PaginationControls } from '@/components/pagination-controls';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';

const statuses: LeadInboxStatus[] = ['new', 'in_review', 'to_verify', 'qualified', 'discarded'];
const sources: LeadInboxSource[] = ['email', 'instagram', 'tiktok', 'whatsapp', 'website', 'business_scraper', 'manual'];
const captureSources: LeadInboxSource[] = ['email', 'instagram', 'tiktok', 'manual'];

function localDateToday() {
  const today = new Date();
  return new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export default function LeadInbox() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const [location, setLocation] = useLocation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const debouncedSearch = useDebounced(search.trim());
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const [selectedId, setSelectedId] = useState('');
  const [requestedLeadId, setRequestedLeadId] = useState(() => new URLSearchParams(window.location.search).get('open')?.trim() ?? '');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [conversionOpen, setConversionOpen] = useState(false);
  const [confirmConversion, setConfirmConversion] = useState(false);
  const [opportunityOpen, setOpportunityOpen] = useState(false);
  const [opportunityLeadId, setOpportunityLeadId] = useState('');
  const [opportunityDraft, setOpportunityDraft] = useState<LeadInboxOpportunityInput | null>(null);
  const [opportunityError, setOpportunityError] = useState('');
  const [duplicateOpportunityId, setDuplicateOpportunityId] = useState('');
  const detailPanelRef = useRef<HTMLDivElement>(null);
  const messageEditLock = useRef(false);
  const [editingMessageId, setEditingMessageId] = useState('');
  const [messageDraft, setMessageDraft] = useState('');
  const [messageEditErrorCode, setMessageEditErrorCode] = useState('');
  const [capture, setCapture] = useState<LeadInboxReceive>({ source: 'manual', name: '', originalMessage: '' });
  const [assignee, setAssignee] = useState('');
  const [conversion, setConversion] = useState<LeadInboxConversionInput>({
    companyName: '', contactName: '', need: '', interestedService: '', estimatedValue: undefined,
    probability: 25, nextAction: '', nextActionDate: new Date().toISOString().slice(0, 10), notes: '',
  });
  const params = useMemo(() => ({
    ...(status ? { status: status as LeadInboxStatus } : {}),
    ...(source ? { source: source as LeadInboxSource } : {}),
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    limit: pageSize + 1,
    offset: page * pageSize,
  }), [status, source, debouncedSearch, page]);
  const inbox = useListLeadInbox(params, { query: { enabled: signedIn, queryKey: getListLeadInboxQueryKey(params) } });
  const directLead = useGetLeadInboxItem(requestedLeadId, {
    query: {
      enabled: signedIn && !!requestedLeadId,
      queryKey: getGetLeadInboxItemQueryKey(requestedLeadId),
      retry: false,
    },
  });
  const clientsParams = { kind: 'client' as const };
  const opportunitiesParams = { kind: 'opportunity' as const };
  const clients = useListRecords(clientsParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(clientsParams) } });
  const opportunities = useListRecords(opportunitiesParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(opportunitiesParams) } });
  const hub = useGetIntegrationHub({ query: { enabled: signedIn, queryKey: getGetIntegrationHubQueryKey() } });
  const receive = useReceiveLeadInbox();
  const update = useUpdateLeadInbox();
  const updateMessage = useUpdateLeadInboxMessage();
  const convert = useConvertLeadInbox();
  const createLeadOpportunity = useCreateLeadOpportunity();
  const leads = (inbox.data ?? []).slice(0, pageSize);
  const hasNext = (inbox.data?.length ?? 0) > pageSize;
  useEffect(() => { setPage(0); }, [status, source, debouncedSearch]);
  useEffect(() => {
    setRequestedLeadId(new URLSearchParams(window.location.search).get('open')?.trim() ?? '');
  }, [location]);
  const fallbackHandledFor = useRef('');
  useEffect(() => {
    if (!requestedLeadId) return;
    if (inbox.data?.some((lead) => lead.id === requestedLeadId) ||
      (directLead.data?.id === requestedLeadId)) {
      setSelectedId(requestedLeadId);
      fallbackHandledFor.current = '';
      return;
    }
    if (directLead.isError && !inbox.isLoading && fallbackHandledFor.current !== requestedLeadId) {
      fallbackHandledFor.current = requestedLeadId;
      setRequestedLeadId('');
      setSelectedId('');
      toast({ title: t('Lead non disponibile; hai aperto l’Inbox.', 'Lead no disponible; se abrió la bandeja.') });
      window.history.replaceState(window.history.state, '', '/lead-inbox');
      setLocation('/lead-inbox');
    }
  }, [requestedLeadId, inbox.data, inbox.isLoading, directLead.data, directLead.isError, setLocation, t]);
  const hasContactIdentifier = !!capture.email?.trim() || !!capture.phone?.trim() || !!capture.username?.trim();
  const activeLead = leads.find((lead) => lead.id === selectedId) ??
    (directLead.data?.id === selectedId ? directLead.data : null);
  const messages = useListLeadInboxMessages(activeLead?.id ?? '', {
    query: { enabled: signedIn && !!activeLead, queryKey: getListLeadInboxMessagesQueryKey(activeLead?.id ?? '') },
  });
  const openLeadDetails = (lead: LeadInboxItem) => {
    setEditingMessageId('');
    setMessageDraft('');
    setMessageEditErrorCode('');
    setSelectedId(lead.id);
    setAssignee(lead.assignedTo || '');
    if (window.matchMedia('(max-width: 1279px)').matches) {
      requestAnimationFrame(() => detailPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };
  const openLinkedOpportunityComposer = (lead: LeadInboxItem) => {
    if (lead.opportunityId) {
      setLocation(`/opportunities?open=${encodeURIComponent(lead.opportunityId)}`);
      return;
    }
    setOpportunityLeadId(lead.id);
    setOpportunityDraft({
      companyName: lead.companyName || lead.name,
      contactName: lead.name,
      need: lead.originalMessage,
      interestedService: '',
      probability: 25,
      nextAction: t('Ricontattare il contatto', 'Contactar de nuevo'),
      nextActionDate: localDateToday(),
      notes: '',
      ...(lead.assignedTo?.trim() ? { owner: lead.assignedTo.trim() } : {}),
    });
    setOpportunityError('');
    setDuplicateOpportunityId('');
    setOpportunityOpen(true);
  };
  const closeLinkedOpportunityComposer = () => {
    if (createLeadOpportunity.isPending) return;
    setOpportunityOpen(false);
    setOpportunityLeadId('');
    setOpportunityDraft(null);
    setOpportunityError('');
    setDuplicateOpportunityId('');
  };
  const submitLinkedOpportunity = () => {
    const leadId = opportunityLeadId;
    const draft = opportunityDraft;
    if (!leadId || !draft || !draft.companyName.trim() || !draft.need.trim() ||
      !draft.nextAction.trim() || !draft.nextActionDate || createLeadOpportunity.isPending) return;
    setOpportunityError('');
    setDuplicateOpportunityId('');
    createLeadOpportunity.mutate({ leadId, data: {
      ...draft,
      companyName: draft.companyName.trim(),
      contactName: draft.contactName?.trim() || undefined,
      owner: draft.owner?.trim() || undefined,
      need: draft.need.trim(),
      interestedService: draft.interestedService?.trim() || undefined,
      nextAction: draft.nextAction.trim(),
      notes: draft.notes?.trim() || undefined,
    } }, {
      onSuccess: (result) => {
        qc.setQueryData(getGetLeadInboxItemQueryKey(result.lead.id), result.lead);
        void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey() });
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey(opportunitiesParams) });
        setOpportunityOpen(false);
        setOpportunityLeadId('');
        setOpportunityDraft(null);
        toast({ title: result.alreadyLinked
          ? t('Opportunità già collegata', 'Oportunidad ya vinculada')
          : t('Opportunità creata e collegata', 'Oportunidad creada y vinculada') });
        setLocation(`/opportunities?open=${encodeURIComponent(result.opportunity.id)}`);
      },
      onError: (error) => {
        const existingId = duplicateRecordIdFromError(error);
        if (existingId) {
          setDuplicateOpportunityId(existingId);
          setOpportunityError(t(
            'Esiste già un’opportunità equivalente. I dati non sono stati salvati.',
            'Ya existe una oportunidad equivalente. No se guardaron los datos.',
          ));
          void qc.invalidateQueries({ queryKey: getListRecordsQueryKey(opportunitiesParams) });
          return;
        }
        setOpportunityError(t(
          'Non è stato possibile creare l’opportunità. I dati restano disponibili per riprovare.',
          'No se pudo crear la oportunidad. Los datos siguen disponibles para reintentarlo.',
        ));
      },
    });
  };
  const invalidateInbox = () => {
    void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
    void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey(params) });
  };
  const updateLead = (lead: LeadInboxItem, data: { status?: LeadInboxStatus; assignedTo?: string | null; clientId?: string | null; opportunityId?: string | null }, success: string) => {
    update.mutate({ leadId: lead.id, data }, {
      onSuccess: (result) => {
        qc.setQueryData(getGetLeadInboxItemQueryKey(result.id), result);
        invalidateInbox();
        toast({ title: success });
      },
      onError: () => toast({ title: t('Aggiornamento non riuscito', 'No se pudo actualizar'), variant: 'destructive' }),
    });
  };
  const beginConversion = (lead: LeadInboxItem) => {
    setConversion({
      companyName: lead.companyName || lead.name, contactName: lead.name, need: lead.originalMessage,
      interestedService: '', estimatedValue: undefined, probability: 25,
      nextAction: t('Ricontattare il contatto', 'Contactar de nuevo'), nextActionDate: new Date().toISOString().slice(0, 10),
      notes: '',
    });
    setConversionOpen(true);
    setConfirmConversion(false);
  };
  const submitConversion = () => {
    if (!activeLead || !conversion.companyName.trim() || !conversion.need.trim() || !conversion.nextAction.trim() || !conversion.nextActionDate) return;
    convert.mutate({ leadId: activeLead.id, data: conversion }, {
      onSuccess: (result) => {
        qc.setQueryData(getGetLeadInboxItemQueryKey(result.lead.id), result.lead);
        invalidateInbox();
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey(clientsParams) });
        void qc.invalidateQueries({ queryKey: getListRecordsQueryKey(opportunitiesParams) });
        setConversionOpen(false);
        setConfirmConversion(false);
        toast({ title: result.alreadyConverted ? t('Contatto già convertito', 'Contacto ya convertido') : t('Opportunità creata', 'Oportunidad creada') });
        if (result.opportunity?.id) setLocation(`/opportunities?open=${encodeURIComponent(result.opportunity.id)}`);
      },
      onError: () => toast({ title: t('Conversione non riuscita', 'No se pudo convertir'), variant: 'destructive' }),
    });
  };
  const createLead = () => {
    if (!capture.name.trim() || !capture.originalMessage.trim() || !hasContactIdentifier) return;
    receive.mutate({ data: {
      source: capture.source, name: capture.name, originalMessage: capture.originalMessage,
      ...(capture.companyName?.trim() ? { companyName: capture.companyName } : {}),
      ...(capture.email?.trim() ? { email: capture.email } : {}),
      ...(capture.phone?.trim() ? { phone: capture.phone } : {}),
      ...(capture.username?.trim() ? { username: capture.username } : {}),
    } }, {
      onSuccess: (result) => {
        qc.setQueryData(getGetLeadInboxItemQueryKey(result.lead.id), result.lead);
        invalidateInbox();
        void qc.invalidateQueries({ queryKey: getListLeadInboxMessagesQueryKey(result.lead.id) });
        setCaptureOpen(false);
        setCapture({ source: 'manual', name: '', originalMessage: '' });
        setSelectedId(result.lead.id);
        toast({ title: result.duplicate ? t('Messaggio aggiunto a un contatto esistente', 'Mensaje añadido a un contacto existente') : t('Contatto acquisito', 'Contacto recibido') });
      },
      onError: (error) => toast({ title: leadErrorCode(error) === 'LEAD_IDENTITY_CONFLICT'
        ? t('Gli identificativi indicano contatti diversi. Verifica email, telefono e nome utente.', 'Los identificadores corresponden a contactos distintos. Revisa el email, teléfono y usuario.')
        : t('Acquisizione non riuscita', 'No se pudo recibir'), variant: 'destructive' }),
    });
  };
  const statusLabel = (value: string) => value === 'new' ? t('Nuovo', 'Nuevo')
    : value === 'in_review' ? t('In revisione', 'En revisión')
      : value === 'to_verify' ? t('Da verificare', 'Por verificar')
        : value === 'qualified' ? t('Qualificato', 'Cualificado') : t('Scartato', 'Descartado');
  const sourceLabel = (value: string) => value === 'email' ? 'Email'
    : value === 'instagram' ? 'Instagram'
      : value === 'tiktok' ? 'TikTok'
        : value === 'whatsapp' ? 'WhatsApp'
          : value === 'website' ? t('Sito web', 'Sitio web')
            : value === 'business_scraper' ? t('Business Scraper', 'Business Scraper')
              : t('Manuale', 'Manual');
  const providerLabel = (id: string) => id === 'email' ? 'Email' : id === 'instagram' ? 'Instagram' : id === 'tiktok' ? 'TikTok' : id;
  const integrationProviders = ['email', 'instagram', 'tiktok'].map((id) => ({ id, provider: hub.data?.providers.find((p) => p.id === id) }));
  const connectedProviderCount = integrationProviders.filter(({ provider }) => provider?.status === 'connected').length;
  const providerSummary = !hub.data ? t('Stato dei provider in caricamento', 'Cargando estado de proveedores')
    : connectedProviderCount === 0 ? t('Nessun provider collegato', 'Ningún proveedor conectado')
    : connectedProviderCount === 1 ? t('1 provider collegato per altri moduli', '1 proveedor conectado para otros módulos')
    : t(`${connectedProviderCount} provider collegati per altri moduli`, `${connectedProviderCount} proveedores conectados para otros módulos`);
  const leadErrorCode = (error: unknown) => {
    if (!error || typeof error !== 'object') return '';
    const data = (error as { data?: unknown }).data;
    if (!data || typeof data !== 'object') return '';
    const code = (data as { error?: unknown }).error;
    return typeof code === 'string' ? code : '';
  };
  const messageEditErrorText = (code: string) => code === 'MESSAGE_EDIT_CONFLICT'
    ? t(
      'Il messaggio è cambiato altrove. Il tuo testo è conservato: annulla e riapri per ripartire dalla versione aggiornata.',
      'El mensaje cambió en otra sesión. Tu texto se conserva: cancela y vuelve a editar para partir de la versión actualizada.',
    )
    : code === 'MESSAGE_NOT_EDITABLE'
      ? t('I messaggi ricevuti da canali esterni non si possono modificare.', 'Los mensajes recibidos por canales externos no se pueden editar.')
      : code === 'MESSAGE_REQUIRED'
        ? t('Inserisci un testo non vuoto.', 'Escribe un texto que no esté vacío.')
        : t('Salvataggio non riuscito. Il testo digitato è conservato; riprova.', 'No se pudo guardar. El texto escrito se conserva; inténtalo de nuevo.');
  const beginMessageEdit = (message: LeadInboxMessage) => {
    if (updateMessage.isPending) return;
    setEditingMessageId(message.id);
    setMessageDraft(message.originalMessage);
    setMessageEditErrorCode('');
  };
  const cancelMessageEdit = () => {
    if (updateMessage.isPending) return;
    setEditingMessageId('');
    setMessageDraft('');
    setMessageEditErrorCode('');
  };
  const saveMessageEdit = (message: LeadInboxMessage) => {
    if (
      !activeLead
      || !messageDraft.trim()
      || messageDraft === message.originalMessage
      || updateMessage.isPending
      || messageEditLock.current
    ) return;
    messageEditLock.current = true;
    setMessageEditErrorCode('');
    updateMessage.mutate({
      leadId: activeLead.id,
      messageId: message.id,
      data: { originalMessage: messageDraft, expectedOriginalMessage: message.originalMessage },
    }, {
      onSuccess: (saved) => {
        qc.setQueryData<LeadInboxMessage[]>(
          getListLeadInboxMessagesQueryKey(activeLead.id),
          (current) => {
            const existing = current ?? [];
            return existing.some((entry) => entry.id === saved.id)
              ? existing.map((entry) => entry.id === saved.id ? saved : entry)
              : [...existing, saved];
          },
        );
        void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
        setEditingMessageId('');
        setMessageDraft('');
        setMessageEditErrorCode('');
        toast({ title: t('Messaggio aggiornato', 'Mensaje actualizado') });
      },
      onError: (error) => {
        setMessageEditErrorCode(leadErrorCode(error) || 'MESSAGE_EDIT_SAVE_FAILED');
      },
      onSettled: () => {
        messageEditLock.current = false;
      },
    });
  };
  const formatDate = (date: string) => new Date(date).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

  return <div className="rise">
    <PageHeader kicker={t('NEXTFORM AI · spazio operativo privato', 'NEXTFORM AI · espacio operativo privado')}
      title={t('Inbox contatti', 'Bandeja de contactos')}
      desc={t('Rivedi le richieste e qualificane le più promettenti.', 'Revisa las solicitudes y cualifica las más prometedoras.')}
      actions={<Button onClick={() => setCaptureOpen(true)} data-testid="button-capture-lead"><Plus className="mr-1.5 h-4 w-4" />{t('Acquisisci contatto', 'Añadir contacto')}</Button>} />

    <section className="panel mb-4 border-primary/20 bg-primary/[.035] p-4" data-testid="panel-receipt-state">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 rounded border border-primary/20 bg-primary/10 p-2 text-primary"><CircleAlert className="h-4 w-4" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">{t('Ricezione automatica lead inattiva', 'Recepción automática de leads inactiva')}</h2><span className="rounded-sm border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{providerSummary}</span></div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('Questa inbox non importa ancora email o messaggi diretti. Un provider già collegato può servire ad altri moduli, ma non alimenta l’inbox lead. Nessun dato viene simulato; per ora puoi acquisire contatti manualmente.', 'Esta bandeja todavía no importa correos ni mensajes directos. Un proveedor ya conectado puede servir a otros módulos, pero no alimenta la bandeja de leads. No se simulan datos; por ahora puedes añadir contactos manualmente.')}</p>
        </div>
        <Button size="sm" variant="outline" onClick={() => setLocation('/connections')} data-testid="button-open-connections">{t('Apri connessioni', 'Ver conexiones')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" /></Button>
      </div>
      {hub.isLoading ? <div className="mt-3 h-8 animate-pulse rounded bg-muted/50" aria-label={t('Caricamento stato provider', 'Cargando estado de proveedores')} />
        : hub.isError ? <div className="mt-3 flex items-center justify-between rounded border border-destructive/30 px-3 py-2 text-xs text-destructive" role="alert"><span>{t('Stato provider non disponibile.', 'Estado de proveedores no disponible.')}</span><Button size="sm" variant="outline" onClick={() => hub.refetch()}><RefreshCw className="mr-1 h-3 w-3" />{t('Riprova', 'Reintentar')}</Button></div>
        : <div className="mt-3 grid gap-2 sm:grid-cols-3" data-testid="list-inbox-providers">{integrationProviders.map(({ id, provider }) => {
          const active = provider?.status === 'connected';
          return <div key={id} className="min-w-0 rounded border border-border/80 bg-background/40 px-3 py-2" data-testid={`provider-inbox-${id}`}>
            <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-primary' : provider?.status === 'error' ? 'bg-destructive' : 'bg-muted-foreground/50'}`} /><span className="text-sm font-medium">{providerLabel(id)}</span></div>
              <span className="text-right text-[10px] text-muted-foreground">{active ? t('Provider collegato · import lead inattivo', 'Proveedor conectado · importación inactiva') : provider?.status === 'error' ? t('Errore provider', 'Error del proveedor') : t('Non collegato · OAuth previsto', 'Sin conectar · OAuth previsto')}</span></div>
            <p className="mt-1 truncate text-[10px] text-muted-foreground">{provider?.lastSync ? `${t('Ultimo sync provider', 'Última sincronización del proveedor')}: ${formatDate(provider.lastSync)}` : t('Nessun sync provider registrato', 'Sin sincronización del proveedor registrada')}</p>
            {provider?.lastError && <p className="mt-1 break-words text-[10px] text-destructive" role="status">{t('Ultimo errore', 'Último error')}: {provider.lastError}</p>}
          </div>;
        })}</div>}
      <p className="mt-2 text-[10px] text-muted-foreground">{t('L’acquisizione automatica e gli scope OAuth necessari all’ingresso lead sono pianificati, non attivi. Questa pagina non avvia connessioni o richieste esterne.', 'La recepción automática y los permisos OAuth necesarios para captar leads están previstos, no activos. Esta página no inicia conexiones ni solicitudes externas.')}</p>
    </section>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(370px,.95fr)]">
      <section className="min-w-0">
        <div className="panel mb-3 grid gap-3 p-3 sm:grid-cols-[minmax(170px,1fr)_160px_160px]" data-testid="filters-lead-inbox">
          <Field label={t('Cerca contatti', 'Buscar contactos')}><div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder={t('Nome, email, azienda…', 'Nombre, email, empresa…')} data-testid="input-lead-search" /></div></Field>
          <Field label={t('Stato', 'Estado')}><Select value={status || 'all'} onValueChange={(v) => { setStatus(v === 'all' ? '' : v); setPage(0); }}><SelectTrigger data-testid="filter-lead-status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutti gli stati', 'Todos los estados')}</SelectItem>{statuses.map((s) => <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t('Fonte', 'Origen')}><Select value={source || 'all'} onValueChange={(v) => { setSource(v === 'all' ? '' : v); setPage(0); }}><SelectTrigger data-testid="filter-lead-source"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('Tutte le fonti', 'Todos los orígenes')}</SelectItem>{sources.map((s) => <SelectItem key={s} value={s}>{sourceLabel(s)}</SelectItem>)}</SelectContent></Select></Field>
        </div>
        <div className="mb-2 flex items-center justify-between px-1 text-xs text-muted-foreground"><span>{t('Richieste', 'Solicitudes')} <span className="font-mono text-foreground" data-testid="text-lead-count">{leads.length}</span></span><span>{t('Ultima attività prima', 'Actividad más reciente primero')}</span></div>
        {inbox.isLoading ? <LoadingRows n={5} /> : inbox.isError ? <ErrorBlock message={t('Impossibile caricare l’inbox.', 'No se pudo cargar la bandeja.')} onRetry={() => inbox.refetch()} />
          : !leads.length ? <EmptyBlock title={t('Inbox vuota', 'Bandeja vacía')} desc={t('Le richieste acquisite appariranno qui. Puoi aggiungerne una manualmente per iniziare.', 'Las solicitudes recibidas aparecerán aquí. Puedes añadir una manualmente para empezar.')} action={<Button onClick={() => setCaptureOpen(true)} data-testid="button-empty-capture"><Plus className="mr-1 h-4 w-4" />{t('Acquisisci contatto', 'Añadir contacto')}</Button>} />
            : <ul className="panel divide-y divide-border overflow-hidden" data-testid="list-lead-inbox">{leads.map((lead) => {
              const isSelected = activeLead?.id === lead.id;
              const openLabel = t('Apri lead', 'Abrir lead');
              return <li key={lead.id} data-testid={`row-lead-${lead.id}`}>
                <div className={`flex items-stretch gap-2 p-3 transition-colors hover:bg-muted/30 ${isSelected ? 'bg-primary/[.06] shadow-[inset_2px_0_0_hsl(var(--primary))]' : ''}`}>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-start gap-3 rounded p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    onClick={() => openLeadDetails(lead)}
                    aria-label={`${t('Apri dettaglio lead', 'Abrir detalle del lead')}: ${lead.name}`}
                    title={t('Apri il dettaglio del contatto', 'Abrir el detalle del contacto')}
                    aria-current={isSelected ? 'true' : undefined}
                    data-testid={`button-select-lead-${lead.id}`}
                  >
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-border bg-muted/50 text-xs font-semibold uppercase text-muted-foreground">{lead.name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('')}</div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-semibold" data-testid={`text-lead-name-${lead.id}`}>{lead.name}</h3>{lead.messageCount > 1 && <span className="rounded border border-primary/20 bg-primary/5 px-1.5 py-0.5 font-mono text-[10px] text-primary" data-testid={`badge-duplicate-${lead.id}`}>{lead.messageCount} {t('messaggi', 'mensajes')}</span>}<span className={`ml-auto rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide ${lead.status === 'new' ? 'border-primary/30 text-primary' : 'border-border text-muted-foreground'}`}>{statusLabel(lead.status)}</span></div>
                      <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground"><span>{lead.companyName || lead.email || lead.username || sourceLabel(lead.source)}</span><span>·</span><span>{sourceLabel(lead.lastSource)}</span><span>·</span><span>{formatDate(lead.lastMessageAt)}</span></div>
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-foreground/80" data-testid={`text-lead-preview-${lead.id}`}>{lead.lastMessage}</p>
                    </div>
                  </button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="my-auto shrink-0"
                    onClick={() => openLeadDetails(lead)}
                    aria-label={`${openLabel}: ${lead.name}`}
                    title={t('Visualizza il dettaglio e le azioni del lead', 'Ver el detalle y las acciones del lead')}
                    data-testid={`button-open-lead-${lead.id}`}
                  >{openLabel}</Button>
                </div>
              </li>;
            })}</ul>}
        {(leads.length > 0 || page > 0) && <PaginationControls page={page} hasNext={hasNext} onPrevious={() => setPage((current) => Math.max(0, current - 1))} onNext={() => setPage((current) => current + 1)} testid="pagination-leads" />}
      </section>
      <section className="min-w-0">
        {!activeLead ? requestedLeadId && directLead.isLoading
          ? <div className="panel min-h-64 space-y-3 p-5" role="status" aria-live="polite" data-testid="loading-direct-lead"><div className="h-5 w-2/5 animate-pulse rounded bg-muted" /><div className="h-4 w-3/5 animate-pulse rounded bg-muted/70" /><div className="h-24 animate-pulse rounded bg-muted/50" /></div>
          : <div className="panel flex min-h-64 flex-col items-center justify-center p-8 text-center" data-testid="empty-lead-detail"><div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/5 text-primary"><Inbox className="h-5 w-5" /></div><h2 className="font-semibold">{t('Seleziona una richiesta', 'Selecciona una solicitud')}</h2><p className="mt-1 max-w-xs text-sm text-muted-foreground">{t('Esamina il messaggio originale, aggiorna lo stato e decidi se qualificarlo.', 'Revisa el mensaje original, actualiza el estado y decide si cualificarlo.')}</p></div>
           : <div ref={detailPanelRef} className="panel overflow-hidden scroll-mt-4" data-testid="panel-lead-detail">
            <div className="border-b border-border p-4 sm:p-5">
               <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                 <div className="min-w-0">
                   <div className="kicker mb-1">{sourceLabel(activeLead.source)} · {formatDate(activeLead.receivedAt)}</div>
                   <h2 className="break-words text-xl font-semibold tracking-tight" data-testid="text-detail-lead-name">{activeLead.name}</h2>
                   <p className="mt-1 text-sm text-muted-foreground">{activeLead.companyName || t('Azienda non indicata', 'Empresa no indicada')}</p>
                 </div>
                 <div className="flex shrink-0 flex-wrap items-center gap-2">
                   <span className="rounded-sm border border-border px-2 py-1 font-mono text-[10px] uppercase text-muted-foreground">{statusLabel(activeLead.status)}</span>
                   <Button
                     size="sm"
                     onClick={() => openLinkedOpportunityComposer(activeLead)}
                     disabled={createLeadOpportunity.isPending}
                     aria-label={activeLead.opportunityId ? t('Apri opportunità collegata', 'Abrir oportunidad vinculada') : t('Crea opportunità collegata', 'Crear oportunidad vinculada')}
                     title={activeLead.opportunityId ? t('Questa richiesta ha già un’opportunità collegata', 'Esta solicitud ya tiene una oportunidad vinculada') : t('Crea una nuova opportunità collegata a questo lead', 'Crear una nueva oportunidad vinculada a este lead')}
                     data-testid="button-create-linked-opportunity-header"
                   ><ArrowRight className="mr-1.5 h-4 w-4" />{activeLead.opportunityId ? t('Apri opportunità collegata', 'Abrir oportunidad vinculada') : t('Crea opportunità collegata', 'Crear oportunidad vinculada')}</Button>
                 </div>
               </div>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">{activeLead.email && <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{activeLead.email}</span>}{activeLead.phone && <span>{activeLead.phone}</span>}{activeLead.username && <span className="inline-flex items-center gap-1"><AtSign className="h-3.5 w-3.5" />{activeLead.username}</span>}</div>
              {activeLead.source === 'business_scraper' && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                {activeLead.sourceUrl && <a href={activeLead.sourceUrl} target="_blank" rel="noreferrer" className="break-all text-primary underline-offset-2 hover:underline">{t('Apri URL fonte', 'Abrir URL de origen')} ↗</a>}
                {activeLead.collectedAt && <span>{t('Raccolto', 'Recopilado')}: {formatDate(activeLead.collectedAt)}</span>}
                {activeLead.leadScore !== null && activeLead.leadScore !== undefined && <span>{t('Punteggio', 'Puntuación')}: {activeLead.leadScore}/100</span>}
              </div>}
               {!!activeLead.acquisitionProvenance?.length && <details className="mt-3 rounded border border-border bg-muted/20 px-3 py-2 text-xs" data-testid="lead-acquisition-provenance">
                 <summary className="cursor-pointer font-medium">{t('Origine acquisizione', 'Origen de adquisición')} · {activeLead.acquisitionProvenance.length}</summary>
                 <ul className="mt-2 space-y-2 text-muted-foreground">
                   {activeLead.acquisitionProvenance.map((origin) => <li key={`${origin.scanId}:${origin.candidateId}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                     <Link className="text-primary underline" href={`/business-scraper?scanId=${encodeURIComponent(origin.scanId)}${origin.strategyId ? `&strategyId=${encodeURIComponent(origin.strategyId)}` : ''}`}>{t('Apri ricerca', 'Abrir búsqueda')}</Link>
                     {origin.strategyId && <Link className="text-primary underline" href={`/acquisition-strategy/${encodeURIComponent(origin.strategyId)}`}>{t('Apri strategia', 'Abrir estrategia')}</Link>}
                     {origin.opportunityId && <Link className="text-primary underline" href={`/opportunities?open=${encodeURIComponent(origin.opportunityId)}`}>{t('Apri opportunità collegata', 'Abrir oportunidad vinculada')}</Link>}
                     <span className="font-mono text-[10px]">{t('Candidato', 'Candidato')}: {origin.candidateId}</span>
                   </li>)}
                 </ul>
               </details>}
            </div>
            <div className="space-y-5 p-4 sm:p-5">
              <section><div className="mb-2 flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-primary" /><h3 className="text-xs font-semibold uppercase tracking-wider">{t('Messaggi', 'Mensajes')}</h3><span className="ml-auto font-mono text-[10px] text-muted-foreground">{activeLead.messageCount}</span></div>
                {messages.isLoading ? <div className="space-y-2"><div className="h-16 animate-pulse rounded bg-muted/50" /><div className="h-10 animate-pulse rounded bg-muted/30" /></div>
                  : messages.isError ? <div className="rounded border border-destructive/30 p-3 text-xs text-destructive" role="alert"><p>{t('Cronologia non disponibile.', 'Historial no disponible.')}</p><Button size="sm" variant="outline" className="mt-2" onClick={() => messages.refetch()}>{t('Riprova', 'Reintentar')}</Button></div>
                    : <div className="space-y-2">{(messages.data?.length ? messages.data : [{
                      id: activeLead.id,
                      leadId: activeLead.id,
                      source: activeLead.source,
                      receivedAt: activeLead.receivedAt,
                      originalMessage: activeLead.originalMessage,
                      editedAt: null,
                    }]).map((message) => {
                      const editing = editingMessageId === message.id;
                      return <article key={message.id} className="rounded border border-border bg-muted/20 p-3" data-testid={`message-lead-${message.id}`}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-mono uppercase">{sourceLabel(message.source)}</span>
                            <span data-testid={`message-date-${message.id}`}>{formatDate(message.receivedAt)}</span>
                            {message.editedAt && <span
                              className="rounded border border-border px-1.5 py-0.5"
                              title={t(`Modificato il ${formatDate(message.editedAt)}`, `Editado el ${formatDate(message.editedAt)}`)}
                              data-testid={`message-edited-${message.id}`}
                              aria-label={t(`Modificato il ${formatDate(message.editedAt)}`, `Editado el ${formatDate(message.editedAt)}`)}
                            >{t('Modificato', 'Editado')}</span>}
                          </div>
                          {message.source === 'manual' && !editing && <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            disabled={!!editingMessageId || updateMessage.isPending}
                            onClick={() => beginMessageEdit(message)}
                            aria-label={t('Modifica messaggio manuale', 'Editar mensaje manual')}
                            title={t('Modifica il testo inserito manualmente', 'Editar el texto introducido manualmente')}
                            data-testid={`button-edit-message-${message.id}`}
                          >{t('Modifica', 'Editar')}</Button>}
                        </div>
                        {editing ? <div className="space-y-2">
                          <label className="sr-only" htmlFor={`textarea-message-${message.id}`}>{t('Testo del messaggio', 'Texto del mensaje')}</label>
                          <Textarea
                            id={`textarea-message-${message.id}`}
                            autoFocus
                            rows={4}
                            maxLength={12000}
                            value={messageDraft}
                            onChange={(event) => {
                              setMessageDraft(event.target.value);
                              setMessageEditErrorCode('');
                            }}
                            aria-describedby={messageEditErrorCode ? `message-edit-error-${message.id}` : undefined}
                            data-testid={`textarea-edit-message-${message.id}`}
                          />
                          {messageEditErrorCode && <p
                            id={`message-edit-error-${message.id}`}
                            className="text-xs text-destructive"
                            role="alert"
                            data-testid={`message-edit-error-${message.id}`}
                          >{messageEditErrorText(messageEditErrorCode)}</p>}
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button type="button" size="sm" variant="outline" disabled={updateMessage.isPending} onClick={cancelMessageEdit} data-testid={`button-cancel-message-${message.id}`}>{t('Annulla', 'Cancelar')}</Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={updateMessage.isPending || !messageDraft.trim() || messageDraft === message.originalMessage}
                              aria-busy={updateMessage.isPending}
                              onClick={() => saveMessageEdit(message)}
                              data-testid={`button-save-message-${message.id}`}
                            ><Check className="mr-1.5 h-3.5 w-3.5" />{t('Salva', 'Guardar')}</Button>
                          </div>
                        </div> : <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.originalMessage}</p>}
                      </article>;
                    })}</div>}
              </section>
              <section className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <Field label={t('Stato richiesta', 'Estado de solicitud')}><Select value={activeLead.status} onValueChange={(v) => updateLead(activeLead, { status: v as LeadInboxStatus }, t('Stato aggiornato', 'Estado actualizado'))}><SelectTrigger data-testid="select-detail-status"><SelectValue /></SelectTrigger><SelectContent>{statuses.map((s) => <SelectItem key={s} value={s}>{statusLabel(s)}</SelectItem>)}</SelectContent></Select></Field>
                <Field label={t('Assegnato a', 'Asignado a')}><div className="flex gap-2"><Input value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder={t('Nome responsabile', 'Nombre responsable')} data-testid="input-assignee" /><Button size="icon" variant="outline" aria-label={t('Salva assegnazione', 'Guardar asignación')} disabled={update.isPending || assignee === (activeLead.assignedTo || '')} onClick={() => updateLead(activeLead, { assignedTo: assignee.trim() || null }, t('Assegnazione aggiornata', 'Asignación actualizada'))} data-testid="button-save-assignee"><Check className="h-4 w-4" /></Button></div></Field>
                <Field label={t('Collega cliente', 'Vincular cliente')}><Select value={activeLead.clientId || 'none'} onValueChange={(v) => updateLead(activeLead, { clientId: v === 'none' ? null : v }, t('Cliente collegato', 'Cliente vinculado'))}><SelectTrigger data-testid="select-link-client"><SelectValue placeholder={t('Nessun cliente', 'Sin cliente')} /></SelectTrigger><SelectContent><SelectItem value="none">{t('Nessun cliente', 'Sin cliente')}</SelectItem>{(clients.data ?? []).map((client) => <SelectItem value={client.id} key={client.id}>{client.title}</SelectItem>)}</SelectContent></Select></Field>
                <Field label={t('Collega opportunità', 'Vincular oportunidad')}><Select value={activeLead.opportunityId || 'none'} onValueChange={(v) => updateLead(activeLead, { opportunityId: v === 'none' ? null : v }, t('Opportunità collegata', 'Oportunidad vinculada'))}><SelectTrigger data-testid="select-link-opportunity"><SelectValue placeholder={t('Nessuna opportunità', 'Sin oportunidad')} /></SelectTrigger><SelectContent><SelectItem value="none">{t('Nessuna opportunità', 'Sin oportunidad')}</SelectItem>{(opportunities.data ?? []).map((opportunity) => <SelectItem value={opportunity.id} key={opportunity.id}>{opportunity.title}</SelectItem>)}</SelectContent></Select></Field>
              </section>
               <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {activeLead.clientId && <span className="inline-flex items-center gap-1.5 rounded border border-border px-2 py-1 text-[11px] text-muted-foreground"><Building2 className="h-3 w-3" />{clients.data?.find((c) => c.id === activeLead.clientId)?.title || t('Cliente collegato', 'Cliente vinculado')}</span>}
                {activeLead.opportunityId && <Button size="sm" variant="outline" onClick={() => setLocation(`/opportunities?open=${encodeURIComponent(activeLead.opportunityId!)}`)} data-testid="button-open-linked-opportunity">{t('Apri opportunità', 'Abrir oportunidad')}<ArrowUpRight className="ml-1.5 h-3 w-3" /></Button>}
                 <Button
                   size="sm"
                   onClick={() => openLinkedOpportunityComposer(activeLead)}
                   disabled={createLeadOpportunity.isPending}
                   aria-label={activeLead.opportunityId ? t('Apri opportunità collegata', 'Abrir oportunidad vinculada') : t('Crea opportunità collegata', 'Crear oportunidad vinculada')}
                   title={activeLead.opportunityId ? t('Questa richiesta ha già un’opportunità collegata', 'Esta solicitud ya tiene una oportunidad vinculada') : t('Crea una nuova opportunità collegata a questo lead', 'Crear una nueva oportunidad vinculada a este lead')}
                   data-testid="button-create-linked-opportunity-actions"
                 ><ArrowRight className="mr-1.5 h-4 w-4" />{activeLead.opportunityId ? t('Apri opportunità collegata', 'Abrir oportunidad vinculada') : t('Crea opportunità collegata', 'Crear oportunidad vinculada')}</Button>
                 {!activeLead.clientId && <Button size="sm" variant="outline" onClick={() => beginConversion(activeLead)} data-testid="button-convert-lead"><Check className="mr-1.5 h-3.5 w-3.5" />{t('Qualifica e converti', 'Cualificar y convertir')}</Button>}
                 <p className="basis-full text-xs text-muted-foreground">{t(
                   'Crea opportunità collegata registra solo l’opportunità. “Qualifica e converti” crea o collega anche la scheda cliente.',
                   'Crear oportunidad vinculada registra solo la oportunidad. «Cualificar y convertir» también crea o vincula la ficha del cliente.',
                 )}</p>
              </div>
            </div>
          </div>}
      </section>
    </div>

    {captureOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('Acquisisci contatto', 'Añadir contacto')} data-testid="dialog-capture-lead">
      <div className="panel my-auto w-full max-w-xl p-5 sm:p-6">
        <div className="mb-5 flex items-start justify-between"><div><div className="kicker mb-1">{t('Inserimento manuale', 'Entrada manual')}</div><h2 className="text-lg font-semibold">{t('Nuova richiesta', 'Nueva solicitud')}</h2></div><Button size="icon" variant="ghost" onClick={() => setCaptureOpen(false)} aria-label={t('Chiudi', 'Cerrar')} data-testid="button-close-capture"><X className="h-4 w-4" /></Button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Fonte', 'Origen')}><Select value={capture.source} onValueChange={(v) => setCapture({ ...capture, source: v as LeadInboxSource })}><SelectTrigger data-testid="input-capture-source"><SelectValue /></SelectTrigger><SelectContent>{captureSources.map((s) => <SelectItem key={s} value={s}>{sourceLabel(s)}</SelectItem>)}</SelectContent></Select></Field>
          <Field label={t('Nome', 'Nombre')}><Input value={capture.name} onChange={(e) => setCapture({ ...capture, name: e.target.value })} required data-testid="input-capture-name" /></Field>
          <Field label={t('Azienda', 'Empresa')}><Input value={capture.companyName || ''} onChange={(e) => setCapture({ ...capture, companyName: e.target.value })} data-testid="input-capture-company" /></Field>
          <Field label="Email"><Input type="email" value={capture.email || ''} onChange={(e) => setCapture({ ...capture, email: e.target.value })} data-testid="input-capture-email" /></Field>
          <Field label={t('Telefono', 'Teléfono')}><Input value={capture.phone || ''} onChange={(e) => setCapture({ ...capture, phone: e.target.value })} data-testid="input-capture-phone" /></Field>
          <Field label={t('Nome utente', 'Usuario')}><Input value={capture.username || ''} onChange={(e) => setCapture({ ...capture, username: e.target.value })} data-testid="input-capture-username" /></Field>
          <div className="sm:col-span-2"><Field label={t('Messaggio originale', 'Mensaje original')}><textarea className="min-h-32 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={capture.originalMessage} onChange={(e) => setCapture({ ...capture, originalMessage: e.target.value })} required data-testid="input-capture-message" /></Field></div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{t('Il messaggio viene conservato esattamente come inserito.', 'El mensaje se conserva tal como se introduce.')}</p>
        {!hasContactIdentifier && <p className="mt-2 text-xs text-destructive" role="alert">{t('Inserisci almeno email, telefono o nome utente per deduplicare il contatto.', 'Introduce al menos email, teléfono o usuario para deduplicar el contacto.')}</p>}
        <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setCaptureOpen(false)} data-testid="button-cancel-capture">{t('Annulla', 'Cancelar')}</Button><Button onClick={createLead} disabled={receive.isPending || !capture.name.trim() || !capture.originalMessage.trim() || !hasContactIdentifier} data-testid="button-submit-capture">{receive.isPending ? t('Acquisizione…', 'Añadiendo…') : t('Salva richiesta', 'Guardar solicitud')}</Button></div>
      </div>
    </div>}

    <Dialog open={opportunityOpen} onOpenChange={(open) => { if (!open) closeLinkedOpportunityComposer(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl" data-testid="dialog-create-linked-opportunity">
        <DialogHeader>
          <DialogTitle>{t('Crea opportunità collegata', 'Crear oportunidad vinculada')}</DialogTitle>
          <DialogDescription>{t(
            'Rivedi e modifica i dati. L’opportunità verrà collegata a questo lead senza creare un cliente.',
            'Revisa y edita los datos. La oportunidad se vinculará a este lead sin crear un cliente.',
          )}</DialogDescription>
        </DialogHeader>
        {opportunityDraft && <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Azienda *', 'Empresa *')}><Input autoFocus value={opportunityDraft.companyName} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, companyName: event.target.value })} data-testid="input-linked-opportunity-company" /></Field>
            <Field label={t('Contatto', 'Contacto')}><Input value={opportunityDraft.contactName || ''} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, contactName: event.target.value })} data-testid="input-linked-opportunity-contact" /></Field>
            <div className="sm:col-span-2"><Field label={t('Esigenza *', 'Necesidad *')}><Textarea rows={3} value={opportunityDraft.need} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, need: event.target.value })} data-testid="input-linked-opportunity-need" /></Field></div>
            <Field label={t('Prossima azione *', 'Próxima acción *')}><Input value={opportunityDraft.nextAction} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, nextAction: event.target.value })} data-testid="input-linked-opportunity-next-action" /></Field>
            <Field label={t('Data prossima azione *', 'Fecha de próxima acción *')}><Input type="date" value={opportunityDraft.nextActionDate} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, nextActionDate: event.target.value })} data-testid="input-linked-opportunity-next-date" /></Field>
          </div>
          <details className="rounded border border-border px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" data-testid="details-linked-opportunity">{t('Dettagli facoltativi', 'Detalles opcionales')}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t('Servizio interessato', 'Servicio de interés')}><Input value={opportunityDraft.interestedService || ''} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, interestedService: event.target.value })} data-testid="input-linked-opportunity-service" /></Field>
              <Field label={t('Valore stimato (€)', 'Valor estimado (€)')}><Input type="number" min="0" value={opportunityDraft.estimatedValue ?? ''} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, estimatedValue: event.target.value === '' ? undefined : Number(event.target.value) })} data-testid="input-linked-opportunity-value" /></Field>
              <Field label={t('Probabilità (%)', 'Probabilidad (%)')}><Input type="number" min="0" max="100" value={opportunityDraft.probability ?? 25} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, probability: Number(event.target.value) })} data-testid="input-linked-opportunity-probability" /></Field>
              <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}><Textarea rows={2} value={opportunityDraft.notes || ''} onChange={(event) => setOpportunityDraft({ ...opportunityDraft, notes: event.target.value })} data-testid="input-linked-opportunity-notes" /></Field></div>
            </div>
          </details>
          <section className="rounded-md border border-primary/25 bg-primary/[.04] p-3" aria-label={t('Anteprima opportunità', 'Vista previa de la oportunidad')} data-testid="preview-linked-opportunity">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">{t('Anteprima', 'Vista previa')}</h3>
            <p className="mt-2 text-sm font-semibold">{opportunityDraft.companyName || t('Azienda da definire', 'Empresa por definir')} · {opportunityDraft.contactName || t('Contatto da definire', 'Contacto por definir')}</p>
            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{opportunityDraft.need || t('Esigenza da definire', 'Necesidad por definir')}</p>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{t('Fase: Qualificata', 'Fase: Cualificada')}</span>
              {opportunityDraft.interestedService?.trim() && <span>{t('Servizio', 'Servicio')}: {opportunityDraft.interestedService}</span>}
              {opportunityDraft.estimatedValue !== undefined && <span>{t('Valore', 'Valor')}: €{opportunityDraft.estimatedValue}</span>}
              <span>{t('Prossimo passo', 'Siguiente paso')}: {opportunityDraft.nextAction || '—'} · {opportunityDraft.nextActionDate || '—'}</span>
            </div>
          </section>
          {opportunityError && <div className="rounded border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role={duplicateOpportunityId ? 'status' : 'alert'} data-testid="linked-opportunity-error">
            <p>{opportunityError}</p>
            {duplicateOpportunityId && <Button
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() => {
                const id = duplicateOpportunityId;
                setOpportunityOpen(false);
                setOpportunityDraft(null);
                setOpportunityLeadId('');
                setLocation(`/opportunities?open=${encodeURIComponent(id)}`);
              }}
              data-testid="button-open-duplicate-linked-opportunity"
            >{t('Apri opportunità esistente', 'Abrir oportunidad existente')}</Button>}
          </div>}
          <DialogFooter>
            <Button variant="ghost" onClick={closeLinkedOpportunityComposer} disabled={createLeadOpportunity.isPending} data-testid="button-cancel-linked-opportunity">{t('Annulla', 'Cancelar')}</Button>
            <Button
              onClick={submitLinkedOpportunity}
              disabled={createLeadOpportunity.isPending || !opportunityDraft.companyName.trim() || !opportunityDraft.need.trim() || !opportunityDraft.nextAction.trim() || !opportunityDraft.nextActionDate}
              aria-label={t('Conferma e crea opportunità collegata', 'Confirmar y crear oportunidad vinculada')}
              data-testid="button-confirm-linked-opportunity"
            >{createLeadOpportunity.isPending ? t('Creazione…', 'Creando…') : t('Conferma e crea opportunità', 'Confirmar y crear oportunidad')}</Button>
          </DialogFooter>
        </div>}
      </DialogContent>
    </Dialog>

    {conversionOpen && activeLead && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('Converti richiesta', 'Convertir solicitud')} data-testid="dialog-convert-lead">
      <div className="panel my-auto w-full max-w-2xl p-5 sm:p-6">
        {!confirmConversion ? <>
          <div className="mb-5 flex items-start justify-between"><div><div className="kicker mb-1">{t('Conversione controllata', 'Conversión controlada')}</div><h2 className="text-lg font-semibold">{t('Qualifica e converti', 'Cualificar y convertir')}</h2><p className="mt-1 text-xs text-muted-foreground">{activeLead.opportunityId
            ? t('Crea o collega la scheda cliente all’opportunità già esistente.', 'Crea o vincula la ficha del cliente a la oportunidad existente.')
            : t('Crea o collega la scheda cliente insieme all’opportunità.', 'Crea o vincula la ficha del cliente junto con la oportunidad.')}</p></div><Button size="icon" variant="ghost" onClick={() => setConversionOpen(false)} aria-label={t('Chiudi', 'Cerrar')} data-testid="button-close-conversion"><X className="h-4 w-4" /></Button></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Azienda', 'Empresa')}><Input value={conversion.companyName} onChange={(e) => setConversion({ ...conversion, companyName: e.target.value })} data-testid="input-convert-company" /></Field>
            <Field label={t('Referente', 'Contacto')}><Input value={conversion.contactName || ''} onChange={(e) => setConversion({ ...conversion, contactName: e.target.value })} data-testid="input-convert-contact" /></Field>
            <Field label={t('Cliente esistente, opzionale', 'Cliente existente, opcional')}><Select value={conversion.clientId || 'new'} onValueChange={(v) => setConversion({ ...conversion, clientId: v === 'new' ? null : v })}><SelectTrigger data-testid="select-convert-client"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">{t('Crea nuovo cliente', 'Crear nuevo cliente')}</SelectItem>{(clients.data ?? []).map((client) => <SelectItem key={client.id} value={client.id}>{client.title}</SelectItem>)}</SelectContent></Select></Field>
            <Field label={t('Servizio di interesse', 'Servicio de interés')}><Input value={conversion.interestedService || ''} onChange={(e) => setConversion({ ...conversion, interestedService: e.target.value })} data-testid="input-convert-service" /></Field>
            <div className="sm:col-span-2"><Field label={t('Esigenza', 'Necesidad')}><textarea className="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={conversion.need} onChange={(e) => setConversion({ ...conversion, need: e.target.value })} data-testid="input-convert-need" /></Field></div>
            <Field label={t('Valore stimato', 'Valor estimado')}><Input type="number" min="0" value={conversion.estimatedValue ?? ''} onChange={(e) => setConversion({ ...conversion, estimatedValue: e.target.value === '' ? undefined : Number(e.target.value) })} data-testid="input-convert-value" /></Field>
            <Field label={t('Probabilità (%)', 'Probabilidad (%)')}><Input type="number" min="0" max="100" value={conversion.probability ?? ''} onChange={(e) => setConversion({ ...conversion, probability: e.target.value === '' ? undefined : Number(e.target.value) })} data-testid="input-convert-probability" /></Field>
            <Field label={t('Prossima azione', 'Próxima acción')}><Input value={conversion.nextAction} onChange={(e) => setConversion({ ...conversion, nextAction: e.target.value })} data-testid="input-convert-action" /></Field>
            <Field label={t('Data prossima azione', 'Fecha de próxima acción')}><Input type="date" value={conversion.nextActionDate} onChange={(e) => setConversion({ ...conversion, nextActionDate: e.target.value })} data-testid="input-convert-date" /></Field>
            <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}><textarea className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={conversion.notes || ''} onChange={(e) => setConversion({ ...conversion, notes: e.target.value })} data-testid="input-convert-notes" /></Field></div>
          </div>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setConversionOpen(false)} data-testid="button-cancel-conversion">{t('Annulla', 'Cancelar')}</Button><Button onClick={() => setConfirmConversion(true)} disabled={!conversion.companyName.trim() || !conversion.need.trim() || !conversion.nextAction.trim() || !conversion.nextActionDate} data-testid="button-review-conversion">{t('Rivedi conversione', 'Revisar conversión')}<ChevronRight className="ml-1 h-4 w-4" /></Button></div>
        </> : <div>
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded border border-primary/25 bg-primary/10 text-primary"><CircleAlert className="h-5 w-5" /></div>
          <div className="kicker mb-1">{t('Conferma necessaria', 'Se requiere confirmación')}</div><h2 className="text-lg font-semibold">{activeLead.opportunityId
            ? t('Collegare la scheda cliente?', '¿Vincular la ficha del cliente?')
            : t('Creare cliente e opportunità?', '¿Crear cliente y oportunidad?')}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{activeLead.opportunityId
            ? t('Verrà creato o collegato solo il cliente e associato all’opportunità già presente per', 'Solo se creará o vinculará el cliente y se asociará a la oportunidad existente para')
            : t('Verranno creati o collegati i record cliente e opportunità per', 'Se crearán o vincularán los registros de cliente y oportunidad para')} <strong className="text-foreground">{conversion.companyName}</strong>. {t('L’azione non parte finché non la confermi.', 'La acción no se ejecutará hasta que la confirmes.')}</p>
          <div className="mt-4 rounded border border-border bg-muted/20 p-3 text-xs"><div className="font-medium">{conversion.nextAction}</div><div className="mt-1 text-muted-foreground">{t('Data', 'Fecha')}: {conversion.nextActionDate} · {t('Probabilità', 'Probabilidad')}: {conversion.probability ?? 0}%</div></div>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirmConversion(false)} data-testid="button-back-conversion">{t('Torna ai dati', 'Volver a los datos')}</Button><Button onClick={submitConversion} disabled={convert.isPending} data-testid="button-confirm-conversion">{convert.isPending ? t('Creazione…', 'Creando…') : t('Conferma e crea', 'Confirmar y crear')}</Button></div>
        </div>}
      </div>
    </div>}
  </div>;
}
