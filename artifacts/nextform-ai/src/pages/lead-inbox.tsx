import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { ArrowUpRight, AtSign, Building2, Check, ChevronRight, CircleAlert, Inbox, Mail, MessageSquareText, Plus, RefreshCw, Search, X } from 'lucide-react';
import {
  getListLeadInboxQueryKey, getListLeadInboxMessagesQueryKey, getListRecordsQueryKey,
  getGetIntegrationHubQueryKey, useListLeadInbox, useReceiveLeadInbox, useUpdateLeadInbox,
  useListLeadInboxMessages, useConvertLeadInbox, useListRecords, useGetIntegrationHub,
  type LeadInboxItem, type LeadInboxReceive, type LeadInboxStatus, type LeadInboxSource,
  type LeadInboxConversionInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useDebounced, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { PaginationControls } from '@/components/pagination-controls';

const statuses: LeadInboxStatus[] = ['new', 'in_review', 'to_verify', 'qualified', 'discarded'];
const sources: LeadInboxSource[] = ['email', 'instagram', 'tiktok', 'whatsapp', 'website', 'business_scraper', 'manual'];
const captureSources: LeadInboxSource[] = ['email', 'instagram', 'tiktok', 'manual'];

export default function LeadInbox() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const debouncedSearch = useDebounced(search.trim());
  const [page, setPage] = useState(0);
  const pageSize = 50;
  const [selectedId, setSelectedId] = useState('');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [conversionOpen, setConversionOpen] = useState(false);
  const [confirmConversion, setConfirmConversion] = useState(false);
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
  const clientsParams = { kind: 'client' as const };
  const opportunitiesParams = { kind: 'opportunity' as const };
  const clients = useListRecords(clientsParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(clientsParams) } });
  const opportunities = useListRecords(opportunitiesParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(opportunitiesParams) } });
  const hub = useGetIntegrationHub({ query: { enabled: signedIn, queryKey: getGetIntegrationHubQueryKey() } });
  const receive = useReceiveLeadInbox();
  const update = useUpdateLeadInbox();
  const convert = useConvertLeadInbox();
  const leads = (inbox.data ?? []).slice(0, pageSize);
  const hasNext = (inbox.data?.length ?? 0) > pageSize;
  useEffect(() => { setPage(0); }, [status, source, debouncedSearch]);
  useEffect(() => {
    const requestedLeadId = new URLSearchParams(window.location.search).get('open');
    if (requestedLeadId && inbox.data?.some((lead) => lead.id === requestedLeadId)) setSelectedId(requestedLeadId);
  }, [inbox.data]);
  const hasContactIdentifier = !!capture.email?.trim() || !!capture.phone?.trim() || !!capture.username?.trim();
  const activeLead = leads.find((lead) => lead.id === selectedId) ?? null;
  const messages = useListLeadInboxMessages(activeLead?.id ?? '', {
    query: { enabled: signedIn && !!activeLead, queryKey: getListLeadInboxMessagesQueryKey(activeLead?.id ?? '') },
  });
  const invalidateInbox = () => {
    void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
    void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey(params) });
  };
  const updateLead = (lead: LeadInboxItem, data: { status?: LeadInboxStatus; assignedTo?: string | null; clientId?: string | null; opportunityId?: string | null }, success: string) => {
    update.mutate({ leadId: lead.id, data }, {
      onSuccess: () => { invalidateInbox(); toast({ title: success }); },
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
              return <li key={lead.id} data-testid={`row-lead-${lead.id}`}><button type="button" className={`w-full p-4 text-left transition-colors hover:bg-muted/30 ${isSelected ? 'bg-primary/[.06] shadow-[inset_2px_0_0_hsl(var(--primary))]' : ''}`} onClick={() => { setSelectedId(lead.id); setAssignee(lead.assignedTo || ''); }} data-testid={`button-select-lead-${lead.id}`}>
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-border bg-muted/50 text-xs font-semibold uppercase text-muted-foreground">{lead.name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('')}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-semibold" data-testid={`text-lead-name-${lead.id}`}>{lead.name}</h3>{lead.messageCount > 1 && <span className="rounded border border-primary/20 bg-primary/5 px-1.5 py-0.5 font-mono text-[10px] text-primary" data-testid={`badge-duplicate-${lead.id}`}>{lead.messageCount} {t('messaggi', 'mensajes')}</span>}<span className={`ml-auto rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide ${lead.status === 'new' ? 'border-primary/30 text-primary' : 'border-border text-muted-foreground'}`}>{statusLabel(lead.status)}</span></div>
                    <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground"><span>{lead.companyName || lead.email || lead.username || sourceLabel(lead.source)}</span><span>·</span><span>{sourceLabel(lead.lastSource)}</span><span>·</span><span>{formatDate(lead.lastMessageAt)}</span></div>
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-foreground/80">{lead.lastMessage}</p>
                  </div>
                  <ChevronRight className={`mt-1 h-4 w-4 shrink-0 ${isSelected ? 'text-primary' : 'text-muted-foreground'}`} />
                </div>
              </button></li>;
            })}</ul>}
        {(leads.length > 0 || page > 0) && <PaginationControls page={page} hasNext={hasNext} onPrevious={() => setPage((current) => Math.max(0, current - 1))} onNext={() => setPage((current) => current + 1)} testid="pagination-leads" />}
      </section>
      <section className="min-w-0">
        {!activeLead ? <div className="panel flex min-h-64 flex-col items-center justify-center p-8 text-center" data-testid="empty-lead-detail"><div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/5 text-primary"><Inbox className="h-5 w-5" /></div><h2 className="font-semibold">{t('Seleziona una richiesta', 'Selecciona una solicitud')}</h2><p className="mt-1 max-w-xs text-sm text-muted-foreground">{t('Esamina il messaggio originale, aggiorna lo stato e decidi se qualificarlo.', 'Revisa el mensaje original, actualiza el estado y decide si cualificarlo.')}</p></div>
          : <div className="panel overflow-hidden" data-testid="panel-lead-detail">
            <div className="border-b border-border p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="kicker mb-1">{sourceLabel(activeLead.source)} · {formatDate(activeLead.receivedAt)}</div><h2 className="break-words text-xl font-semibold tracking-tight" data-testid="text-detail-lead-name">{activeLead.name}</h2><p className="mt-1 text-sm text-muted-foreground">{activeLead.companyName || t('Azienda non indicata', 'Empresa no indicada')}</p></div><span className="rounded-sm border border-border px-2 py-1 font-mono text-[10px] uppercase text-muted-foreground">{statusLabel(activeLead.status)}</span></div>
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">{activeLead.email && <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{activeLead.email}</span>}{activeLead.phone && <span>{activeLead.phone}</span>}{activeLead.username && <span className="inline-flex items-center gap-1"><AtSign className="h-3.5 w-3.5" />{activeLead.username}</span>}</div>
              {activeLead.source === 'business_scraper' && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                {activeLead.sourceUrl && <a href={activeLead.sourceUrl} target="_blank" rel="noreferrer" className="break-all text-primary underline-offset-2 hover:underline">{t('Apri URL fonte', 'Abrir URL de origen')} ↗</a>}
                {activeLead.collectedAt && <span>{t('Raccolto', 'Recopilado')}: {formatDate(activeLead.collectedAt)}</span>}
                {activeLead.leadScore !== null && activeLead.leadScore !== undefined && <span>{t('Punteggio', 'Puntuación')}: {activeLead.leadScore}/100</span>}
              </div>}
            </div>
            <div className="space-y-5 p-4 sm:p-5">
              <section><div className="mb-2 flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-primary" /><h3 className="text-xs font-semibold uppercase tracking-wider">{t('Messaggi', 'Mensajes')}</h3><span className="ml-auto font-mono text-[10px] text-muted-foreground">{activeLead.messageCount}</span></div>
                {messages.isLoading ? <div className="space-y-2"><div className="h-16 animate-pulse rounded bg-muted/50" /><div className="h-10 animate-pulse rounded bg-muted/30" /></div>
                  : messages.isError ? <div className="rounded border border-destructive/30 p-3 text-xs text-destructive" role="alert"><p>{t('Cronologia non disponibile.', 'Historial no disponible.')}</p><Button size="sm" variant="outline" className="mt-2" onClick={() => messages.refetch()}>{t('Riprova', 'Reintentar')}</Button></div>
                    : <div className="space-y-2">{(messages.data?.length ? messages.data : [{ id: activeLead.id, leadId: activeLead.id, source: activeLead.source, receivedAt: activeLead.receivedAt, originalMessage: activeLead.originalMessage }]).map((message) => <article key={message.id} className="rounded border border-border bg-muted/20 p-3" data-testid={`message-lead-${message.id}`}><div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground"><span className="font-mono uppercase">{sourceLabel(message.source)}</span><span>{formatDate(message.receivedAt)}</span></div><p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.originalMessage}</p></article>)}</div>}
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
                {!activeLead.opportunityId && <Button size="sm" onClick={() => beginConversion(activeLead)} data-testid="button-convert-lead"><Check className="mr-1.5 h-3.5 w-3.5" />{t('Qualifica e converti', 'Cualificar y convertir')}</Button>}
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

    {conversionOpen && activeLead && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-background/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={t('Converti richiesta', 'Convertir solicitud')} data-testid="dialog-convert-lead">
      <div className="panel my-auto w-full max-w-2xl p-5 sm:p-6">
        {!confirmConversion ? <>
          <div className="mb-5 flex items-start justify-between"><div><div className="kicker mb-1">{t('Conversione controllata', 'Conversión controlada')}</div><h2 className="text-lg font-semibold">{t('Qualifica come opportunità', 'Cualificar como oportunidad')}</h2><p className="mt-1 text-xs text-muted-foreground">{t('Rivedi i dati prima di creare il record CRM.', 'Revisa los datos antes de crear el registro CRM.')}</p></div><Button size="icon" variant="ghost" onClick={() => setConversionOpen(false)} aria-label={t('Chiudi', 'Cerrar')} data-testid="button-close-conversion"><X className="h-4 w-4" /></Button></div>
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
          <div className="kicker mb-1">{t('Conferma necessaria', 'Se requiere confirmación')}</div><h2 className="text-lg font-semibold">{t('Creare questa opportunità?', '¿Crear esta oportunidad?')}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('Verranno creati o collegati i record cliente e opportunità per', 'Se crearán o vincularán los registros de cliente y oportunidad para')} <strong className="text-foreground">{conversion.companyName}</strong>. {t('L’azione non parte finché non la confermi.', 'La acción no se ejecutará hasta que la confirmes.')}</p>
          <div className="mt-4 rounded border border-border bg-muted/20 p-3 text-xs"><div className="font-medium">{conversion.nextAction}</div><div className="mt-1 text-muted-foreground">{t('Data', 'Fecha')}: {conversion.nextActionDate} · {t('Probabilità', 'Probabilidad')}: {conversion.probability ?? 0}%</div></div>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirmConversion(false)} data-testid="button-back-conversion">{t('Torna ai dati', 'Volver a los datos')}</Button><Button onClick={submitConversion} disabled={convert.isPending} data-testid="button-confirm-conversion">{convert.isPending ? t('Creazione…', 'Creando…') : t('Conferma e crea', 'Confirmar y crear')}</Button></div>
        </div>}
      </div>
    </div>}
  </div>;
}
