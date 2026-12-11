import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getGetIntegrationHubQueryKey,
  listIntegrationAudit,
  revokeIntegration,
  startIntegrationOAuth,
  syncOutlookInboxPreviews,
  testIntegrationProvider,
  type IntegrationProvider,
  type OAuthIntegrationProviderId,
} from '@workspace/api-client-react';
import { OutlookCalendarControls } from '@/components/outlook-calendar-controls';
import { WhatsAppEmbeddedSignupButton } from '@/components/whatsapp-embedded-signup';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import {
  MicrosoftOAuthSetupNotice,
} from '@/components/microsoft-oauth-setup-notice';

function oauthStartErrorCode(error: unknown) {
  const data = (error as { data?: { error?: unknown } })?.data;
  return typeof data?.error === 'string' && /^[A-Z0-9_]{2,80}$/.test(data.error)
    ? data.error : 'OAUTH_START_FAILED';
}

function syncErrorCode(error: unknown) {
  const data = (error as { data?: { error?: unknown } })?.data;
  return typeof data?.error === 'string' && /^[A-Z0-9_]{2,80}$/.test(data.error)
    ? data.error : 'OUTLOOK_PROVIDER_ERROR';
}

const oauthProviderIds = new Set(['email', 'outlook_calendar', 'google_calendar', 'whatsapp', 'instagram', 'tiktok']);

function providerName(id: string) {
  return ({
    email: 'Email',
    outlook_calendar: 'Outlook Calendar',
    google_calendar: 'Google Calendar',
    whatsapp: 'WhatsApp',
    instagram: 'Instagram',
    tiktok: 'TikTok',
    openai: 'OpenAI',
    openstreetmap: 'OpenStreetMap',
    google_places: 'Google Places',
    api_webhook: 'API/Webhook',
  } as Record<string, string>)[id] ?? id;
}

