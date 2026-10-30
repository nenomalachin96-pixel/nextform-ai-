import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, UserRoundPlus } from 'lucide-react';
import {
  getListLeadInboxQueryKey,
  useReceiveLeadInbox,
  type LeadInboxReceive,
} from '@workspace/api-client-react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import { missingAgentLeadFields } from '@/lib/agent-crm-drafts';
import type { AgentLeadDraft } from '@/lib/agent-crm-drafts';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';

export function AgentLeadProposal({ draft }: { draft: AgentLeadDraft }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const receiveLead = useReceiveLeadInbox();
  const submitting = useRef(false);
  const [values, setValues] = useState<AgentLeadDraft>(() => ({ ...draft }));
  const [error, setError] = useState('');
  const [savedLead, setSavedLead] = useState<{ id: string; name: string; duplicate: boolean } | null>(null);
  const [identityConflict, setIdentityConflict] = useState(false);
  const [duplicateLeadId, setDuplicateLeadId] = useState('');
  const complete = missingAgentLeadFields(values).length === 0;

  const set = <K extends Exclude<keyof AgentLeadDraft, 'source'>>(key: K, value: string) =>
    setValues((current) => ({ ...current, [key]: value }));

  const save = () => {
    if (submitting.current || receiveLead.isPending || savedLead) return;
    setError('');
    setIdentityConflict(false);
    setDuplicateLeadId('');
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
        <h3 className="text-xs font-semibold uppercase tracking-wider">{t('Anteprima lead', 'Vista previa del lead')}</h3>
        <span className="ml-auto rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground">{t('Da confermare', 'Pendiente de confirmar')}</span>
      </div>
      {!savedLead ? <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Nome', 'Nombre')}><Input maxLength={200} value={values.name} onChange={(event) => set('name', event.target.value)} data-testid="input-agent-lead-name" /></Field>
        <Field label={t('Azienda', 'Empresa')}><Input maxLength={200} value={values.companyName ?? ''} onChange={(event) => set('companyName', event.target.value)} data-testid="input-agent-lead-company" /></Field>
        <Field label={t('Email', 'Correo')}><Input type="email" maxLength={254} value={values.email ?? ''} onChange={(event) => set('email', event.target.value)} data-testid="input-agent-lead-email" /></Field>
        <Field label={t('Telefono', 'Teléfono')}><Input maxLength={80} value={values.phone ?? ''} onChange={(event) => set('phone', event.target.value)} data-testid="input-agent-lead-phone" /></Field>
        <Field label={t('Username', 'Nombre de usuario')}><Input maxLength={200} value={values.username ?? ''} onChange={(event) => set('username', event.target.value)} data-testid="input-agent-lead-username" /></Field>
        <Field label={t('Fonte', 'Origen')}>
          <select value={values.source ?? 'manual'} onChange={(event) => setValues((current) => ({ ...current, source: event.target.value as LeadInboxReceive['source'] }))}
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-agent-lead-source">
            <option value="manual">{t('Manuale', 'Manual')}</option>
            <option value="email">Email</option>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
          </select>
        </Field>
        <div className="sm:col-span-2"><Field label={t('Messaggio originale / esigenza', 'Mensaje original / necesidad')}>
          <Textarea rows={3} maxLength={12000} value={values.originalMessage ?? ''} onChange={(event) => set('originalMessage', event.target.value)} data-testid="input-agent-lead-message" />
        </Field></div>
      </div> : (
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
      {!savedLead && !duplicateLeadId && <Button size="sm" className="mt-3" onClick={save} disabled={!complete || receiveLead.isPending || identityConflict} data-testid="button-save-agent-lead">
        {receiveLead.isPending ? t('Salvataggio…', 'Guardando…') : error && !identityConflict ? t('Riprova', 'Reintentar') : t('Salva lead', 'Guardar lead')}
      </Button>}
    </section>
  );
}
