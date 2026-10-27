import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bot, CircleAlert, LoaderCircle, Send, UserRound } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAgentChatQueryKey, getGetSettingsQueryKey, getListRecordsQueryKey,
  useGetAgentChat, useGetSettings, useListRecords, useOpenAgentChat, useSendAgentChatMessage,
} from '@workspace/api-client-react';
import { useParams, useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';

function chatError(error: unknown, t: (it: string, es: string) => string) {
  const code = error && typeof error === 'object'
    ? (error as { data?: { error?: string }; error?: string }).data?.error ?? (error as { error?: string }).error
    : undefined;
  if (code === 'OPENAI_NOT_CONFIGURED') {
    return t('OpenAI non è configurato. Apri Connessioni per verificare la configurazione.', 'OpenAI no está configurado. Abre Conexiones para revisar la configuración.');
  }
  if (code === 'CHAT_BUSY') {
    return t('La chat è già in elaborazione. Attendi il completamento prima di inviare un altro messaggio.', 'El chat ya está procesando. Espera a que termine antes de enviar otro mensaje.');
  }
  if (code === 'OPENAI_CREDENTIALS') {
    return t('La credenziale OpenAI non è valida. Verifica la configurazione in Connessioni.', 'La credencial de OpenAI no es válida. Revisa la configuración en Conexiones.');
  }
  if (code === 'OPENAI_QUOTA_OR_RATE' || code === 'LOCAL_RATE_LIMIT') {
    return t('Limite o quota AI raggiunti. Attendi e riprova.', 'Se alcanzó el límite o la cuota de IA. Espera e inténtalo de nuevo.');
  }
  if (code === 'OPENAI_MODEL_OR_REQUEST') {
    return t('Il modello o la richiesta non sono validi. Verifica il modello in Connessioni.', 'El modelo o la solicitud no son válidos. Revisa el modelo en Conexiones.');
  }
  if (code === 'AI_TIMEOUT' || code === 'OPENAI_UNAVAILABLE') {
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
  const agents = useListRecords(agentParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(agentParams) },
  });
  const settings = useGetSettings({
    query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() },
  });
  const providerAvailable = settings.data?.configured === true || settings.data?.providerMode === 'development_mock';
  const agent = agents.data?.find((record) => record.id === agentId);
  const eligible = !!agent && agent.kind === 'agent' && agent.agentType !== 'tools';
  const [chatReady, setChatReady] = useState(false);
  const [openError, setOpenError] = useState('');
  const [content, setContent] = useState('');
  const requestedId = useRef<string | null>(null);
  const openChat = useOpenAgentChat();
  const sendMessage = useSendAgentChatMessage();
  const chat = useGetAgentChat(agentId, {
    query: {
      enabled: signedIn && eligible && chatReady,
      queryKey: getGetAgentChatQueryKey(agentId),
    },
  });

  const openThread = () => {
    if (!agentId || !eligible || openChat.isPending) return;
    requestedId.current = agentId;
    setOpenError('');
    openChat.mutate({ agentId }, {
      onSuccess: () => {
        setChatReady(true);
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

  const send = () => {
    const message = content.trim();
    if (!message || !agentId || !eligible || !providerAvailable || sendMessage.isPending || chat.data?.isProcessing) return;
    setOpenError('');
    setContent('');
    sendMessage.mutate({ agentId, data: { content: message } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetAgentChatQueryKey(agentId) });
        queryClient.invalidateQueries({ queryKey: getGetSettingsQueryKey() });
      },
      onError: (error) => {
        setContent(message);
        setOpenError(chatError(error, t));
        queryClient.invalidateQueries({ queryKey: getGetAgentChatQueryKey(agentId) });
      },
    });
  };

  const unavailableMessage = !providerAvailable && settings.data
    ? t('Chiave OpenAI non configurata. L’invio è disattivato: verifica Connessioni.', 'Clave de OpenAI no configurada. El envío está desactivado: revisa Conexiones.')
    : '';

  return (
    <div>
      <PageHeader
        kicker={t('Conversazione persistente', 'Conversación persistente')}
        title={agent?.title ?? t('Chat agente', 'Chat del agente')}
        desc={t('Una conversazione salvata nel tuo spazio di lavoro.', 'Una conversación guardada en tu espacio de trabajo.')}
        actions={
          <Button variant="outline" onClick={() => setLocation('/agents')} data-testid="button-back-agents">
            <ArrowLeft className="mr-1.5 h-4 w-4" />{t('Torna agli agenti', 'Volver a agentes')}
          </Button>
        }
      />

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
              <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{t('Conversazionale', 'Conversacional')}</div>
            </div>
            {chat.data?.updatedAt && (
              <div className="ml-auto text-right font-mono text-[10px] text-muted-foreground" data-testid="text-chat-updated">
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
            {chatReady && !chat.isLoading && !chat.isError && (chat.data?.messages.length ?? 0) === 0 && (
              <EmptyBlock title={t('La conversazione inizia qui', 'La conversación empieza aquí')} desc={t('Scrivi un messaggio per avviare il dialogo con questo agente.', 'Escribe un mensaje para iniciar el diálogo con este agente.')} />
            )}
            {chat.data?.messages.map((message) => (
              <article key={message.id} className={'flex gap-2.5 ' + (message.role === 'user' ? 'flex-row-reverse' : '')}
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
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid={'text-message-content-' + message.id}>
                    {message.status === 'failed' ? chatError({ data: { error: message.content } }, t) : message.content}
                  </p>
                </div>
              </article>
            ))}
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
            {settings.data?.providerMode === 'development_mock' && (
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
              disabled={!chatReady || settings.isLoading || settings.isError || !providerAvailable || !!chat.data?.isProcessing || sendMessage.isPending}
              placeholder={unavailableMessage || t('Scrivi un messaggio… (Invio per inviare)', 'Escribe un mensaje… (Intro para enviar)')}
              maxLength={12000}
              data-testid="input-agent-chat"
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-[11px] text-muted-foreground">{t('Mai inserire credenziali o chiavi segrete in chat.', 'No incluyas credenciales ni claves secretas en el chat.')}</span>
              <Button size="sm" onClick={send} disabled={!content.trim() || !chatReady || settings.isLoading || settings.isError || !providerAvailable || sendMessage.isPending || !!chat.data?.isProcessing} data-testid="button-send-agent-chat">
                <Send className="mr-1.5 h-3.5 w-3.5" />{sendMessage.isPending ? t('Invio...', 'Enviando...') : t('Invia', 'Enviar')}
              </Button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