export function IntegrationHubControls({
  providers,
  onRefresh,
}: {
  providers: IntegrationProvider[];
  onRefresh: () => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [oauthStartError, setOauthStartError] = useState<{ providerId: string; code: string } | null>(null);
  const [navigatingProviderId, setNavigatingProviderId] = useState<string | null>(null);
  const [oauthLaunchNoticeProviderId, setOauthLaunchNoticeProviderId] = useState<string | null>(null);
  const oauthClickGuard = useRef(false);
  const oauthClickGuardTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (oauthClickGuardTimer.current !== null) window.clearTimeout(oauthClickGuardTimer.current);
  }, []);
  useEffect(() => {
    const refreshWhenReturning = () => {
      if (document.visibilityState === 'visible') {
        void queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() });
      }
    };
    window.addEventListener('focus', refreshWhenReturning);
    document.addEventListener('visibilitychange', refreshWhenReturning);
    return () => {
      window.removeEventListener('focus', refreshWhenReturning);
      document.removeEventListener('visibilitychange', refreshWhenReturning);
    };
  }, [queryClient]);
  const start = useMutation({
    mutationFn: (provider: OAuthIntegrationProviderId) => startIntegrationOAuth(provider),
    onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
    onError: (error, providerId) => {
      const code = oauthStartErrorCode(error);
      setOauthStartError({ providerId, code });
      void onRefresh();
      toast({
        title: code === 'INTEGRATION_NOT_CONFIGURED'
          ? t('Configurazione Microsoft OAuth necessaria', 'Se necesita configurar Microsoft OAuth')
          : t('Non è stato possibile avviare il collegamento', 'No se pudo iniciar la conexión'),
        description: code === 'INTEGRATION_NOT_CONFIGURED'
          ? providerId === 'outlook_calendar'
            ? t('Controlla i Secrets Microsoft e la URI di callback, poi avvia di nuovo il collegamento Calendar.', 'Revisa los Secrets de Microsoft y la URI de callback; después, vuelve a conectar Calendar.')
            : t('Controlla i Secrets e la URI di callback Microsoft nella scheda Email.', 'Revisa los Secrets y la URI de callback de Microsoft en la tarjeta Email.')
          : t('Riprova. Se il problema continua, verifica la configurazione Microsoft mostrata nei dettagli.', 'Vuelve a intentarlo. Si continúa, revisa la configuración de Microsoft indicada en los detalles.'),
        variant: 'destructive',
      });
    },
  });
  const test = useMutation({
    mutationFn: (provider: OAuthIntegrationProviderId) => testIntegrationProvider(provider),
    onSuccess: async (result) => {
      await onRefresh();
      toast({
        title: result.status === 'connected' ? t('Connessione verificata', 'Conexión verificada') : t('Test non riuscito', 'Prueba fallida'),
        description: result.errorCode ? errorMessage(result.errorCode) : (result.accountName || ''),
        variant: result.status === 'connected' ? 'default' : 'destructive',
      });
    },
    onError: () => toast({ title: t('Test connessione non riuscito', 'No se pudo probar la conexión'), variant: 'destructive' }),
  });
  const syncEmail = useMutation({
    mutationFn: () => syncOutlookInboxPreviews(),
    onSuccess: async (result) => {
      await Promise.all([
        onRefresh(),
        queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
      ]);
      toast({
        title: t('Sincronizzazione email completata', 'Sincronización de correo completada'),
        description: t(
          `${result.scanned} email controllate · ${result.candidatesCreated} candidati · ${result.duplicates} già viste · ${result.excluded} escluse${result.cursorRecovery !== 'none' ? ' · cursore ripristinato' : ''}`,
          `${result.scanned} correos revisados · ${result.candidatesCreated} candidatos · ${result.duplicates} repetidos · ${result.excluded} excluidos${result.cursorRecovery !== 'none' ? ' · cursor restablecido' : ''}`,
        ),
      });
    },
    onError: async (error) => {
      const code = syncErrorCode(error);
      await Promise.all([
        onRefresh(),
        queryClient.invalidateQueries({ queryKey: ['integration-audit'] }),
      ]);
      toast({
        title: t('Sincronizzazione email non riuscita', 'No se pudo sincronizar el correo'),
        description: code === 'OUTLOOK_SYNC_RATE_LIMIT'
          ? t('Limite Microsoft raggiunto: attendi prima di riprovare.', 'Se alcanzó el límite de Microsoft: espera antes de reintentar.')
          : code === 'OUTLOOK_GRAPH_DELTA_LINK_EXPIRED' || code === 'OUTLOOK_GRAPH_DELTA_LINK_INVALID' || code === 'OUTLOOK_LOCAL_CURSOR_CORRUPT'
            ? t('Cursore reimpostato; il server riprende la lettura senza cancellare candidati né richiedere una riconnessione.', 'Cursor restablecido; el servidor reanuda la lectura sin borrar candidatos ni pedir reconexión.')
            : code === 'OUTLOOK_DELTA_RECOVERY_FAILED' || code === 'OUTLOOK_SYNC_BACKOFF'
              ? t('Il server ritenterà dopo l’attesa indicata. Questo errore non richiede riconnessione.', 'El servidor volverá a intentarlo tras la espera indicada. Este error no requiere reconectar.')
          : code === 'OUTLOOK_PERMISSION_REQUIRED' || code === 'OUTLOOK_TOKEN_REJECTED' || code === 'INTEGRATION_TOKEN_EXPIRED'
            ? t('Riconnetti Outlook e verifica il permesso Mail.Read.', 'Vuelve a conectar Outlook y comprueba el permiso Mail.Read.')
            : code === 'OUTLOOK_SYNC_IN_PROGRESS'
              ? t('Una sincronizzazione è già in corso.', 'Ya hay una sincronización en curso.')
              : t('Controlla stato e dettaglio tecnico nella scheda Email, poi riprova.', 'Revisa el estado y el detalle técnico de la tarjeta Email y vuelve a intentarlo.'),
        variant: 'destructive',
      });
    },
  });
  const disconnect = useMutation({
    mutationFn: (provider: IntegrationProvider['id']) => revokeIntegration(provider as OAuthIntegrationProviderId),
    onSuccess: async (provider) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ['integration-audit'] }),
      ]);
      toast({
        title: t('Collegamento rimosso', 'Conexión eliminada'),
        description: provider.lastError
          ? t('Il token è stato rimosso localmente. Completa la revoca anche nelle impostazioni del provider.', 'El token se eliminó localmente. Completa la revocación también en los ajustes del proveedor.')
          : t('Token rimossi e revoca provider richiesta, quando supportata.', 'Tokens eliminados y revocación solicitada al proveedor cuando es compatible.'),
      });
      onRefresh();
    },
    onError: () => toast({ title: t('Impossibile rimuovere il collegamento', 'No se pudo eliminar la conexión'), variant: 'destructive' }),
  });
  const audit = useQuery({
    queryKey: ['integration-audit'],
    queryFn: () => listIntegrationAudit(),
    staleTime: 15_000,
  });

  const statusLabel = (provider: IntegrationProvider) => provider.id !== 'openstreetmap' && provider.requiredSecrets.length > 0
    ? t('Da configurare', 'Por configurar')
    : provider.id === 'openstreetmap' && !provider.lastSync
    ? t('Non verificato', 'Sin verificar')
    : provider.id === 'openstreetmap' && provider.status === 'error'
      ? t('Provider non disponibile', 'Proveedor no disponible')
      : provider.status === 'connected' ? t('Collegato', 'Conectado')
    : provider.status === 'configured' ? t('Configurato, non testato', 'Configurado, sin probar')
      : provider.status === 'connecting' ? t('Collegamento in corso', 'Conectando')
        : provider.status === 'in_configuration' ? t('Completa configurazione', 'Completa la configuración')
          : provider.status === 'not_configured' ? t('Da configurare', 'Por configurar')
              : provider.status === 'reconnect_required' ? t('Riconnessione richiesta', 'Se requiere reconexión')
                : provider.status === 'error' ? t('Errore', 'Error')
              : provider.status === 'available' ? t('Disponibile', 'Disponible')
                : t('Non collegato', 'Sin conectar');

  const detailLabel = (detail: string) => {
    const details: Record<string, [string, string]> = {
      'OPENAI_API_KEY': ['Chiave OpenAI conservata solo lato server.', 'Clave de OpenAI almacenada solo en el servidor.'],
      'Nominatim geocoding': ['Geocodifica Nominatim', 'Geocodificación Nominatim'],
      'Overpass public business data': ['Dati pubblici Overpass', 'Datos públicos de Overpass'],
      'ODbL attribution required': ['Attribuzione ODbL richiesta', 'Atribución ODbL obligatoria'],
      'No provider requests are made': ['Nessuna chiamata al provider.', 'No se realizan solicitudes al proveedor.'],
      'Requires a configured Google Places API key; no requests are made': ['Chiave Google Places non configurata: nessuna chiamata eseguita.', 'Clave de Google Places sin configurar: no se realizan solicitudes.'],
      text_generation: ['Generazione testo per chat e agenti.', 'Generación de texto para chat y agentes.'],
      agent_chat: ['Chat agenti.', 'Chat de agentes.'],
      no_automatic_sends: ['Nessun invio automatico.', 'No se envían mensajes automáticamente.'],
      manual_confirmation_required: ['Conferma manuale obbligatoria.', 'Se requiere confirmación manual.'],
      business_account_setup_required: ['Richiede account e numero WhatsApp Business verificati.', 'Requiere una cuenta y un número de WhatsApp Business verificados.'],
      business_creator_account_required: ['Richiede profilo Instagram Business o Creator.', 'Requiere un perfil de Instagram Business o Creator.'],
      instagram_message_receiver_not_implemented: ['Ricezione Instagram bloccata: il webhook/API provider non è ancora implementato.', 'Recepción de Instagram bloqueada: aún no está implementado el webhook/API del proveedor.'],
      tiktok_message_receiver_not_implemented: ['Ricezione TikTok bloccata: il webhook/API provider non è ancora implementato.', 'Recepción de TikTok bloqueada: aún no está implementado el webhook/API del proveedor.'],
      business_api_review_required_for_messages: ['I messaggi TikTok richiedono approvazione e permessi Business API.', 'Los mensajes de TikTok requieren aprobación y permisos de Business API.'],
      profile_connection: ['Collega solo il profilo; non abilita messaggi.', 'Conecta solo el perfil; no habilita mensajes.'],
      inbound_email_read: ['Lettura email autorizzata; invio solo da Bozze (con conferma) e per il recupero password.', 'Lectura de correo autorizada; envío solo desde Borradores (con confirmación) y para recuperar la contraseña.'],
      manual_lead_preview: ['I lead restano in anteprima fino alla conferma.', 'Los leads quedan en vista previa hasta confirmarlos.'],
      incremental_inbox_sync: ['Nuove email controllate in modo incrementale.', 'El correo nuevo se revisa de forma incremental.'],
      local_commercial_filter: ['Criteri locali; il contenuto non viene inviato a servizi IA.', 'Criterios locales; el contenido no se envía a servicios de IA.'],
      lead_creation_requires_confirmation: ['Nessun lead viene creato senza conferma.', 'No se crea ningún lead sin confirmación.'],
      calendar_events_read: ['Legge eventi e disponibilità su richiesta.', 'Lee eventos y disponibilidad cuando lo solicitas.'],
      calendar_event_create_manual_confirmation: ['Crea eventi solo dopo anteprima e conferma esplicita.', 'Crea eventos solo tras vista previa y confirmación explícita.'],
      write_permission_verified_by_oauth_scope: ['Verifica Calendars.ReadWrite tramite il permesso Microsoft concesso; nessun evento di prova.', 'Verifica Calendars.ReadWrite mediante el permiso concedido por Microsoft; no crea eventos de prueba.'],
      inbound_message_lead_preview: ['I messaggi diventano lead solo dopo conferma.', 'Los mensajes se convierten en leads solo tras confirmarlos.'],
      oauth_authorization: ['Autorizza l’account Meta; da sola non attiva la ricezione dei messaggi.', 'Autoriza la cuenta de Meta; por sí sola no activa la recepción de mensajes.'],
      whatsapp_webhook_receiver_not_implemented: ['Ricezione WhatsApp bloccata: il webhook pubblico firmato non è ancora implementato.', 'Recepción de WhatsApp bloqueada: aún no está implementado el webhook público firmado.'],
      whatsapp_business_phone_number_mapping_required: ['Serve associare in modo verificato l’account WhatsApp Business e il numero autorizzato al tuo account.', 'Hay que asociar de forma verificada la cuenta de WhatsApp Business y el número autorizado a tu cuenta.'],
      whatsapp_public_webhook_setup_required: ['Prima va implementato un endpoint HTTPS pubblico per Meta e definito il token di verifica da custodire nei Secrets.', 'Primero hay que implementar un endpoint HTTPS público para Meta y definir el token de verificación que se guardará en Secrets.'],
      whatsapp_meta_review_required: ['Verifica permessi e approvazioni Meta per la ricezione in produzione; App Review/advanced access può dipendere dal modello d’uso.', 'Verifica los permisos y aprobaciones de Meta para recibir mensajes en producción; App Review/advanced access puede depender del modelo de uso.'],
      whatsapp_scope_includes_message_send: ['Meta richiede questo permesso anche per i webhook di messaggi in ingresso; l’invio resta disabilitato nell’app.', 'Meta también exige este permiso para los webhooks de mensajes entrantes; el envío sigue deshabilitado en la aplicación.'],
      profile_metrics: ['Profilo e metriche, senza accesso ai messaggi.', 'Perfil y métricas, sin acceso a mensajes.'],
      signed_api: ['Endpoint protetti e chiavi revocabili.', 'Endpoints protegidos y claves revocables.'],
      manual_event_preview: ['Le automazioni richiedono conferma manuale.', 'Las automatizaciones requieren confirmación manual.'],
      disabled_until_configured: ['Inattivo finché non viene configurato.', 'Inactivo hasta que se configure.'],
      provider_adapter_reserved: ['Predisposto; nessuna richiesta al provider.', 'Preparado; no se realizan solicitudes al proveedor.'],
      public_place_search: ['Ricerca luoghi pubblici su richiesta.', 'Búsqueda de lugares públicos bajo petición.'],
      public_provider_rate_limits: ['Rispetta i limiti del provider pubblico.', 'Respeta los límites del proveedor público.'],
      not_requested: ['Non attivato.', 'No activado.'],
    };
    return details[detail] ? t(...details[detail]) : detail;
  };
  const errorMessage = (code: string, context?: string | null) => {
    if (code.includes('NOT_CONFIGURED')) return t('Configurazione mancante. Aggiungi i Secrets indicati e riconnetti.', 'Falta configuración. Añade los Secrets indicados y vuelve a conectar.');
    if (code.includes('REDIRECT_URI_MISMATCH')) return t('La URI di callback Microsoft non coincide con questa app. Controlla MS_REDIRECT_URI e riprova.', 'La URI de retorno de Microsoft no coincide con esta aplicación. Revisa MS_REDIRECT_URI e inténtalo de nuevo.');
    if (code === 'OUTLOOK_LOCAL_CURSOR_CORRUPT') return t('Il cursore locale era danneggiato: reimpostato senza eliminare email o candidati.', 'El cursor local estaba dañado: se restableció sin borrar correos ni candidatos.');
    if (code === 'OUTLOOK_GRAPH_DELTA_LINK_EXPIRED' || code === 'OUTLOOK_GRAPH_DELTA_LINK_INVALID') return t('Il collegamento incrementale è scaduto o non valido. Viene reimpostato senza richiedere una nuova autorizzazione.', 'El enlace incremental caducó o no es válido. Se restablece sin solicitar una nueva autorización.');
    if (code === 'OUTLOOK_DELTA_RECOVERY_FAILED' &&
      (context === 'OUTLOOK_GRAPH_DELTA_LINK_EXPIRED' || context === 'OUTLOOK_GRAPH_DELTA_LINK_INVALID')) {
      return t('Il link incrementale Graph è scaduto o non valido; il ripristino non è riuscito e verrà ritentato dopo il backoff. Non serve riconnettere.', 'El enlace incremental de Graph caducó o no es válido; no se pudo restablecer y se reintentará tras el backoff. No hace falta reconectar.');
    }
    if (code === 'OUTLOOK_DELTA_RECOVERY_FAILED' && context === 'OUTLOOK_LOCAL_CURSOR_CORRUPT') {
      return t('Il cursore locale era danneggiato; il ripristino non è riuscito e verrà ritentato dopo il backoff. I candidati esistenti restano conservati.', 'El cursor local estaba dañado; no se pudo restablecer y se reintentará tras el backoff. Se conservan los candidatos existentes.');
    }
    if (code === 'OUTLOOK_DELTA_RECOVERY_FAILED') return t('Recupero del cursore non riuscito. Il server ritenterà dopo il backoff; non serve riconnettere per questo errore.', 'No se pudo recuperar el cursor. El servidor volverá a intentarlo tras el backoff; este error no requiere reconectar.');
    if (code === 'OUTLOOK_SYNC_BACKOFF') return t('Riprova dopo l’orario indicato; il server applica un’attesa limitata.', 'Vuelve a intentarlo después de la hora indicada; el servidor aplica una espera limitada.');
    if (code === 'OUTLOOK_SYNC_RATE_LIMIT') return t('Limite temporaneo Microsoft; attendi e riprova.', 'Límite temporal de Microsoft; espera y vuelve a intentarlo.');
    if (code === 'OUTLOOK_SYNC_IN_PROGRESS') return t('Sincronizzazione email in corso.', 'Sincronización del correo en curso.');
    if (code === 'OUTLOOK_DELTA_CURSOR_EXPIRED' || code === 'OUTLOOK_DELTA_CURSOR_INVALID') return t('Cursore di sincronizzazione reimpostato; riprova.', 'Cursor de sincronización restablecido; vuelve a intentarlo.');
    if (code === 'OUTLOOK_PERMISSION_REQUIRED' || code === 'OUTLOOK_TOKEN_REJECTED') return t('Riconnetti Outlook e verifica Mail.Read.', 'Vuelve a conectar Outlook y comprueba Mail.Read.');
    if (code.includes('EXPIRED')) return t('Token scaduto. Riconnetti il provider.', 'Token caducado. Vuelve a conectar el proveedor.');
    if (code.includes('CALENDAR') && (code.includes('PERMISSION') || code.includes('REAUTH'))) {
      return t('Riconnetti Outlook Calendar e concedi Calendars.ReadWrite.', 'Reconecta Outlook Calendar y concede Calendars.ReadWrite.');
    }
    if (code.includes('OAUTH_FAILED') || code.includes('AUTHORIZATION_DENIED')) return t('Autorizzazione rifiutata o non completata.', 'Autorización rechazada o incompleta.');
    if (code.includes('REVOCATION_PENDING') || code.includes('REVOKE_MANUAL')) return t('Token rimosso localmente; completa la revoca nelle impostazioni del provider.', 'Token eliminado localmente; completa la revocación en los ajustes del proveedor.');
    return t('Provider non raggiungibile o richiesta rifiutata. Riprova o riconnetti.', 'Proveedor no disponible o solicitud rechazada. Reintenta o vuelve a conectar.');
  };
  const beginMicrosoftOAuthNavigation = (providerId: string) => {
    oauthClickGuard.current = true;
    setOauthStartError(null);
    setNavigatingProviderId(providerId);
    setOauthLaunchNoticeProviderId(providerId);
    if (oauthClickGuardTimer.current !== null) window.clearTimeout(oauthClickGuardTimer.current);
    oauthClickGuardTimer.current = window.setTimeout(() => {
      oauthClickGuard.current = false;
      setNavigatingProviderId(null);
    }, 700);
  };

  return <>
    <div className="divide-y divide-border rounded-md border border-border">
      {providers.map((provider) => {
        const canConnect = oauthProviderIds.has(provider.id);
        const requiresSecret = provider.requiredSecrets.length > 0;
        const connected = provider.status === 'connected' || provider.status === 'in_configuration';
        const canSyncEmail = provider.id === 'email' &&
          (provider.status === 'connected' ||
            provider.status === 'error' && provider.revocable && provider.grantedScopes.includes('Mail.Read'));
        const oauthId = canConnect ? provider.id as OAuthIntegrationProviderId : null;
        const busy = start.isPending || navigatingProviderId !== null || test.isPending || syncEmail.isPending || disconnect.isPending;
        const isMicrosoftProvider = provider.id === 'email' || provider.id === 'outlook_calendar';
        return <article key={provider.id} id={`integration-${provider.id}`} className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start" data-testid={`integration-${provider.id}`}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{providerName(provider.id)}</span>
              <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${connected ? 'border-primary/40 text-primary' : provider.status === 'error' ? 'border-destructive/40 text-destructive' : 'border-border text-muted-foreground'}`} data-testid={`status-integration-${provider.id}`}>
                {statusLabel(provider)}
              </span>
              {provider.accountName && <span className="truncate text-xs text-muted-foreground">{provider.accountName}</span>}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {t('Autenticazione', 'Autenticación')}: {provider.authMethod === 'oauth' ? 'OAuth'
                : provider.authMethod === 'public_api' ? t('API pubblica', 'API pública')
                  : provider.authMethod === 'api_key' ? t('Chiave API', 'Clave API')
                    : provider.authMethod === 'secret' ? t('Secret server', 'Secret del servidor') : provider.authMethod}
              {provider.lastSync && <> · {provider.id === 'email'
                ? t('Ultimo successo', 'Último éxito')
                : t('Ultimo sync', 'Última sincronización')}: {new Date(provider.lastSync).toLocaleString(locale)}</>}
            </div>
            {provider.id === 'email' && provider.lastAttemptAt &&
              (provider.status !== 'connected' || !provider.lastSync ||
                new Date(provider.lastAttemptAt).getTime() > new Date(provider.lastSync).getTime()) &&
              <p className="mt-1 text-[10px] text-muted-foreground" data-testid="integration-email-last-attempt">
                {t('Ultimo tentativo:', 'Último intento:')} {new Date(provider.lastAttemptAt).toLocaleString(locale)}
              </p>}
            {provider.id === 'email' && <p className="mt-1 text-xs text-muted-foreground" data-testid="integration-email-pending-count">
              {canSyncEmail
                ? provider.automaticSyncEnabled
                  ? t(
                    `Candidati in attesa: ${provider.pendingCandidates ?? 0} · controllo automatico ogni 5 minuti`,
                    `Candidatos pendientes: ${provider.pendingCandidates ?? 0} · revisión automática cada 5 minutos`,
                  )
                  : t(
                    `Candidati in attesa: ${provider.pendingCandidates ?? 0} · controllo automatico disattivato su questo server; usa la sincronizzazione manuale`,
                    `Candidatos pendientes: ${provider.pendingCandidates ?? 0} · revisión automática desactivada en este servidor; usa la sincronización manual`,
                  )
                : t('Collega Outlook per attivare la sincronizzazione automatica.', 'Conecta Outlook para activar la sincronización automática.')}
            </p>}
            {provider.requiredSecrets.length > 0 && <div className="mt-1 text-xs" data-testid={`missing-secrets-${provider.id}`}>
              <span className="text-muted-foreground">{t('Secrets mancanti:', 'Secrets pendientes:')} </span>
              {provider.requiredSecrets.map((secret) => <code className="mr-1 rounded bg-muted px-1" key={secret}>{secret}</code>)}
              <span className="block text-muted-foreground">{t('Aggiungili alle variabili d’ambiente del server (.env o pannello dell’hosting); i valori non sono mostrati in questa pagina.', 'Añádelos a las variables de entorno del servidor (.env o panel del hosting); esta página no muestra sus valores.')}</span>
            </div>}
            {(provider.id === 'email' || provider.id === 'outlook_calendar') && provider.requiredSecrets.length > 0 && <MicrosoftOAuthSetupNotice
              missingSecrets={provider.requiredSecrets}
              testId={`microsoft-oauth-setup-${provider.id}`}
            />}
            {oauthStartError?.providerId === provider.id && ((oauthStartError.code === 'INTEGRATION_NOT_CONFIGURED' || oauthStartError.code === 'MICROSOFT_REDIRECT_URI_MISMATCH') && (provider.id === 'email' || provider.id === 'outlook_calendar')
              ? <MicrosoftOAuthSetupNotice
                  missingSecrets={oauthStartError.code === 'MICROSOFT_REDIRECT_URI_MISMATCH' ? ['MS_REDIRECT_URI'] : provider.requiredSecrets}
                  testId="microsoft-oauth-start-error"
                />
              : <p className="mt-2 text-xs text-destructive" role="alert" data-testid="oauth-start-error">
                {errorMessage(oauthStartError.code)}
              </p>)}
            {provider.callbackUri && <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground">{t('Permessi e configurazione', 'Permisos y configuración')}</summary>
              <p className="mt-2 text-muted-foreground">{t('URI di callback da registrare nel portale del provider:', 'URI de callback que debes registrar en el portal del proveedor:')} <code className="break-all">{provider.callbackUri}</code></p>
              <div className="mt-2 flex flex-wrap gap-1">{provider.scopes.map((scope) => <code key={scope} className="rounded border border-border px-1.5 py-1 text-[10px]">{scope}</code>)}</div>
              {!!provider.grantedScopes.length && <div className="mt-2">
                <p className="mb-1 text-muted-foreground">{t('Permessi concessi effettivamente', 'Permisos concedidos')}</p>
                <div className="flex flex-wrap gap-1">{provider.grantedScopes.map((scope) => <code key={scope} className="rounded border border-primary/30 px-1.5 py-1 text-[10px]">{scope}</code>)}</div>
              </div>}
              {!!provider.features.length && <ul className="mt-2 list-disc pl-4 text-muted-foreground">{provider.features.map((item) => <li key={item}>{detailLabel(item)}</li>)}</ul>}
              {!!provider.limitations.length && <ul className="mt-2 list-disc pl-4 text-muted-foreground">{provider.limitations.map((item) => <li key={item}>{detailLabel(item)}</li>)}</ul>}
            </details>}
            {!provider.callbackUri && (provider.scopes.length > 0 || provider.features.length > 0 || provider.limitations.length > 0) && <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted-foreground">{t('Dettagli', 'Detalles')}</summary>
              <div className="mt-2 flex flex-wrap gap-1">{provider.scopes.map((scope) => <code key={scope} className="rounded border border-border px-1.5 py-1 text-[10px]">{scope}</code>)}</div>
              {!!provider.features.length && <ul className="mt-2 list-disc pl-4 text-muted-foreground">{provider.features.map((item) => <li key={item}>{detailLabel(item)}</li>)}</ul>}
              {!!provider.limitations.length && <ul className="mt-2 list-disc pl-4 text-muted-foreground">{provider.limitations.map((item) => <li key={item}>{detailLabel(item)}</li>)}</ul>}
            </details>}
            {provider.lastError && <details className={`mt-2 text-xs ${provider.status === 'connected' ? 'text-muted-foreground' : 'text-destructive'}`}>
              <summary className="cursor-pointer">{provider.status === 'connected'
                ? t('Ultimo codice errore, recuperato', 'Último código de error, recuperado')
                : errorMessage(provider.lastError, provider.lastErrorContext)} · {t('Dettaglio tecnico', 'Detalle técnico')}</summary>
              <code className="mt-1 block">{provider.lastError}</code>
            </details>}
            {provider.id === 'email' && provider.lastError && provider.lastErrorAt && <p
              className={`mt-2 text-xs ${provider.status === 'connected' ? 'text-muted-foreground' : 'text-destructive'}`}
              role={provider.status === 'connected' ? 'status' : 'alert'}
              data-testid="integration-email-last-error"
            >
              {provider.status === 'connected'
                ? t('Ultimo errore, poi recuperato:', 'Último error, recuperado después:')
                : t('Ultimo errore:', 'Último error:')} {errorMessage(provider.lastError, provider.lastErrorContext)} · {new Date(provider.lastErrorAt).toLocaleString(locale)}
            </p>}
            {provider.id === 'email' && provider.retryAfterAt && new Date(provider.retryAfterAt).getTime() > Date.now() &&
              <p className="mt-1 text-[10px] text-muted-foreground" data-testid="integration-email-retry-after">
                {t('Nuovo tentativo dopo:', 'Siguiente intento después de:')} {new Date(provider.retryAfterAt).toLocaleString(locale)}
              </p>}
          </div>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {oauthId && !connected && isMicrosoftProvider && requiresSecret && <Button
              size="sm"
              variant="outline"
              disabled
              data-testid={`button-connect-${provider.id}`}
            >{provider.id === 'email' ? t('Configura Outlook', 'Configurar Outlook') : t('Configura Calendar', 'Configurar Calendar')}</Button>}
            {oauthId && !connected && isMicrosoftProvider && !requiresSecret && <Button
              asChild
              size="sm"
              variant="outline"
              data-testid={`button-connect-${provider.id}`}
            >
              <a
                href={`/api/integration-hub/${oauthId}/oauth/authorize`}
                target="_blank"
                rel="noopener noreferrer"
                aria-busy={navigatingProviderId === provider.id}
                onClick={(event) => {
                  if (oauthClickGuard.current || busy) {
                    event.preventDefault();
                    return;
                  }
                  beginMicrosoftOAuthNavigation(provider.id);
                }}
              >{navigatingProviderId === provider.id
                ? t('Apertura scheda…', 'Abriendo pestaña…')
                : provider.revocable ? t('Riconnetti', 'Reconectar') : t('Connetti', 'Conectar')}</a>
            </Button>}
            {oauthLaunchNoticeProviderId === provider.id && <p className="w-full text-xs text-muted-foreground sm:text-right" role="status" data-testid={`oauth-new-tab-notice-${provider.id}`}>
              {t(
                'Microsoft si apre in una nuova scheda. Se non compare, consenti l’apertura di schede e fai clic di nuovo; eventuali errori o annullamenti sono mostrati in Connessioni.',
                'Microsoft se abre en una pestaña nueva. Si no aparece, permite abrir pestañas y vuelve a hacer clic; los errores o cancelaciones se muestran en Conexiones.',
              )}
            </p>}
            {provider.id === 'whatsapp' && <WhatsAppEmbeddedSignupButton onConnected={onRefresh} />}
            {oauthId && !connected && !isMicrosoftProvider && <Button
              size="sm"
              variant="outline"
              disabled={busy || requiresSecret}
              onClick={() => { setOauthStartError(null); start.mutate(oauthId); }}
              data-testid={`button-connect-${provider.id}`}
            >{start.isPending && start.variables === oauthId
              ? t('Apertura autorizzazione…', 'Abriendo autorización…')
              : provider.revocable ? t('Riconnetti', 'Reconectar') : t('Connetti', 'Conectar')}</Button>}
            {oauthId && (connected || provider.status === 'configured') && <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => test.mutate(oauthId)}
              data-testid={`button-test-${provider.id}`}
            >{provider.status === 'configured' ? t('Verifica permessi', 'Verificar permisos') : t('Testa', 'Probar')}</Button>}
            {canSyncEmail && <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => syncEmail.mutate()}
              data-testid="button-sync-outlook-email"
            >{syncEmail.isPending ? t('Lettura email…', 'Leyendo correo…') : t('Sincronizza email', 'Sincronizar correo')}</Button>}
            {provider.revocable && canConnect && <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                const confirmation = provider.id === 'email' || provider.id === 'outlook_calendar'
                  ? t('Scollegare Microsoft? Email e Calendario verranno disconnessi insieme; i dati CRM restano invariati.', '¿Desconectar Microsoft? Email y Calendar se desconectarán juntos; los datos del CRM no cambiarán.')
                  : t('Scollegare questo provider e rimuovere i token salvati? I dati CRM restano invariati.', '¿Desconectar este proveedor y eliminar los tokens guardados? Los datos del CRM no cambian.');
                if (window.confirm(confirmation)) {
                  disconnect.mutate(provider.id);
                }
              }}
              data-testid={`button-disconnect-${provider.id}`}
            >{t('Disconnetti', 'Desconectar')}</Button>}
          </div>
          {provider.id === 'outlook_calendar' && <OutlookCalendarControls provider={provider} />}
        </article>;
      })}
    </div>
    <details className="mt-3 rounded-md border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{t('Registro integrazioni', 'Registro de integraciones')}</summary>
      {audit.isLoading ? <p className="mt-2 text-xs text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p>
        : audit.isError ? <p className="mt-2 text-xs text-destructive">{t('Registro non disponibile.', 'Registro no disponible.')}</p>
          : !audit.data?.length ? <p className="mt-2 text-xs text-muted-foreground">{t('Nessuna attività registrata.', 'Sin actividad registrada.')}</p>
            : <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
              {audit.data.map((entry) => <li key={entry.id} className="flex flex-wrap justify-between gap-2 border-b border-border/60 py-1">
                <span>{providerName(entry.provider)} · {entry.action} · {entry.status}</span>
                <time className="text-muted-foreground">{new Date(entry.createdAt).toLocaleString(locale)}</time>
              </li>)}
            </ul>}
    </details>
  </>;
}
