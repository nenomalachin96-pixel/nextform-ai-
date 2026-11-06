import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, UserRoundPlus } from 'lucide-react';
import {
  getListLeadInboxQueryKey,
  getListRecordsQueryKey,
  useListLeadInbox,
  useReceiveLeadInbox,
  useUpdateLeadInbox,
  useListRecords,
  type LeadInboxItem,
  type LeadInboxStatus,
  type LeadInboxReceive,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import { buildAgentLeadUpdatePayload, missingAgentLeadFields } from '@/lib/agent-crm-drafts';
import type { AgentLeadDraft } from '@/lib/agent-crm-drafts';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';

export function AgentLeadProposal({ draft }: { draft: AgentLeadDraft }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const receiveLead = useReceiveLeadInbox();
  const updateLead = useUpdateLeadInbox();
  const updating = draft.mode === 'update';
  const inbox = useListLeadInbox({ limit: 100 }, {
    query: { enabled: updating, queryKey: getListLeadInboxQueryKey({ limit: 100 }) },
  });
  const clientParams = { kind: 'client' as const };
  const opportunityParams = { kind: 'opportunity' as const };
  const clients = useListRecords(clientParams, {
    query: { enabled: true, queryKey: getListRecordsQueryKey(clientParams) },
  });
  const opportunities = useListRecords(opportunityParams, {
    query: { enabled: true, queryKey: getListRecordsQueryKey(opportunityParams) },
  });
  const submitting = useRef(false);
  const [values, setValues] = useState<AgentLeadDraft>(() => ({ ...draft }));
  const [selectedLeadId, setSelectedLeadId] = useState(draft.leadId ?? '');
  const [error, setError] = useState('');
  const [savedLead, setSavedLead] = useState<{ id: string; name: string; duplicate: boolean } | null>(null);
  const [identityConflict, setIdentityConflict] = useState(false);
  const [duplicateLeadId, setDuplicateLeadId] = useState('');
  const selectedLead = inbox.data?.find((lead) => lead.id === selectedLeadId);
  const complete = updating
    ? !!selectedLead && Object.keys(buildAgentLeadUpdatePayload(values, selectedLead)).length > 0
    : missingAgentLeadFields(values).length === 0;

  useEffect(() => {
    if (!selectedLead) return;
    setValues((current) => ({
      ...current,
      name: current.name || selectedLead.name,
      companyName: current.companyName ?? selectedLead.companyName ?? undefined,
      email: current.email ?? selectedLead.email ?? undefined,
      phone: current.phone ?? selectedLead.phone ?? undefined,
      username: current.username ?? selectedLead.username ?? undefined,
      status: current.status ?? selectedLead.status,
      assignedTo: current.assignedTo ?? selectedLead.assignedTo ?? undefined,
      clientId: current.clientId ?? selectedLead.clientId ?? undefined,
      opportunityId: current.opportunityId ?? selectedLead.opportunityId ?? undefined,
    }));
  }, [selectedLead?.id]);

  const updateableKeys: NonNullable<AgentLeadDraft['changedFields']> = [
    'name', 'companyName', 'email', 'phone', 'username', 'status', 'assignedTo', 'clientId', 'opportunityId',
  ];
  const set = <K extends keyof AgentLeadDraft>(key: K, value: AgentLeadDraft[K]) =>
    setValues((current) => ({
      ...current,
      [key]: value,
      ...(updating && updateableKeys.includes(key as NonNullable<AgentLeadDraft['changedFields']>[number])
        ? { changedFields: [...new Set([...(current.changedFields ?? []), key as NonNullable<AgentLeadDraft['changedFields']>[number]])] }
        : {}),
    }));

  const save = () => {
    if (submitting.current || receiveLead.isPending || updateLead.isPending || savedLead) return;
    setError('');
    setIdentityConflict(false);
    setDuplicateLeadId('');
    if (updating) {
      if (!selectedLead) {
        setError(t('Seleziona il lead da aggiornare.', 'Selecciona el lead que quieres actualizar.'));
        return;
      }
      const changes = buildAgentLeadUpdatePayload(values, selectedLead);
      if (changes.name !== undefined && !changes.name.trim()) {
        setError(t('Il nome del lead non può essere vuoto.', 'El nombre del lead no puede estar vacío.'));
        return;
      }
      if (typeof changes.email === 'string' && changes.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changes.email)) {
        setError(t('Inserisci un indirizzo email valido.', 'Introduce un correo electrónico válido.'));
        return;
      }
      if (!Object.keys(changes).length) {
        setError(t('Non ci sono modifiche da salvare.', 'No hay cambios para guardar.'));
        return;
      }
      submitting.current = true;
      updateLead.mutate({ leadId: selectedLead.id, data: changes }, {
        onSuccess: (lead) => {
          void queryClient.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
          setSavedLead({ id: lead.id, name: lead.companyName || lead.name, duplicate: false });
          toast({ title: t('Lead aggiornato', 'Lead actualizado') });
        },
        onError: (cause) => {
          submitting.current = false;
          const existingId = duplicateRecordIdFromError(cause);
          if (existingId) {
            setDuplicateLeadId(existingId);
            setError(t('Un altro lead usa già questi dati di contatto.', 'Otro lead ya utiliza estos datos de contacto.'));
          } else {
            setError(t('Aggiornamento non riuscito. I dati sono conservati; puoi riprovare.', 'No se pudo actualizar. Los datos se conservaron; puedes volver a intentarlo.'));
          }
        },
      });
      return;
    }

    const missing = missingAgentLeadFields(values);
    if (missing.includes('name') || missing.includes('message')) {
      setError(t('Servono nome e messaggio originale.', 'Se necesitan el nombre y el mensaje original.'));
      return;
    }
    if (missing.includes('identity')) {
      setError(t('Aggiungi almeno email, telefono o username.', 'Añade al menos un correo, teléfono o nombre de usuario.'));
      return;
    }
    if (values.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) {
      setError(t('Inserisci un indirizzo email valido.', 'Introduce un correo electrónico válido.'));
      return;
    }

    submitting.current = true;
    const data: LeadInboxReceive = {
      source: values.source ?? 'manual',
      name: values.name.trim(),
      originalMessage: values.originalMessage?.trim() ?? '',
      ...(values.companyName?.trim() ? { companyName: values.companyName.trim() } : {}),
      ...(values.email?.trim() ? { email: values.email.trim() } : {}),
      ...(values.phone?.trim() ? { phone: values.phone.trim() } : {}),
      ...(values.username?.trim() ? { username: values.username.trim() } : {}),
      ...(values.clientId ? { clientId: values.clientId } : {}),
      ...(values.opportunityId ? { opportunityId: values.opportunityId } : {}),
    };
    receiveLead.mutate({ data }, {
      onSuccess: (result) => {
        void queryClient.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
        setSavedLead({
          id: result.lead.id,
          name: result.lead.companyName || result.lead.name,
          duplicate: result.duplicate,
        });
        toast({
          title: result.duplicate
            ? t('Lead esistente aggiornato', 'Lead existente actualizado')
            : t('Lead creato', 'Lead creado'),
        });
      },
      onError: (cause) => {
        submitting.current = false;
        const status = cause && typeof cause === 'object' && 'status' in cause
          ? Number((cause as { status?: unknown }).status)
          : 0;
        const code = cause && typeof cause === 'object' && 'data' in cause
          ? (cause as { data?: { error?: unknown } }).data?.error
          : undefined;
        const existingId = duplicateRecordIdFromError(cause);
        if (status === 409 && code === 'DUPLICATE' && existingId) {
          setDuplicateLeadId(existingId);
          setError(t('Lead già presente nel CRM.', 'El lead ya existe en el CRM.'));
          return;
        }
        setIdentityConflict(status === 409 && code === 'LEAD_IDENTITY_CONFLICT');
        setError(status === 409 && code === 'LEAD_IDENTITY_CONFLICT'
          ? t('I contatti corrispondono a più lead. Controlla l’Inbox prima di riprovare.', 'Los datos coinciden con varios leads. Revisa la bandeja antes de volver a intentarlo.')
          : t('Salvataggio non riuscito. I dati sono conservati; puoi riprovare.', 'No se pudo guardar. Los datos se conservaron; puedes volver a intentarlo.'));
      },
    });
  };

  return (
    <section className="mt-3 rounded-md border border-primary/30 bg-primary/[.04] p-3" data-testid="card-agent-lead-preview">
      <div className="mb-3 flex items-center gap-2">
        <UserRoundPlus className="h-4 w-4 shrink-0 text-primary" />
        <h3 className="text-xs font-semibold uppercase tracking-wider">{updating ? t('Anteprima aggiornamento lead', 'Vista previa de actualización del lead') : t('Anteprima lead', 'Vista previa del lead')}</h3>
        <span className="ml-auto rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground">{t('Da confermare', 'Pendiente de confirmar')}</span>
      </div>
      {!savedLead ? <>
        {updating && <div className="mb-3">
          <Field label={t('Lead da aggiornare', 'Lead que se actualizará')}>
            <select value={selectedLeadId} onChange={(event) => setSelectedLeadId(event.target.value)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
              disabled={inbox.isLoading || inbox.isError} data-testid="select-agent-lead-target">
              <option value="">{t('Seleziona lead', 'Selecciona un lead')}</option>
              {(inbox.data ?? []).map((lead) => <option key={lead.id} value={lead.id}>{lead.companyName || lead.name} · {lead.email || lead.phone || lead.username || lead.id}</option>)}
            </select>
          </Field>
          {inbox.isError && <p className="mt-1 text-xs text-destructive" role="alert">{t('Impossibile caricare i lead. Riprova.', 'No se pudieron cargar los leads. Inténtalo de nuevo.')}</p>}
          {!inbox.isLoading && !inbox.isError && inbox.data?.length === 0 && <p className="mt-1 text-xs text-muted-foreground">{t('Non ci sono lead da aggiornare.', 'No hay leads para actualizar.')}</p>}
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Nome', 'Nombre')}><Input maxLength={200} value={values.name} onChange={(event) => set('name', event.target.value)} data-testid="input-agent-lead-name" /></Field>
        <Field label={t('Azienda', 'Empresa')}><Input maxLength={200} value={values.companyName ?? ''} onChange={(event) => set('companyName', event.target.value)} data-testid="input-agent-lead-company" /></Field>
        <Field label={t('Email', 'Correo')}><Input type="email" maxLength={254} value={values.email ?? ''} onChange={(event) => set('email', event.target.value)} data-testid="input-agent-lead-email" /></Field>
        <Field label={t('Telefono', 'Teléfono')}><Input maxLength={80} value={values.phone ?? ''} onChange={(event) => set('phone', event.target.value)} data-testid="input-agent-lead-phone" /></Field>
        <Field label={t('Username', 'Nombre de usuario')}><Input maxLength={200} value={values.username ?? ''} onChange={(event) => set('username', event.target.value)} data-testid="input-agent-lead-username" /></Field>
        {!updating && <Field label={t('Fonte', 'Origen')}>
          <select value={values.source ?? 'manual'} onChange={(event) => setValues((current) => ({ ...current, source: event.target.value as LeadInboxReceive['source'] }))}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-lead-source">
            <option value="manual">{t('Manuale', 'Manual')}</option>
            <option value="email">Email</option>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
          </select>
        </Field>}
        {updating && <>
          <Field label={t('Stato', 'Estado')}>
            <select value={values.status ?? selectedLead?.status ?? 'new'} onChange={(event) => set('status', event.target.value as LeadInboxStatus)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-lead-status">
              <option value="new">{t('Nuovo', 'Nuevo')}</option><option value="in_review">{t('In revisione', 'En revisión')}</option>
              <option value="to_verify">{t('Da verificare', 'Por verificar')}</option><option value="qualified">{t('Qualificato', 'Cualificado')}</option>
              <option value="discarded">{t('Scartato', 'Descartado')}</option>
            </select>
          </Field>
          <Field label={t('Assegnatario', 'Responsable')}><Input maxLength={200} value={values.assignedTo ?? ''} onChange={(event) => set('assignedTo', event.target.value)} data-testid="input-agent-lead-assignee" /></Field>
        </>}
        <Field label={t('Cliente collegato', 'Cliente vinculado')}>
          <select value={values.clientId ?? ''} onChange={(event) => set('clientId', event.target.value || undefined)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-lead-client">
            <option value="">{t('Nessuno', 'Ninguno')}</option>
            {(clients.data ?? []).filter((record) => record.kind === 'client').map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
          </select>
        </Field>
        <Field label={t('Opportunità collegata', 'Oportunidad vinculada')}>
          <select value={values.opportunityId ?? ''} onChange={(event) => set('opportunityId', event.target.value || undefined)}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-lead-opportunity">
            <option value="">{t('Nessuna', 'Ninguna')}</option>
            {(opportunities.data ?? []).filter((record) => record.kind === 'opportunity').map((record) => <option key={record.id} value={record.id}>{record.title}</option>)}
          </select>
        </Field>
        {!updating && <div className="sm:col-span-2"><Field label={t('Messaggio originale / esigenza', 'Mensaje original / necesidad')}>
          <Textarea rows={3} maxLength={12000} value={values.originalMessage ?? ''} onChange={(event) => set('originalMessage', event.target.value)} data-testid="input-agent-lead-message" />
        </Field></div>}
        </div>
      </> : (
        <div className="flex flex-wrap items-center gap-2" role="status">
          <span className="text-xs text-primary">{savedLead.duplicate ? t('Lead già presente; messaggio aggiunto', 'El lead ya existía; mensaje añadido') : t('Lead salvato', 'Lead guardado')}: {savedLead.name}</span>
          <Button size="sm" variant="outline" onClick={() => setLocation(`/lead-inbox?open=${encodeURIComponent(savedLead.id)}`)} data-testid="button-open-agent-lead">
            {t('Apri lead', 'Abrir lead')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-agent-lead-error">{error}</p>}
      {identityConflict && <Button size="sm" variant="outline" className="mt-2" onClick={() => setLocation('/lead-inbox')} data-testid="button-open-agent-lead-inbox">
        {t('Apri Inbox lead', 'Abrir bandeja de leads')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
      </Button>}
      {duplicateLeadId && <Button size="sm" variant="outline" className="mt-2" onClick={() => setLocation(`/lead-inbox?open=${encodeURIComponent(duplicateLeadId)}`)} data-testid="button-open-agent-lead-duplicate">
        {t('Apri lead esistente', 'Abrir lead existente')}<ArrowUpRight className="ml-1.5 h-3.5 w-3.5" />
      </Button>}
      {!savedLead && !duplicateLeadId && <Button size="sm" className="mt-3" onClick={save}
        disabled={!complete || receiveLead.isPending || updateLead.isPending || inbox.isLoading || identityConflict} data-testid="button-save-agent-lead">
        {receiveLead.isPending || updateLead.isPending ? t('Salvataggio…', 'Guardando…') : error && !identityConflict ? t('Riprova', 'Reintentar') : updating ? t('Conferma aggiornamento', 'Confirmar actualización') : t('Salva lead', 'Guardar lead')}
      </Button>}
    </section>
  );
}
