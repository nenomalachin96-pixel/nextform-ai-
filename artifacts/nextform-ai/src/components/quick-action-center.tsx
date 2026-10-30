import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { Activity, ArrowRight, Bot, BriefcaseBusiness, Command, FileUp, Search, UserPlus } from 'lucide-react';
import {
  getListActivitiesQueryKey, getListLeadInboxQueryKey, getListRecordsQueryKey,
  useConvertLeadInbox, useCreateOpportunityActivity, useCreateRecord, useListLeadInbox, useListRecords,
  useReceiveLeadInbox, type ActivityInput, type LeadInboxConversionInput, type LeadInboxItem, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/kit';
import { DocumentAttachments } from '@/components/document-archive';
import { useI18n } from '@/lib/i18n';
import { useInternalAuth } from '@/lib/internal-auth';
import { useSignedIn } from '@/lib/use-auth-query';
import { dateAfterLocalDays, getStageGuidance, localDateText } from '@/lib/opportunity-automation';

type Action = 'lead' | 'opportunity' | 'activity' | 'document' | 'agent';
type QuickContext = { action: Action; clientId?: string; opportunityId?: string; title?: string; contact?: string };
type LeadDraft = { name: string; company: string; email: string; phone: string; message: string };
type OpportunityDraft = {
  title: string; contact: string; need: string; value: string; clientId: string;
  service: string; probability: string; source: string; nextAction: string; nextActionDate: string; owner: string; notes: string;
};
type ActivityDraft = { opportunityId: string; type: ActivityInput['type']; title: string; dueDate: string; description: string };

const emptyLead = (): LeadDraft => ({ name: '', company: '', email: '', phone: '', message: '' });
const emptyOpportunity = (owner = '', nextAction = ''): OpportunityDraft => ({
  title: '', contact: '', need: '', value: '', clientId: '', service: '', probability: '10',
  source: 'manual', nextAction, nextActionDate: dateAfterLocalDays(getStageGuidance('new').daysUntil), owner, notes: '',
});
const emptyActivity = (): ActivityDraft => ({ opportunityId: '', type: 'follow_up', title: '', dueDate: localDateText(), description: '' });

export function QuickActionCenter() {
  const { t } = useI18n();
  const auth = useInternalAuth();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action>('lead');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [lead, setLead] = useState<LeadDraft>(emptyLead());
  const [opportunity, setOpportunity] = useState<OpportunityDraft>(() => emptyOpportunity(auth.user?.email ?? ''));
  const [activity, setActivity] = useState<ActivityDraft>(emptyActivity());
  const [followLead, setFollowLead] = useState<LeadInboxItem | null>(null);
  const [documentContext, setDocumentContext] = useState<{ kind: 'client' | 'opportunity' | 'project'; id: string } | undefined>();
  const [error, setError] = useState('');
  const [createdWasExisting, setCreatedWasExisting] = useState(false);
  const recordParams = { kind: 'opportunity' as const };
  const clientParams = { kind: 'client' as const };
  const agentParams = { kind: 'agent' as const };
  const records = useListRecords({}, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey() } });
  const opportunities = useListRecords(recordParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(recordParams) } });
  const clients = useListRecords(clientParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(clientParams) } });
  const agents = useListRecords(agentParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(agentParams) } });
  const inbox = useListLeadInbox({}, { query: { enabled: signedIn, queryKey: getListLeadInboxQueryKey() } });
  const createRecord = useCreateRecord();
  const receiveLead = useReceiveLeadInbox();
  const createActivity = useCreateOpportunityActivity();
  const convertLead = useConvertLeadInbox();
  const pending = createRecord.isPending || receiveLead.isPending || createActivity.isPending || convertLead.isPending;
  const allRecords = useMemo(() => records.data ?? [], [records.data]);
  const term = search.trim().toLocaleLowerCase();
  const matches = allRecords.filter((item) => [item.title, item.contact, item.email, item.source, item.need].some((value) => value?.toLocaleLowerCase().includes(term))).slice(0, 8);
  const leadMatches = (inbox.data ?? []).filter((item) => [item.name, item.companyName, item.email].some((value) => value?.toLocaleLowerCase().includes(term))).slice(0, 4);

  const openAction = (next: Action, context?: Omit<QuickContext, 'action'>) => {
    setAction(next);
    setError('');
    setFollowLead(null);
    setCreatedOpportunity(null);
    setCreatedWasExisting(false);
    setSavedActivity(false);
    setSavedActivityOpportunityId(null);
    setOpen(true);
    setDocumentContext(context?.clientId ? { kind: 'client', id: context.clientId } : context?.opportunityId ? { kind: 'opportunity', id: context.opportunityId } : undefined);
    if (next === 'opportunity') setOpportunity((current) => ({
      ...emptyOpportunity(auth.user?.email ?? '', t(...getStageGuidance('new').nextAction)),
      title: context?.title ?? '',
      contact: context?.contact ?? '',
      clientId: context?.clientId ?? '',
    }));
    if (next === 'activity') setActivity({ ...emptyActivity(), opportunityId: context?.opportunityId ?? '' });
  };
  useEffect(() => {
    const openQuick = (event: Event) => {
      const detail = (event as CustomEvent<Action | QuickContext>).detail;
      if (typeof detail === 'string') openAction(detail);
      else openAction(detail?.action ?? 'lead', detail);
    };
    const openSearch = () => { setSearchOpen(true); setSearch(''); };
    const keyboard = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch(); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'j') { event.preventDefault(); openAction('lead'); }
    };
    window.addEventListener('nextform:quick-action', openQuick);
    window.addEventListener('keydown', keyboard);
    return () => { window.removeEventListener('nextform:quick-action', openQuick); window.removeEventListener('keydown', keyboard); };
  }, [auth.user?.email]);

  const reset = () => {
    setOpen(false); setError(''); setFollowLead(null);
    setLead(emptyLead()); setOpportunity(emptyOpportunity(auth.user?.email ?? '', t(...getStageGuidance('new').nextAction))); setActivity(emptyActivity());
    setCreatedOpportunity(null); setCreatedWasExisting(false); setSavedActivity(false); setSavedActivityOpportunityId(null);
  };
  const invalidateCrm = () => {
    void queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey(recordParams) });
    void queryClient.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
  };
  const makeLead = () => {
    setError('');
    if (!lead.name.trim() || !lead.message.trim() || (!lead.email.trim() && !lead.phone.trim())) {
      setError(t('Inserisci nome, messaggio e almeno email o telefono.', 'Introduce nombre, mensaje y al menos email o teléfono.'));
      return;
    }
    if (lead.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email.trim())) {
      setError(t('Inserisci un indirizzo email valido.', 'Introduce una dirección de correo válida.'));
      return;
    }
    receiveLead.mutate({ data: { source: 'manual', name: lead.name.trim(), originalMessage: lead.message.trim(),
      ...(lead.company.trim() ? { companyName: lead.company.trim() } : {}),
      ...(lead.email.trim() ? { email: lead.email.trim() } : {}),
      ...(lead.phone.trim() ? { phone: lead.phone.trim() } : {}),
    } }, {
      onSuccess: (result) => {
        invalidateCrm(); setFollowLead(result.lead); setLead(emptyLead()); setCreatedOpportunity(null); setCreatedWasExisting(false);
      },
      onError: () => setError(t('Non è stato possibile salvare il lead. Riprova.', 'No se pudo guardar el lead. Inténtalo de nuevo.')),
    });
  };
  const makeOpportunity = () => {
    setError('');
    if (!opportunity.title.trim() || !opportunity.need.trim() || !opportunity.nextAction.trim() || !opportunity.nextActionDate) {
      setError(t('Nome, esigenza e prossima azione con data sono obbligatori.', 'El nombre, la necesidad y la próxima acción con fecha son obligatorios.'));
      return;
    }
    if (opportunity.value && (!Number.isFinite(Number(opportunity.value)) || Number(opportunity.value) < 0)) {
      setError(t('Inserisci un valore stimato valido.', 'Introduce un valor estimado válido.')); return;
    }
    const probability = Number(opportunity.probability);
    if (!Number.isFinite(probability) || probability < 0 || probability > 100) {
      setError(t('La probabilità deve essere tra 0 e 100%.', 'La probabilidad debe estar entre 0 y 100%.')); return;
    }
    if (followLead) {
      const data: LeadInboxConversionInput = {
        companyName: opportunity.title.trim(),
        contactName: opportunity.contact.trim() || followLead.name,
        ...(opportunity.clientId ? { clientId: opportunity.clientId } : {}),
        owner: opportunity.owner.trim() || auth.user?.email || '',
        need: opportunity.need.trim(),
        ...(opportunity.service.trim() ? { interestedService: opportunity.service.trim() } : {}),
        ...(opportunity.value.trim() ? { estimatedValue: Number(opportunity.value) } : {}),
        probability,
        nextAction: opportunity.nextAction.trim(),
        nextActionDate: opportunity.nextActionDate,
        ...(opportunity.notes.trim() ? { notes: opportunity.notes.trim() } : {}),
      };
      convertLead.mutate({ leadId: followLead.id, data }, { onSuccess: (result) => {
        invalidateCrm();
        setFollowLead(null);
        setError('');
        setCreatedOpportunity(result.opportunity);
        setCreatedWasExisting(result.alreadyConverted);
      }, onError: () => setError(t('Non è stato possibile convertire il lead in opportunità.', 'No se pudo convertir el lead en oportunidad.')) });
      return;
    }
    const input: RecordInput = {
      kind: 'opportunity', title: opportunity.title.trim(), contact: opportunity.contact.trim(),
      status: 'new', source: opportunity.source.trim() || 'manual', owner: opportunity.owner.trim() || auth.user?.email || '',
      need: opportunity.need.trim(), interestedService: opportunity.service.trim(),
      probability, nextAction: opportunity.nextAction.trim(), nextActionDate: opportunity.nextActionDate,
      notes: opportunity.notes.trim(),
      ...(opportunity.clientId ? { clientId: opportunity.clientId } : {}),
      ...(opportunity.value.trim() ? { estimatedValue: Number(opportunity.value) } : {}),
    };
    createRecord.mutate({ data: input }, { onSuccess: (created) => {
      invalidateCrm(); setOpportunity(emptyOpportunity(auth.user?.email ?? '', t(...getStageGuidance('new').nextAction))); setFollowLead(null);
      setError(''); setCreatedOpportunity(created); setCreatedWasExisting(false);
    }, onError: () => setError(t('Non è stato possibile creare l’opportunità.', 'No se pudo crear la oportunidad.')) });
  };
  const [createdOpportunity, setCreatedOpportunity] = useState<WorkRecord | null>(null);
  const makeActivity = () => {
    setError('');
    if (!activity.opportunityId || !activity.title.trim() || !activity.dueDate) {
      setError(t('Scegli un’opportunità e inserisci titolo e data.', 'Elige una oportunidad e introduce título y fecha.')); return;
    }
    createActivity.mutate({ opportunityId: activity.opportunityId, data: {
      type: activity.type, title: activity.title.trim(), dueDate: activity.dueDate,
      description: activity.description.trim(), status: 'open', priority: 'normal',
    } }, { onSuccess: () => {
      invalidateCrm(); setSavedActivityOpportunityId(activity.opportunityId); setActivity(emptyActivity()); setError(''); setSavedActivity(true);
    }, onError: () => setError(t('Non è stato possibile creare l’attività.', 'No se pudo crear la actividad.')) });
  };
  const [savedActivity, setSavedActivity] = useState(false);
  const [savedActivityOpportunityId, setSavedActivityOpportunityId] = useState<string | null>(null);
  const availableAgents = (agents.data ?? []).filter((item) => item.kind === 'agent' && item.agentType !== 'tools');
  const chooseAgent = (agentId: string) => {
    setOpen(false);
    setLocation(`/agents/${encodeURIComponent(agentId)}/chat`);
  };
  const showLeadConversion = (item: LeadInboxItem) => {
    const guidance = getStageGuidance('qualified');
    setOpportunity({
      ...emptyOpportunity(auth.user?.email ?? '', t(...guidance.nextAction)),
      title: item.companyName || item.name,
      contact: item.name,
      need: item.originalMessage,
      source: item.source,
      probability: String(guidance.probability),
      nextActionDate: dateAfterLocalDays(guidance.daysUntil),
    });
    setFollowLead(item);
    setCreatedOpportunity(null);
    setCreatedWasExisting(false);
    setError('');
    setAction('opportunity');
  };
  const actions: { id: Action; title: string; hint: string; icon: typeof UserPlus }[] = [
    { id: 'lead', title: t('Crea lead', 'Crear lead'), hint: t('Acquisisci una richiesta reale', 'Registra una solicitud real'), icon: UserPlus },
    { id: 'opportunity', title: t('Crea opportunità', 'Crear oportunidad'), hint: t('Aggiungi al pipeline', 'Añadir al pipeline'), icon: BriefcaseBusiness },
    { id: 'activity', title: t('Crea attività', 'Crear actividad'), hint: t('Registra un prossimo passo', 'Registra un siguiente paso'), icon: Activity },
    { id: 'document', title: t('Carica documento', 'Subir documento'), hint: t('Archivia in modo privato', 'Archiva de forma privada'), icon: FileUp },
    { id: 'agent', title: t('Apri agente', 'Abrir agente'), hint: t('Vai ai tuoi strumenti AI', 'Abre tus herramientas de IA'), icon: Bot },
  ];

  return <>
    <Dialog open={open} onOpenChange={(value) => !value && reset()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl" data-testid="dialog-quick-action">
        <DialogHeader>
          <DialogTitle>{t('Centro azioni rapide', 'Centro de acciones rápidas')}</DialogTitle>
          <DialogDescription>{t('Una sola sequenza per le attività quotidiane. I dati restano nel workspace privato.', 'Un flujo único para las tareas diarias. Los datos permanecen en el espacio privado.')}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="tablist" aria-label={t('Azioni rapide', 'Acciones rápidas')}>
          {actions.map(({ id, title, icon: Icon }) => <button type="button" role="tab" aria-selected={action === id} key={id} onClick={() => openAction(id)}
            className={`flex min-h-16 flex-col items-start gap-1 rounded-md border px-3 py-2 text-left text-xs transition-colors ${action === id ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border bg-muted/20 text-muted-foreground hover:text-foreground'}`} data-testid={`quick-tab-${id}`}>
            <Icon className="h-4 w-4" />{title}
          </button>)}
        </div>
        {action === 'lead' && <section className="space-y-3" data-testid="quick-form-lead">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Nome contatto *', 'Nombre del contacto *')}><Input value={lead.name} onChange={(e) => setLead({ ...lead, name: e.target.value })} data-testid="quick-lead-name" /></Field>
            <Field label={t('Azienda', 'Empresa')}><Input value={lead.company} onChange={(e) => setLead({ ...lead, company: e.target.value })} data-testid="quick-lead-company" /></Field>
            <Field label="Email"><Input type="email" value={lead.email} onChange={(e) => setLead({ ...lead, email: e.target.value })} data-testid="quick-lead-email" /></Field>
            <Field label={t('Telefono', 'Teléfono')}><Input type="tel" value={lead.phone} onChange={(e) => setLead({ ...lead, phone: e.target.value })} data-testid="quick-lead-phone" /></Field>
            <div className="sm:col-span-2"><Field label={t('Richiesta originale *', 'Solicitud original *')}><Textarea rows={3} value={lead.message} onChange={(e) => setLead({ ...lead, message: e.target.value })} data-testid="quick-lead-message" /></Field></div>
          </div>
          <details className="text-xs text-muted-foreground"><summary className="cursor-pointer" data-testid="quick-lead-details-toggle">{t('Dettagli opzionali', 'Detalles opcionales')}</summary><p className="mt-2">{t('Fonte manuale · i contatti vengono deduplicati usando email o telefono.', 'Origen manual · los contactos se deduplican por email o teléfono.')}</p></details>
          {followLead ? <div className="rounded-md border border-primary/30 bg-primary/5 p-3" role="status"><p className="text-sm font-medium">{t('Lead salvato', 'Lead guardado')}: {followLead.name}</p><Button size="sm" className="mt-2" onClick={() => showLeadConversion(followLead)} data-testid="quick-next-lead-opportunity">{t('Crea opportunità', 'Crear oportunidad')}<ArrowRight className="ml-2 h-4 w-4" /></Button></div>
          : <Button onClick={makeLead} disabled={pending} data-testid="quick-save-lead">{pending ? t('Salvataggio…', 'Guardando…') : t('Salva lead', 'Guardar lead')}</Button>}
        </section>}
        {action === 'opportunity' && <section className="space-y-3" data-testid="quick-form-opportunity">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Nome opportunità *', 'Nombre de oportunidad *')}><Input value={opportunity.title} onChange={(e) => setOpportunity({ ...opportunity, title: e.target.value })} data-testid="quick-opportunity-title" /></Field>
            <Field label={t('Referente', 'Contacto')}><Input value={opportunity.contact} onChange={(e) => setOpportunity({ ...opportunity, contact: e.target.value })} data-testid="quick-opportunity-contact" /></Field>
            <Field label={t('Cliente collegato', 'Cliente vinculado')}><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={opportunity.clientId} onChange={(e) => setOpportunity({ ...opportunity, clientId: e.target.value })} data-testid="quick-opportunity-client"><option value="">{t('Nessun cliente', 'Sin cliente')}</option>{(clients.data ?? []).map((client) => <option value={client.id} key={client.id}>{client.title}</option>)}</select></Field>
            <Field label={t('Valore stimato (€)', 'Valor estimado (€)')}><Input type="number" min="0" value={opportunity.value} onChange={(e) => setOpportunity({ ...opportunity, value: e.target.value })} data-testid="quick-opportunity-value" /></Field>
            <div className="sm:col-span-2"><Field label={t('Esigenza *', 'Necesidad *')}><Textarea rows={3} value={opportunity.need} onChange={(e) => setOpportunity({ ...opportunity, need: e.target.value })} data-testid="quick-opportunity-need" /></Field></div>
          </div>
          <details className="text-xs text-muted-foreground"><summary className="cursor-pointer" data-testid="quick-opportunity-details-toggle">{t('Dettagli opzionali', 'Detalles opcionales')}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label={t('Servizio interessato', 'Servicio de interés')}><Input value={opportunity.service} onChange={(e) => setOpportunity({ ...opportunity, service: e.target.value })} data-testid="quick-opportunity-service" /></Field>
              {!followLead && <Field label={t('Fonte', 'Fuente')}><Input value={opportunity.source} onChange={(e) => setOpportunity({ ...opportunity, source: e.target.value })} data-testid="quick-opportunity-source" /></Field>}
              <Field label={t('Probabilità (%)', 'Probabilidad (%)')}><Input type="number" min="0" max="100" value={opportunity.probability} onChange={(e) => setOpportunity({ ...opportunity, probability: e.target.value })} data-testid="quick-opportunity-probability" /></Field>
              <Field label={t('Prossima azione *', 'Próxima acción *')}><Input value={opportunity.nextAction} onChange={(e) => setOpportunity({ ...opportunity, nextAction: e.target.value })} data-testid="quick-opportunity-next-action" /></Field>
              <Field label={t('Data prossima azione *', 'Fecha de próxima acción *')}><Input type="date" value={opportunity.nextActionDate} onChange={(e) => setOpportunity({ ...opportunity, nextActionDate: e.target.value })} data-testid="quick-opportunity-next-date" /></Field>
              {!followLead && <Field label={t('Responsabile', 'Responsable')}><Input value={opportunity.owner} onChange={(e) => setOpportunity({ ...opportunity, owner: e.target.value })} data-testid="quick-opportunity-owner" /></Field>}
              <Field label={t('Cliente collegato', 'Cliente vinculado')}><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={opportunity.clientId} onChange={(e) => setOpportunity({ ...opportunity, clientId: e.target.value })} data-testid="quick-opportunity-client"><option value="">{t('Nessun cliente', 'Sin cliente')}</option>{(clients.data ?? []).map((client) => <option value={client.id} key={client.id}>{client.title}</option>)}</select></Field>
              <div className="sm:col-span-2"><Field label={t('Note', 'Notas')}><Textarea rows={2} value={opportunity.notes} onChange={(e) => setOpportunity({ ...opportunity, notes: e.target.value })} data-testid="quick-opportunity-notes" /></Field></div>
              <p className="sm:col-span-2">{followLead
                ? t(`Fase qualificata · fonte originale: ${followLead.source} · responsabile account: ${auth.user?.email ?? '—'}`, `Fase cualificada · origen original: ${followLead.source} · cuenta responsable: ${auth.user?.email ?? '—'}`)
                : t('Fase nuova · probabilità, prossima azione e responsabile sono precompilati e modificabili.', 'Fase nueva · probabilidad, próxima acción y responsable están precompletados y se pueden editar.')}</p>
            </div>
          </details>
          {createdOpportunity ? <div className="rounded-md border border-primary/30 bg-primary/5 p-3" role="status"><p className="text-sm font-medium">{createdWasExisting ? t('Opportunità già collegata', 'Oportunidad ya vinculada') : t('Opportunità salvata', 'Oportunidad guardada')}: {createdOpportunity.title}</p><Button size="sm" className="mt-2" onClick={() => { setActivity({ ...emptyActivity(), opportunityId: createdOpportunity.id, title: createdOpportunity.nextAction || '' }); setAction('activity'); setCreatedOpportunity(null); setCreatedWasExisting(false); setSavedActivity(false); }} data-testid="quick-next-opportunity-activity">{t('Crea attività', 'Crear actividad')}<ArrowRight className="ml-2 h-4 w-4" /></Button></div>
          : <Button onClick={makeOpportunity} disabled={pending} data-testid="quick-save-opportunity">{pending ? t('Salvataggio…', 'Guardando…') : t('Salva opportunità', 'Guardar oportunidad')}</Button>}
        </section>}
        {action === 'activity' && <section className="space-y-3" data-testid="quick-form-activity">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Opportunità *', 'Oportunidad *')}><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={activity.opportunityId} onChange={(e) => setActivity({ ...activity, opportunityId: e.target.value })} data-testid="quick-activity-opportunity"><option value="">{t('Seleziona opportunità', 'Selecciona oportunidad')}</option>{(opportunities.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></Field>
            <Field label={t('Tipo', 'Tipo')}><select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={activity.type} onChange={(e) => setActivity({ ...activity, type: e.target.value as ActivityInput['type'] })} data-testid="quick-activity-type"><option value="follow_up">{t('Promemoria', 'Seguimiento')}</option><option value="call">{t('Chiamata', 'Llamada')}</option><option value="meeting">{t('Riunione', 'Reunión')}</option><option value="email">Email</option><option value="message">{t('Messaggio', 'Mensaje')}</option><option value="note">{t('Nota', 'Nota')}</option></select></Field>
            <Field label={t('Titolo *', 'Título *')}><Input value={activity.title} onChange={(e) => setActivity({ ...activity, title: e.target.value })} data-testid="quick-activity-title" /></Field>
            <Field label={t('Data di scadenza *', 'Fecha de vencimiento *')}><Input type="date" value={activity.dueDate} onChange={(e) => setActivity({ ...activity, dueDate: e.target.value })} data-testid="quick-activity-date" /></Field>
            <div className="sm:col-span-2"><details><summary className="cursor-pointer text-xs text-muted-foreground" data-testid="quick-activity-details-toggle">{t('Descrizione opzionale', 'Descripción opcional')}</summary><Textarea className="mt-2" rows={3} value={activity.description} onChange={(e) => setActivity({ ...activity, description: e.target.value })} data-testid="quick-activity-description" /></details></div>
          </div>
          {savedActivity ? <div className="rounded-md border border-primary/30 bg-primary/5 p-3" role="status"><p className="text-sm font-medium">{t('Attività salvata', 'Actividad guardada')}</p><Button size="sm" className="mt-2" onClick={() => { setOpen(false); if (savedActivityOpportunityId) setLocation(`/opportunities?open=${encodeURIComponent(savedActivityOpportunityId)}`); }} data-testid="quick-next-activity">{t('Apri opportunità', 'Abrir oportunidad')}<ArrowRight className="ml-2 h-4 w-4" /></Button></div>
          : <Button onClick={makeActivity} disabled={pending || !opportunities.data?.length} data-testid="quick-save-activity">{pending ? t('Salvataggio…', 'Guardando…') : t('Salva attività', 'Guardar actividad')}</Button>}
          {!opportunities.data?.length && <p className="text-xs text-muted-foreground">{t('Crea prima un’opportunità per collegare un’attività.', 'Crea primero una oportunidad para vincular una actividad.')}</p>}
        </section>}
        {action === 'document' && <div className="rounded-md border border-border bg-muted/20 p-4"><p className="mb-3 text-sm text-muted-foreground">{t('I documenti vengono collegati a un cliente, opportunità o progetto e conservati in forma privata.', 'Los documentos se vinculan a un cliente, oportunidad o proyecto y se guardan de forma privada.')}</p><DocumentAttachments mode="global" initialEntityKind={documentContext?.kind} initialEntityId={documentContext?.id} records={{ client: (clients.data ?? []).map(({ id, title }) => ({ id, title })), opportunity: (opportunities.data ?? []).map(({ id, title }) => ({ id, title })), project: (allRecords.filter((r) => r.kind === 'project')).map(({ id, title }) => ({ id, title })) }} /></div>}
        {action === 'agent' && <div className="space-y-3 rounded-md border border-border bg-muted/20 p-4">
          <p className="text-sm text-muted-foreground">{t('Scegli un agente conversazionale. La chat usa la configurazione già esistente.', 'Elige un agente conversacional. El chat usa la configuración existente.')}</p>
          {availableAgents.length ? <div className="grid gap-2 sm:grid-cols-2">{availableAgents.map((agent) => <Button key={agent.id} type="button" variant="outline" className="justify-start" onClick={() => chooseAgent(agent.id)} data-testid={`quick-open-agent-${agent.id}`}><Bot className="mr-2 h-4 w-4" />{agent.title}</Button>)}</div>
            : <div><p className="mb-3 text-xs text-muted-foreground">{t('Non ci sono ancora agenti conversazionali.', 'Todavía no hay agentes conversacionales.')}</p><Button onClick={() => { setOpen(false); setLocation('/agents'); }} data-testid="quick-open-agents-page">{t('Vai agli agenti', 'Ver agentes')}<ArrowRight className="ml-2 h-4 w-4" /></Button></div>}
        </div>}
        {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive" data-testid="quick-action-error">{error}</p>}
      </DialogContent>
    </Dialog>
    <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl" data-testid="dialog-global-search">
        <DialogHeader><DialogTitle>{t('Cerca nel workspace', 'Buscar en el espacio')}</DialogTitle><DialogDescription>{t('Record privati e lead acquisiti. Usa Ctrl/⌘ K per aprire.', 'Registros privados y leads recibidos. Usa Ctrl/⌘ K para abrir.')}</DialogDescription></DialogHeader>
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input autoFocus className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Nome, contatto, esigenza…', 'Nombre, contacto, necesidad…')} data-testid="input-global-search" /></div>
        {term ? <div className="space-y-1">
          {matches.map((item) => <button key={item.id} onClick={() => { setSearchOpen(false); setLocation(item.kind === 'opportunity' ? `/opportunities?open=${encodeURIComponent(item.id)}` : item.kind === 'client' ? '/clients' : item.kind === 'agent' ? `/agents/${encodeURIComponent(item.id)}/chat` : `/${item.kind === 'project' ? 'projects' : item.kind === 'draft' ? 'drafts' : 'prompts'}`); }} className="flex w-full items-center justify-between rounded-md border border-border px-3 py-2 text-left hover:bg-accent/40" data-testid={`search-record-${item.id}`}><span className="truncate text-sm">{item.title}</span><span className="ml-3 text-xs text-muted-foreground">{item.kind}</span></button>)}
          {leadMatches.map((item) => <button key={item.id} onClick={() => { setSearchOpen(false); setLocation('/lead-inbox'); }} className="flex w-full items-center justify-between rounded-md border border-border px-3 py-2 text-left hover:bg-accent/40" data-testid={`search-lead-${item.id}`}><span className="truncate text-sm">{item.name} · {item.companyName || item.email}</span><span className="ml-3 text-xs text-primary">{t('Lead', 'Lead')}</span></button>)}
          {!matches.length && !leadMatches.length && <p className="p-4 text-center text-sm text-muted-foreground">{t('Nessun risultato', 'Sin resultados')}</p>}
        </div> : <div className="flex items-center gap-2 text-xs text-muted-foreground"><Command className="h-3.5 w-3.5" />{t('Cerca tra clienti, opportunità, agenti e lead.', 'Busca entre clientes, oportunidades, agentes y leads.')}</div>}
      </DialogContent>
    </Dialog>
  </>;
}

export function openQuickAction(action: Action = 'lead', context?: Omit<QuickContext, 'action'>) {
  window.dispatchEvent(new CustomEvent('nextform:quick-action', { detail: context ? { action, ...context } : action }));
}
