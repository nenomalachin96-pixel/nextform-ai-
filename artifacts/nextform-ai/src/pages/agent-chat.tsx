import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, BriefcaseBusiness, CircleAlert, LoaderCircle, Send, UserRound } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAgentChatQueryKey, getGetSettingsQueryKey, getListRecordsQueryKey,
  getGetLeadInboxItemQueryKey, getGetIntegrationHubQueryKey,
  useGetAgentChat, useGetLeadInboxItem, useGetIntegrationHub, useGetOpenClawHealth, useGetSettings, useListRecords, useOpenAgentChat,
  useSendAgentChatMessage, useSetAgentChatProvider,
  type LeadInboxItem, type LeadInboxOpportunityInput,
} from '@workspace/api-client-react';
import { useParams, useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { AgentOpportunityDialog } from '@/components/agent-opportunity-dialog';
import { parseAgentOpportunityDraft, visibleAgentMessage, type AgentOpportunityDraft } from '@/lib/agent-opportunity';
import { AgentOpportunityProposal } from '@/components/agent-opportunity-proposal';
import { parseAgentActivityDraft, parseAgentLeadDraft } from '@/lib/agent-crm-drafts';
import { AgentLeadProposal } from '@/components/agent-lead-proposal';
import { AgentActivityProposal } from '@/components/agent-activity-proposal';
import { LeadApprovedNextSteps, type ActivityDraft } from '@/components/lead-approved-next-steps';
import type { WorkRecord } from '@workspace/api-client-react';

function chatError(error: unknown, t: (it: string, es: string) => string) {
  const code = error && typeof error === 'object'
    ? (error as { data?: { error?: string }; error?: string }).data?.error ?? (error as { error?: string }).error
    : undefined;
  if (code === 'OPENAI_NOT_CONFIGURED') {
    return t('OpenAI non è configurato. Apri Connessioni per verificare la configurazione.', 'OpenAI no está configurado. Abre Conexiones para revisar la configuración.');
  }
  if (code === 'OPENCLAW_NOT_CONFIGURED' || code === 'OPENCLAW_URL_INVALID') {
    return t('OpenClaw non è configurato. Verifica i Secrets in Connessioni.', 'OpenClaw no está configurado. Revisa los Secrets en Conexiones.');
  }
  if (typeof code === 'string' && code.startsWith('OPENCLAW_')) {
    if (code === 'OPENCLAW_OUTPUT_LIMIT') {
      return t('OpenClaw ha esaurito il limite di output prima di rispondere. Riprova con una richiesta più breve.', 'OpenClaw alcanzó el límite de salida antes de responder. Inténtalo con una solicitud más breve.');
    }
    return t('Gateway OpenClaw non raggiungibile o richiesta rifiutata. Verifica Connessioni; OpenAI resta selezionabile manualmente.', 'Gateway OpenClaw no accesible o solicitud rechazada. Revisa Conexiones; OpenAI se puede seleccionar manualmente.');
  }
  if (code === 'CHAT_BUSY') {
    return t('La chat è già in elaborazione. Attendi il completamento prima di inviare un altro messaggio.', 'El chat ya está procesando. Espera a que termine antes de enviar otro mensaje.');
  }
  if (code === 'OPENAI_CREDENTIALS') {
    return t('La credenziale OpenAI non è valida. Verifica la configurazione in Connessioni.', 'La credencial de OpenAI no es válida. Revisa la configuración en Conexiones.');
  }
  if (code === 'OPENAI_RATE_LIMIT' || code === 'OPENAI_QUOTA_INSUFFICIENT' || code === 'OPENAI_QUOTA_OR_RATE' || code === 'LOCAL_RATE_LIMIT') {
    return t('Limite o quota AI raggiunti. Attendi e riprova.', 'Se alcanzó el límite o la cuota de IA. Espera e inténtalo de nuevo.');
  }
  if (code === 'OPENAI_MODEL_OR_REQUEST' || code === 'OPENAI_MODEL_UNAVAILABLE' || code === 'OPENAI_REQUEST_REJECTED') {
    return t('Il modello o la richiesta non sono validi. Verifica il modello in Connessioni.', 'El modelo o la solicitud no son válidos. Revisa el modelo en Conexiones.');
  }
  if (code === 'OPENAI_TRUNCATED' || code === 'OPENAI_OUTPUT_TRUNCATED') {
    return t('OpenAI non ha restituito testo utilizzabile nemmeno dopo un tentativo breve. Riduci il contesto dell’agente o invia una richiesta più breve.', 'OpenAI no devolvió texto utilizable ni siquiera tras un intento breve. Reduce el contexto del agente o envía una solicitud más corta.');
  }
  if (code === 'OPENAI_REFUSAL' || code === 'OPENAI_OUTPUT_REFUSED') {
    return t('OpenAI ha rifiutato questa richiesta.', 'OpenAI rechazó esta solicitud.');
  }
  if (code === 'OPENAI_EMPTY_RESPONSE') {
    return t('OpenAI non ha restituito testo utilizzabile nemmeno dopo un tentativo breve. Riduci il contesto dell’agente o invia una richiesta più breve.', 'OpenAI no devolvió texto utilizable ni siquiera tras un intento breve. Reduce el contexto del agente o envía una solicitud más corta.');
  }
  if (code === 'OPENAI_RESPONSE_FORMAT' || code === 'OPENAI_INVALID_RESPONSE') {
    return t('OpenAI ha restituito un formato di risposta non riconosciuto.', 'OpenAI devolvió un formato de respuesta no reconocido.');
  }
  if (code === 'OPENAI_PROVIDER_ERROR' || code === 'OPENAI_UNAVAILABLE' || code === 'OPENAI_ACCESS_DENIED') {
    return t('Errore del provider OpenAI. Riprova tra poco o verifica Connessioni.', 'Error del proveedor OpenAI. Inténtalo de nuevo más tarde o revisa Conexiones.');
  }
  if (code === 'OPENAI_USAGE_MISSING') {
    return t('OpenAI non ha restituito i dati di utilizzo necessari.', 'OpenAI no devolvió los datos de uso necesarios.');
  }
  if (code === 'AI_TIMEOUT') {
    return t('Il servizio AI non ha risposto. Riprova tra poco.', 'El servicio de IA no respondió. Inténtalo de nuevo más tarde.');
  }
  if (code === 'AI_INPUT_LIMIT') {
    return t('La conversazione supera il limite di contesto. Avvia una nuova conversazione o riduci il contesto dell’agente.', 'La conversación supera el límite de contexto. Inicia una nueva conversación o reduce el contexto del agente.');
  }
  return t('Non è stato possibile completare l’operazione. Riprova.', 'No se pudo completar la operación. Inténtalo de nuevo.');
}

export default function AgentChat() {
  const { agentId: rawAgentId } = useParams<{ agentId: string }>();
  const agentId = rawAgentId ? decodeURIComponent(rawAgentId) : '';
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const agentParams = { kind: 'agent' as const };
  const opportunityParams = { kind: 'opportunity' as const };
  const clientParams = { kind: 'client' as const };
  const leadIdForQualifier = new URLSearchParams(window.location.search).get('leadId')?.trim() ?? '';
  const queryOpportunityId = new URLSearchParams(window.location.search).get('opportunityId') ?? '';
  const queryClientId = new URLSearchParams(window.location.search).get('clientId') ?? '';
  const agents = useListRecords(agentParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(agentParams) },
  });
  const [chatReady, setChatReady] = useState(false);
  const leadQuery = useGetLeadInboxItem(leadIdForQualifier, {
    query: {
      enabled: signedIn && !!leadIdForQualifier,
      queryKey: getGetLeadInboxItemQueryKey(leadIdForQualifier),
    },
  });
  const integrationHub = useGetIntegrationHub({
    query: { enabled: signedIn && !!leadIdForQualifier, queryKey: getGetIntegrationHubQueryKey() },
  });
  const leadForQualifier = leadQuery.data;
  const calendarProvider = integrationHub.data?.providers.find((provider) => provider.id === 'outlook_calendar');
  const chat = useGetAgentChat(agentId, {
    query: {
      enabled: signedIn && chatReady,
      queryKey: getGetAgentChatQueryKey(agentId),
    },
  });
  const linkedOpportunityId = leadIdForQualifier
    ? leadForQualifier?.opportunityId ?? ''
    : queryOpportunityId || chat.data?.opportunityId || '';
  const opportunities = useListRecords(opportunityParams, {
    query: { enabled: signedIn && !!linkedOpportunityId, queryKey: getListRecordsQueryKey(opportunityParams) },
  });
  const linkedOpportunity = opportunities.data?.find((record) => record.id === linkedOpportunityId && record.kind === 'opportunity');
  const linkedClientId = leadIdForQualifier
    ? ''
    : queryClientId || (linkedOpportunity?.kind === 'opportunity' ? linkedOpportunity.clientId ?? '' : '');
  const clients = useListRecords(clientParams, {
    query: { enabled: signedIn && !!linkedClientId, queryKey: getListRecordsQueryKey(clientParams) },
  });
  const settings = useGetSettings({
    query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() },
  });
  const agent = agents.data?.find((record) => record.id === agentId);
  const linkedClient = clients.data?.find((record) => record.id === linkedClientId && record.kind === 'client');
  const configuredAgentActions = agent?.kind === 'agent' && agent.allowedActions != null
    ? agent.allowedActions
    : ['crm.opportunity.create', 'crm.opportunity.update'];
  // crm.activity.create is the server-enforced baseline CRM capability for
  // conversational agents; all other capabilities remain agent-configurable.
  const allowedAgentActions = [...new Set([...configuredAgentActions, 'crm.activity.create'])];
  const canCreateOpportunity = allowedAgentActions.includes('crm.opportunity.create');
  const canUpdateOpportunity = allowedAgentActions.includes('crm.opportunity.update');
  const canCreateLead = allowedAgentActions.includes('crm.lead.create');
  const canUpdateLead = allowedAgentActions.includes('crm.lead.update');
  const canCreateActivity = allowedAgentActions.includes('crm.activity.create');
  const canUpdateActivity = allowedAgentActions.includes('crm.activity.update');
  const visibleMessages = (chat.data?.messages ?? []).filter((message) =>
    leadIdForQualifier
      ? message.leadId === leadIdForQualifier
      : linkedClientId
        ? message.clientId === linkedClientId && !message.leadId
        : !message.clientId && !message.leadId,
  );
  const eligible = !!agent && agent.kind === 'agent' && agent.agentType !== 'tools';
  const [openError, setOpenError] = useState('');
  const [content, setContent] = useState('');
  const [opportunityEditor, setOpportunityEditor] = useState<{
    mode: 'create' | 'update';
    opportunity?: WorkRecord;
    draft?: AgentOpportunityDraft;
  } | null>(null);
  const [qualifierProposal, setQualifierProposal] = useState<{
    messageId: string;
    content: string;
    opportunity?: LeadInboxOpportunityInput;
    activity?: ActivityDraft;
  } | null>(null);
  const [qualifierProposalOpen, setQualifierProposalOpen] = useState(false);
  const [providerChoice, setProviderChoice] = useState<'openai' | 'openclaw'>('openai');
  const requestedId = useRef<string | null>(null);
  const openChat = useOpenAgentChat();
  const sendMessage = useSendAgentChatMessage();
  const setProvider = useSetAgentChatProvider();
  const gatewayHealth = useGetOpenClawHealth({
    query: {
      enabled: signedIn && providerChoice === 'openclaw',
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  });
  useEffect(() => {
    if (chat.data?.provider === 'openai' || chat.data?.provider === 'openclaw') {
      setProviderChoice(chat.data.provider);
    }
  }, [chat.data?.provider]);

  const openThread = () => {
    if (!agentId || !eligible || openChat.isPending) return;
    requestedId.current = agentId;
    setOpenError('');
    openChat.mutate({ agentId, data: queryOpportunityId ? { opportunityId: queryOpportunityId } : {} }, {
      onSuccess: (thread) => {
        setChatReady(true);
        queryClient.setQueryData(getGetAgentChatQueryKey(agentId), thread);
        queryClient.invalidateQueries({ queryKey: getGetAgentChatQueryKey(agentId) });
      },
      onError: (error) => {
        requestedId.current = null;
        setOpenError(chatError(error, t));
      },
    });
  };

  useEffect(() => {
    if (eligible && requestedId.current !== agentId) openThread();
  }, [agentId, eligible, signedIn]);

  const send = (override?: string) => {
    const message = (override ?? content).trim();
    if (!message || !agentId || !eligible || !providerReady || !opportunityContextReady || !clientContextReady ||
      (leadIdForQualifier && !leadForQualifier) || sendMessage.isPending || chat.data?.isProcessing) return;
    setOpenError('');
    setContent('');
    sendMessage.mutate({ agentId, data: {
      content: message,
      ...(leadIdForQualifier ? {
        leadId: leadIdForQualifier,
        language: locale.startsWith('es') ? 'es' as const : 'it' as const,
      } : {}),
      ...(linkedOpportunity ? { opportunityId: linkedOpportunity.id } : {}),
      ...(linkedClient ? { clientId: linkedClient.id } : {}),
    } }, {
      onSuccess: (result) => {
        queryClient.invalidateQueries({ queryKey: getGetAgentChatQueryKey(agentId) });
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() });
        if (leadForQualifier && leadIdForQualifier) {
          const content = result.assistantMessage.content;
          const parsedOpportunity = parseAgentOpportunityDraft(content);
          const parsedActivity = parseAgentActivityDraft(content);
          const opportunityProposal = parsedOpportunity && canCreateOpportunity ? {
            companyName: parsedOpportunity.companyName,
            contactName: parsedOpportunity.contact ?? leadForQualifier.name,
            need: parsedOpportunity.need ?? '',
            interestedService: parsedOpportunity.service ?? '',
            estimatedValue: parsedOpportunity.estimatedValue,
            probability: parsedOpportunity.probability,
            nextAction: parsedOpportunity.nextAction ?? '',
            nextActionDate: parsedOpportunity.nextActionDate ?? '',
            notes: '',
          } : undefined;
          const activityProposal = parsedActivity && canCreateActivity ? {
            title: parsedActivity.title,
            dueDate: parsedActivity.dueDate,
            priority: parsedActivity.priority ?? 'normal',
            description: parsedActivity.description ?? '',
          } : undefined;
          if (opportunityProposal || activityProposal) {
            setQualifierProposal({
              messageId: result.assistantMessage.id,
              content: result.assistantMessage.content,
              opportunity: opportunityProposal,
              activity: activityProposal,
            });
            setQualifierProposalOpen(true);
          }
        }
      },
      onError: (error) => {
        setContent(message);
        setOpenError(chatError(error, t));
        queryClient.invalidateQueries({ queryKey: getGetAgentChatQueryKey(agentId) });
      },
    });
  };

  const startLeadQualification = () => send(locale.startsWith('es')
    ? 'Califica el lead seleccionado. Usa los datos existentes y, si falta un dato comercial imprescindible, hazme una sola pregunta breve. No guardes ni ejecutes nada.'
    : 'Qualifica il lead selezionato. Usa i dati già disponibili e, se manca un dato commerciale indispensabile, fammi una sola domanda breve. Non salvare né eseguire azioni.');

  const openAIAvailable = settings.data?.configured === true || settings.data?.providerMode === 'development_mock';
  const providerReady = providerChoice === 'openai'
    ? openAIAvailable
    : gatewayHealth.data?.status === 'reachable';
  const opportunityContextReady = !linkedOpportunityId || (
    !!linkedOpportunity && providerChoice === 'openai'
  );
  const clientContextReady = !linkedClientId || !!linkedClient;
  const unavailableMessage = providerChoice === 'openai'
    ? !openAIAvailable && settings.data
      ? t('OpenAI non è configurato. L’invio è disattivato: verifica Connessioni.', 'OpenAI no está configurado. El envío está desactivado: revisa Conexiones.')
      : ''
    : gatewayHealth.data?.status === 'not_configured'
      ? t('Gateway non configurato. Aggiungi i Secrets in Connessioni.', 'Gateway no configurado. Añade los Secrets en Conexiones.')
      : gatewayHealth.data?.status === 'unreachable' || gatewayHealth.isError
        ? t('Gateway non configurato/raggiungibile. OpenAI resta disponibile solo selezionandolo esplicitamente.', 'Gateway no configurado/accesible. OpenAI solo está disponible si lo seleccionas explícitamente.')
        : '';

  const changeProvider = (value: string) => {
    if ((value !== 'openai' && value !== 'openclaw') || !agentId || !chatReady || setProvider.isPending) return;
    const next = value as 'openai' | 'openclaw';
    setProviderChoice(next);
    setOpenError('');
    setProvider.mutate({ agentId, data: { provider: next } }, {
      onSuccess: (thread) => {
        setProviderChoice(thread.provider);
        queryClient.setQueryData(getGetAgentChatQueryKey(agentId), thread);
      },
      onError: (error) => {
        setProviderChoice(chat.data?.provider === 'openclaw' ? 'openclaw' : 'openai');
        setOpenError(chatError(error, t));
      },
    });
  };

  return (
    <div>
      <PageHeader
        kicker={t('Conversazione persistente', 'Conversación persistente')}
        title={agent?.title ?? t('Chat agente', 'Chat del agente')}
        desc={t('Una conversazione salvata nel tuo spazio di lavoro.', 'Una conversación guardada en tu espacio de trabajo.')}
        actions={
          <div className="flex flex-wrap gap-2">
            {linkedOpportunity && <Button variant="outline" onClick={() => setOpportunityEditor({ mode: 'update', opportunity: linkedOpportunity })} data-testid="button-update-opportunity">
              <BriefcaseBusiness className="mr-1.5 h-4 w-4" />{t('Aggiorna opportunità', 'Actualizar oportunidad')}
            </Button>}
            <Button variant="outline" onClick={() => setLocation('/agents')} data-testid="button-back-agents">
              <ArrowLeft className="mr-1.5 h-4 w-4" />{t('Torna agli agenti', 'Volver a agentes')}
            </Button>
          </div>
        }
      />
      {linkedOpportunityId && opportunities.isError && (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          {t('Impossibile caricare l’opportunità collegata. Riprova o riapri la chat dal CRM.', 'No se pudo cargar la oportunidad vinculada. Inténtalo de nuevo o vuelve a abrir el chat desde el CRM.')}
        </div>
      )}
      {linkedOpportunityId && !opportunities.isLoading && !opportunities.isError && !linkedOpportunity && (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert" data-testid="text-chat-opportunity-not-found">
          {t('L’opportunità collegata non è disponibile nel tuo CRM. La chat non invierà messaggi finché non riapri un’opportunità valida.', 'La oportunidad vinculada no está disponible en tu CRM. El chat no enviará mensajes hasta que vuelvas a abrir una oportunidad válida.')}
        </div>
      )}
      {linkedClientId && clients.isError && (
        <ErrorBlock onRetry={() => clients.refetch()} message={t('Impossibile caricare il cliente collegato. Riprova.', 'No se pudo cargar el cliente vinculado. Inténtalo de nuevo.')} />
      )}
      {linkedClientId && !clients.isLoading && !clients.isError && !linkedClient && (
        <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert" data-testid="text-chat-client-not-found">
          {t('Il cliente collegato non è disponibile nel tuo CRM. La chat non invierà messaggi finché non riapri il cliente.', 'El cliente vinculado no está disponible en tu CRM. El chat no enviará mensajes hasta que vuelvas a abrir el cliente.')}
        </div>
      )}
      {linkedClient && <p className="mb-4 rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground" role="note" data-testid="text-chat-client-context">
        {t('I dati CRM di questo cliente vengono inclusi nei messaggi inviati al provider selezionato. Nessuna email o messaggio esterno viene inviato automaticamente.', 'Los datos CRM de este cliente se incluyen en los mensajes enviados al proveedor seleccionado. No se envía automáticamente ningún correo ni mensaje externo.')}
      </p>}

      {leadIdForQualifier && leadQuery.isLoading && <div className="mb-4" role="status" data-testid="state-qualifier-lead-loading"><LoadingRows n={1} /></div>}
      {leadIdForQualifier && leadQuery.isError && <div className="mb-4"><ErrorBlock onRetry={() => leadQuery.refetch()} message={t('Non è stato possibile caricare il lead selezionato. Nessun dato verrà inviato.', 'No se pudo cargar el lead seleccionado. No se enviarán datos.')} /></div>}
      {leadForQualifier && <p className="mb-4 rounded-md border border-primary/25 bg-primary/5 p-3 text-xs text-muted-foreground" role="note" data-testid="text-qualifier-lead-context">
        {t('Qualificazione lead selezionato:', 'Calificación del lead seleccionado:')} <strong className="text-foreground">{leadForQualifier.companyName || leadForQualifier.name}</strong>. {t('Al provider viene inviato solo un riepilogo essenziale di questo lead.', 'Al proveedor solo se envía un resumen esencial de este lead.')}
      </p>}

      {agents.isLoading ? <LoadingRows n={2} /> : agents.isError ? (
        <ErrorBlock onRetry={() => agents.refetch()} message={t('Impossibile verificare l’agente.', 'No se pudo verificar el agente.')} />
      ) : !agent ? (
        <EmptyBlock title={t('Agente non trovato', 'Agente no encontrado')} desc={t('L’agente potrebbe essere stato eliminato.', 'Es posible que el agente se haya eliminado.')} />
      ) : !eligible ? (
        <div className="panel flex items-start gap-3 p-5 text-sm text-muted-foreground" data-testid="state-chat-unavailable">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p>{t('Gli agenti con strumenti sono descrittivi e non possono essere eseguiti.', 'Los agentes con herramientas son descriptivos y no se pueden ejecutar.')}</p>
        </div>
      ) : (
        <section className="panel flex min-h-[65dvh] flex-col overflow-hidden" data-testid="panel-agent-chat">
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary">
              <Bot className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold" data-testid="text-chat-agent-title">{agent.title}</div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{t('Conversazionale', 'Conversacional')} · {providerChoice === 'openai' ? 'OpenAI' : 'OpenClaw'}{leadForQualifier ? ` · ${leadForQualifier.companyName || leadForQualifier.name}` : ''}{linkedOpportunity ? ` · ${linkedOpportunity.title}` : ''}{linkedClient ? ` · ${linkedClient.title}` : ''}</div>
            </div>
            <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              <span>{t('Provider', 'Proveedor')}</span>
              <select value={providerChoice} onChange={(event) => changeProvider(event.target.value)}
                disabled={!chatReady || setProvider.isPending}
                className="h-9 rounded-md border border-input bg-background px-2 text-foreground"
                data-testid="select-agent-chat-provider">
                <option value="openai">OpenAI</option>
                <option value="openclaw">{t('Gateway OpenClaw', 'Pasarela OpenClaw')}</option>
              </select>
            </label>
            {chat.data?.updatedAt && (
              <div className="text-right font-mono text-[10px] text-muted-foreground" data-testid="text-chat-updated">
                {t('Aggiornata', 'Actualizada')} · {new Date(chat.data.updatedAt).toLocaleString(locale)}
              </div>
            )}
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-5" data-testid="list-agent-chat-messages">
            {openError && (
              <div className="flex items-start justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert" data-testid="text-chat-error">
                <span>{openError}</span>
                {!chatReady && <Button size="sm" variant="outline" onClick={openThread} disabled={openChat.isPending} data-testid="button-retry-open-chat">{t('Riprova', 'Reintentar')}</Button>}
              </div>
            )}
            {!chatReady && openChat.isPending && (
              <div className="space-y-2" data-testid="state-chat-opening"><LoadingRows n={2} /></div>
            )}
            {chatReady && chat.isLoading && <LoadingRows n={3} />}
            {chatReady && chat.isError && (
              <ErrorBlock onRetry={() => chat.refetch()} message={chatError(chat.error, t)} />
            )}
            {chatReady && !chat.isLoading && !chat.isError && visibleMessages.length === 0 && (
              <EmptyBlock title={t('La conversazione inizia qui', 'La conversación empieza aquí')} desc={t('Scrivi un messaggio per avviare il dialogo con questo agente.', 'Escribe un mensaje para iniciar el diálogo con este agente.')} />
            )}
            {leadIdForQualifier && leadForQualifier && chatReady && !chat.isLoading && !chat.isError && visibleMessages.length === 0 && (
              <Button
                type="button"
                onClick={startLeadQualification}
                disabled={!providerReady || sendMessage.isPending || !!chat.data?.isProcessing}
                aria-busy={sendMessage.isPending}
                data-testid="button-start-lead-qualification"
              >{sendMessage.isPending ? t('Avvio qualificazione…', 'Iniciando calificación…') : t('Avvia qualificazione', 'Iniciar calificación')}</Button>
            )}
            {visibleMessages.map((message) => {
              const draft = message.role === 'assistant' && message.status === 'complete'
                ? parseAgentOpportunityDraft(message.content, linkedClient?.title)
                : null;
              const leadDraft = message.role === 'assistant' && message.status === 'complete'
                ? parseAgentLeadDraft(message.content)
                : null;
              const activityDraft = message.role === 'assistant' && message.status === 'complete'
                ? parseAgentActivityDraft(message.content)
                : null;
              const draftMode = draft?.mode ?? (linkedOpportunity ? 'update' : 'create');
              const leadProposal = leadDraft && (leadDraft.mode === 'update' ? canUpdateLead : canCreateLead)
                ? leadDraft
                : null;
              const activityProposal = !leadProposal && activityDraft && (
                activityDraft.mode === 'update'
                  ? canUpdateActivity && !!linkedOpportunity
                  : canCreateActivity
              ) ? activityDraft : null;
              const opportunityProposal = !leadProposal && !activityProposal ? draft : null;
              const qualifierOpportunityInput = leadIdForQualifier && draft && draft.mode !== 'update' && canCreateOpportunity
                ? {
                    companyName: draft.companyName,
                    contactName: draft.contact ?? leadForQualifier?.name ?? '',
                    need: draft.need ?? '',
                    interestedService: draft.service ?? '',
                    estimatedValue: draft.estimatedValue,
                    probability: draft.probability,
                    nextAction: draft.nextAction ?? '',
                    nextActionDate: draft.nextActionDate ?? '',
                    notes: '',
                  } satisfies LeadInboxOpportunityInput
                : undefined;
              const qualifierActivityInput = leadIdForQualifier && activityDraft && activityDraft.mode !== 'update' && canCreateActivity
                ? {
                    title: activityDraft.title,
                    dueDate: activityDraft.dueDate,
                    priority: activityDraft.priority ?? 'normal',
                    description: activityDraft.description ?? '',
                  } satisfies ActivityDraft
                : undefined;
              const displayContent = message.status === 'failed'
                ? chatError({ data: { error: message.content } }, t)
                : visibleAgentMessage(message.content);
              return <article key={message.id} className={'flex gap-2.5 ' + (message.role === 'user' ? 'flex-row-reverse' : '')}
                data-testid={'message-chat-' + message.id}>
                <span className={'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border ' + (message.role === 'user' ? 'border-primary/30 bg-primary/10 text-primary' : 'border-border bg-muted text-muted-foreground')}>
                  {message.role === 'user' ? <UserRound className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
                </span>
                <div className={'max-w-[85%] rounded-md border px-3.5 py-3 sm:max-w-[75%] ' + (message.role === 'user' ? 'border-primary/25 bg-primary/5' : message.status === 'failed' ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-muted/35')}>
                  <div className="mb-1.5 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    <span>{message.role === 'user' ? t('Tu', 'Tú') : 'AI'}</span>
                    <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString(locale)}</time>
                    {message.status === 'failed' && <span className="text-destructive">{t('Non riuscito', 'Fallido')}</span>}
                  </div>
                  {displayContent && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid={'text-message-content-' + message.id}>{displayContent}</p>}
                  {leadProposal && !leadIdForQualifier && (
                    <AgentLeadProposal draft={leadProposal} />
                  )}
                  {activityProposal && !leadIdForQualifier && (
                    <AgentActivityProposal
                      draft={activityProposal}
                      linkedOpportunity={linkedOpportunity}
                      clientId={linkedClient?.id}
                    />
                  )}
                  {leadIdForQualifier && (qualifierOpportunityInput || qualifierActivityInput) && (
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => {
                      setQualifierProposal({
                        messageId: message.id,
                        content: message.content,
                        opportunity: qualifierOpportunityInput,
                        activity: qualifierActivityInput,
                      });
                      setQualifierProposalOpen(true);
                    }} data-testid={`button-review-lead-qualifier-proposal-${message.id}`}>
                      {t('Rivedi proposta CRM', 'Revisar propuesta CRM')}
                    </Button>
                  )}
                  {!leadProposal && !activityProposal && opportunityProposal && draftMode === 'create' && canCreateOpportunity && (!linkedOpportunityId || linkedOpportunity) && (
                    !leadIdForQualifier && <AgentOpportunityProposal
                      draft={opportunityProposal}
                      agentTitle={agent.title}
                      client={linkedClient?.kind === 'client' ? {
                        id: linkedClient.id,
                        title: linkedClient.title,
                        contact: linkedClient.contact,
                        source: linkedClient.source,
                      } : undefined}
                    />
                  )}
                  {!leadIdForQualifier && !leadProposal && !activityProposal && opportunityProposal && draftMode === 'update' && canUpdateOpportunity && linkedOpportunity && (
                    <Button size="sm" variant="outline" className="mt-3" onClick={() => setOpportunityEditor({
                      mode: 'update',
                      opportunity: linkedOpportunity,
                      draft: opportunityProposal,
                    })} data-testid={`button-opportunity-from-message-${message.id}`}>
                      {t('Aggiorna opportunità', 'Actualizar oportunidad')}
                    </Button>
                  )}
                </div>
              </article>;
            })}
            {(sendMessage.isPending || chat.data?.isProcessing) && (
              <div className="flex items-center gap-2 pl-9 text-xs text-muted-foreground" role="status" data-testid="status-chat-processing">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />{t('Risposta in elaborazione...', 'Respuesta en proceso...')}
              </div>
            )}
          </div>

          <div className="border-t border-border p-4">
            {settings.isLoading && <div className="mb-2 h-4 w-48 animate-pulse rounded bg-muted" data-testid="state-settings-loading" />}
            {settings.isError && <p className="mb-2 text-xs text-destructive" role="alert" data-testid="text-settings-error">{t('Impossibile verificare lo stato OpenAI. Riprova in Connessioni.', 'No se pudo verificar el estado de OpenAI. Vuelve a intentarlo en Conexiones.')}</p>}
            {unavailableMessage && (
              <p className="mb-3 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" data-testid="text-openai-disabled">
                {unavailableMessage}{' '}
                <button type="button" onClick={() => setLocation('/connections')} className="font-medium text-primary underline underline-offset-4" data-testid="link-chat-connections">
                  {t('Apri Connessioni', 'Abrir Conexiones')}
                </button>
              </p>
            )}
            {linkedOpportunity && providerChoice !== 'openai' && (
              <p className="mb-3 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" role="status" data-testid="text-opportunity-openai-required">
                {t('Per lavorare sull’opportunità collegata, seleziona OpenAI. I dati CRM non verranno inviati a OpenClaw.', 'Para trabajar con la oportunidad vinculada, selecciona OpenAI. Los datos del CRM no se enviarán a OpenClaw.')}
              </p>
            )}
            {providerChoice === 'openclaw' && gatewayHealth.data?.status === 'reachable' && (
              <p className="mb-3 rounded-md border border-primary/25 bg-primary/5 p-3 text-xs text-muted-foreground" role="status">
                {t('Gateway raggiungibile. OpenAI non viene usato come fallback automatico.', 'Gateway accesible. OpenAI no se usa como respaldo automático.')}
              </p>
            )}
            {providerChoice === 'openclaw' && (
              <p className="mb-3 text-xs text-muted-foreground">
                {t('Se il Gateway non è disponibile, seleziona OpenAI manualmente. Nessun cambio automatico di provider.', 'Si el Gateway no está disponible, selecciona OpenAI manualmente. No hay cambio automático de proveedor.')}
              </p>
            )}
            {providerChoice === 'openai' && settings.data?.providerMode === 'development_mock' && (
              <p className="mb-3 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" role="status" data-testid="text-agent-chat-mock">
                {t('Fallback simulato di sviluppo attivo: le risposte non provengono da OpenAI.', 'Respaldo simulado de desarrollo activo: las respuestas no provienen de OpenAI.')}
              </p>
            )}
            {openError && chatReady && <p className="mb-2 text-xs text-destructive" role="alert" data-testid="text-send-error">{openError}</p>}
            <Textarea
              rows={3}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              disabled={!chatReady || settings.isLoading || settings.isError || !providerReady || !opportunityContextReady || !clientContextReady || (leadIdForQualifier && !leadForQualifier) || !!chat.data?.isProcessing || sendMessage.isPending}
              placeholder={unavailableMessage || t('Scrivi un messaggio… (Invio per inviare)', 'Escribe un mensaje… (Intro para enviar)')}
              maxLength={12000}
              data-testid="input-agent-chat"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-[11px] text-muted-foreground">{t('Mai inserire credenziali o chiavi segrete in chat.', 'No incluyas credenciales ni claves secretas en el chat.')}</span>
              <Button size="sm" onClick={() => send()} disabled={!content.trim() || !chatReady || settings.isLoading || settings.isError || !providerReady || !opportunityContextReady || (leadIdForQualifier && !leadForQualifier) || sendMessage.isPending || !!chat.data?.isProcessing} data-testid="button-send-agent-chat">
                <Send className="mr-1.5 h-3.5 w-3.5" />{sendMessage.isPending ? t('Invio...', 'Enviando...') : t('Invia', 'Enviar')}
              </Button>
            </div>
          </div>
        </section>
      )}
      {leadForQualifier && qualifierProposal && (
        <LeadApprovedNextSteps
          key={`${leadForQualifier.id}:${qualifierProposal.messageId}`}
          lead={leadForQualifier as LeadInboxItem}
          open={qualifierProposalOpen}
          onOpenChange={setQualifierProposalOpen}
          calendarProvider={calendarProvider}
          initialOpportunity={qualifierProposal.opportunity}
          initialActivity={qualifierProposal.activity}
          proposalMessageId={qualifierProposal.messageId}
          proposalContent={qualifierProposal.content}
          agentId={agentId}
          showOpportunity={!!qualifierProposal.opportunity}
          showActivity={!!qualifierProposal.activity}
          onLeadUpdated={(updatedLead) => {
            queryClient.setQueryData(getGetLeadInboxItemQueryKey(updatedLead.id), updatedLead);
            void queryClient.invalidateQueries({ queryKey: getGetLeadInboxItemQueryKey(updatedLead.id) });
          }}
        />
      )}
      {agent && <AgentOpportunityDialog
        open={!!opportunityEditor}
        onOpenChange={(open) => !open && setOpportunityEditor(null)}
        agentTitle={agent.title}
        opportunity={opportunityEditor?.opportunity}
        draft={opportunityEditor?.draft}
      />}
    </div>
  );
}
