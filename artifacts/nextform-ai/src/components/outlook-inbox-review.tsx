import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  confirmIntegrationAutomationRun,
  getIntegrationAutomations,
  getListAcquisitionStrategiesQueryKey,
  getListLeadInboxQueryKey,
  getGetIntegrationHubQueryKey,
  listAcquisitionStrategies,
  retryIntegrationAutomationRun,
  syncOutlookInboxPreviews,
  type IntegrationProvider,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { MicrosoftOAuthSetupNotice } from '@/components/microsoft-oauth-setup-notice';

function errorCode(error: unknown) {
  const data = (error as { data?: { error?: unknown } })?.data;
  return typeof data?.error === 'string' && /^[A-Z0-9_]{2,80}$/.test(data.error)
    ? data.error : 'OUTLOOK_REQUEST_FAILED';
}

export function outlookErrorMessage(
  code: string,
  t: (it: string, es: string) => string,
  context?: string | null,
) {
  if (code === 'INTEGRATION_NOT_CONNECTED' || code === 'INTEGRATION_NOT_CONFIGURED') {
    return t('Outlook non è collegato. Apri Connessioni per completare il collegamento.', 'Outlook no está conectado. Abre Conexiones para completar el vínculo.');
  }
  if (code === 'OUTLOOK_PERMISSION_REQUIRED') {
    return t('Manca il permesso Mail.Read. Riconnetti Outlook concedendo solo la lettura della posta.', 'Falta el permiso Mail.Read. Vuelve a conectar Outlook concediendo solo lectura del correo.');
  }
  if (code === 'OUTLOOK_TOKEN_REJECTED' || code === 'INTEGRATION_TOKEN_EXPIRED') {
    return t('La connessione Outlook è scaduta. Riconnetti l’account e riprova.', 'La conexión de Outlook ha caducado. Vuelve a conectar la cuenta e inténtalo de nuevo.');
  }
  if (code === 'OUTLOOK_SYNC_RATE_LIMIT') {
    return t('È attivo un limite temporaneo. Rispetta l’attesa indicata prima di riprovare.', 'Hay un límite temporal activo. Respeta la espera indicada antes de reintentar.');
  }
  if (code === 'OUTLOOK_SYNC_IN_PROGRESS') {
    return t('La sincronizzazione è già in corso. Attendi il completamento.', 'La sincronización ya está en curso. Espera a que termine.');
  }
  if (code === 'OUTLOOK_LOCAL_CURSOR_CORRUPT') {
    return t('Il cursore locale era danneggiato: è stato reimpostato e la lettura riparte senza eliminare i candidati già registrati.', 'El cursor local estaba dañado: se restableció y la lectura se reanuda sin eliminar los candidatos existentes.');
  }
  if (code === 'OUTLOOK_GRAPH_DELTA_LINK_EXPIRED' || code === 'OUTLOOK_GRAPH_DELTA_LINK_INVALID') {
    return t('Il collegamento incrementale Microsoft è scaduto o non valido: è stato reimpostato senza richiedere una nuova autorizzazione.', 'El enlace incremental de Microsoft caducó o no es válido: se restableció sin pedir una nueva autorización.');
  }
  if (code === 'OUTLOOK_DELTA_RECOVERY_FAILED') {
    if (context === 'OUTLOOK_GRAPH_DELTA_LINK_EXPIRED' || context === 'OUTLOOK_GRAPH_DELTA_LINK_INVALID') {
      return t('Il collegamento incrementale Microsoft era scaduto o non valido e la ripartenza non è riuscita. Puoi riprovare dopo l’attesa indicata; non serve riconnettere per questo errore.', 'El enlace incremental de Microsoft había caducado o no era válido y no se pudo reanudar. Puedes reintentar tras la espera indicada; este error no requiere reconectar.');
    }
    if (context === 'OUTLOOK_LOCAL_CURSOR_CORRUPT') {
      return t('Il cursore locale era danneggiato e la ripartenza non è riuscita. Puoi riprovare dopo l’attesa indicata; i candidati esistenti sono conservati.', 'El cursor local estaba dañado y no se pudo reanudar. Puedes reintentar tras la espera indicada; se conservan los candidatos existentes.');
    }
    return t('La ripartenza della sincronizzazione non è riuscita. Puoi riprovare dopo l’attesa indicata; non serve riconnettere solo per questo errore.', 'No se pudo reanudar la sincronización. Puedes reintentar tras la espera indicada; este error por sí solo no requiere reconectar.');
  }
  if (code === 'OUTLOOK_SYNC_BACKOFF') {
    return t('Il nuovo tentativo è in attesa dell’intervallo di recupero.', 'El siguiente intento espera el intervalo de recuperación.');
  }
  if (code === 'OUTLOOK_REFRESH_UNAVAILABLE') {
    return t('Microsoft non è temporaneamente raggiungibile per rinnovare l’accesso. Attendi prima di riprovare.', 'Microsoft no está disponible temporalmente para renovar el acceso. Espera antes de reintentar.');
  }
  return t('La lettura Outlook non è riuscita. Verifica lo stato e riprova dopo l’attesa indicata.', 'No se pudo leer Outlook. Comprueba el estado y reintenta tras la espera indicada.');
}

export function OutlookInboxReview({
  provider,
  loadingProvider,
  providerError,
  onRetryProvider,
  signedIn,
  onConnect,
  onOpenLead,
}: {
  provider?: IntegrationProvider;
  loadingProvider: boolean;
  providerError: boolean;
  onRetryProvider: () => void;
  signedIn: boolean;
  onConnect: () => void;
  onOpenLead: (leadId: string) => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [strategyByRun, setStrategyByRun] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<{ runId: string; code: string } | null>(null);
  const [syncError, setSyncError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [localAvailableAt, setLocalAvailableAt] = useState(0);
  const [checkingSyncState, setCheckingSyncState] = useState(false);
  const syncClickGuard = useRef(false);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [syncResult, setSyncResult] = useState<{
    syncedAt: string;
    scanned: number;
    previewsCreated: number;
    candidatesCreated: number;
    duplicates: number;
    excluded: number;
    pendingCandidates: number;
    pagesProcessed: number;
    hasMore: boolean;
    cursorRecovery: 'none' | 'graph_expired' | 'graph_invalid' | 'local_corrupt';
  } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [oauthLaunchNotice, setOauthLaunchNotice] = useState(false);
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

  const runsQuery = useQuery({
    queryKey: ['integration-automations'],
    queryFn: () => getIntegrationAutomations(),
    enabled: signedIn,
    refetchInterval: signedIn ? 60_000 : false,
  });
  useEffect(() => {
    if (!signedIn) return;
    const timer = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [signedIn, queryClient]);
  const strategyQuery = useQuery({
    queryKey: getListAcquisitionStrategiesQueryKey(),
    queryFn: () => listAcquisitionStrategies(),
    enabled: signedIn,
    staleTime: 30_000,
  });
  const sync = useMutation({
    mutationFn: () => syncOutlookInboxPreviews(),
    onSuccess: (result) => {
      setSyncError('');
      setSyncResult(result);
      setLocalAvailableAt(Date.parse(result.syncedAt) + 60_000);
      syncClickGuard.current = false;
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
        queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() }),
      ]);
    },
    onError: (error) => {
      setSyncResult(null);
      setSyncError(errorCode(error));
      setCheckingSyncState(true);
      void queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() }).finally(() => {
        setCheckingSyncState(false);
        syncClickGuard.current = false;
      });
    },
  });
  const approve = useMutation({
    mutationFn: ({ runId, acquisitionStrategyId }: { runId: string; acquisitionStrategyId?: string }) =>
      confirmIntegrationAutomationRun(runId, {
        confirmed: true,
        ...(acquisitionStrategyId ? { acquisitionStrategyId } : {}),
      }),
    onSuccess: async (result, variables) => {
      setActionError(null);
      setSelected((current) => {
        const next = new Set(current);
        next.delete(variables.runId);
        return next;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
        queryClient.invalidateQueries({ queryKey: getListLeadInboxQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() }),
      ]);
      if (result.resultRecordId) onOpenLead(result.resultRecordId);
    },
    onError: async (error, variables) => {
      setActionError({ runId: variables.runId, code: errorCode(error) });
      await queryClient.invalidateQueries({ queryKey: ['integration-automations'] });
    },
  });
  const retry = useMutation({
    mutationFn: (runId: string) => retryIntegrationAutomationRun(runId),
    onSuccess: async () => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ['integration-automations'] });
    },
    onError: async (error, runId) => {
      setActionError({ runId, code: errorCode(error) });
    },
  });

  const candidates = useMemo(() => (runsQuery.data?.runs ?? []).filter((run) =>
    run.provider === 'email' && run.ruleId === 'email_request_to_lead' &&
    (run.status === 'awaiting_confirmation' || run.status === 'failed'),
  ), [runsQuery.data?.runs]);
  const connected = provider?.status === 'connected';
  const canRetrySync = provider?.status === 'error' && provider.revocable &&
    provider.grantedScopes.includes('Mail.Read');
  const canSync = !loadingProvider && !providerError && (connected || canRetrySync ||
    (provider?.status === 'configured' && provider.revocable && provider.grantedScopes.includes('Mail.Read')));
  const blockedUntil = Math.max(localAvailableAt,
    Date.parse(provider?.manualSyncAvailableAt ?? '') || 0,
    Date.parse(provider?.retryAfterAt ?? '') || 0,
    Date.parse(provider?.syncInProgressUntil ?? '') || 0);
  const waiting = blockedUntil > now;
  const missingConfiguration = provider?.status === 'not_configured' || !!provider?.requiredSecrets.length;
  const configurationRequired = missingConfiguration;
  const currentError = syncError || actionError?.code ||
    (provider?.status === 'connected' ? '' : provider?.lastError ?? '');
  const visibleError = currentError ? outlookErrorMessage(currentError, t) : '';
  const pendingCount = provider?.pendingCandidates ?? candidates.filter((run) => run.status === 'awaiting_confirmation').length;

  const toggleSelected = (runId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  };
  const approveRun = (runId: string) => {
    if (!selected.has(runId) || approve.isPending) return;
    approve.mutate({
      runId,
      ...(strategyByRun[runId] ? { acquisitionStrategyId: strategyByRun[runId] } : {}),
    });
  };
  const beginConnection = () => {
    if (!provider || loadingProvider || providerError || configurationRequired) {
      onConnect();
    }
  };
  const beginOAuthNavigation = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (oauthClickGuard.current) {
      event.preventDefault();
      return;
    }
    oauthClickGuard.current = true;
    setConnecting(true);
    setOauthLaunchNotice(true);
    if (oauthClickGuardTimer.current !== null) window.clearTimeout(oauthClickGuardTimer.current);
    oauthClickGuardTimer.current = window.setTimeout(() => {
      oauthClickGuard.current = false;
      setConnecting(false);
    }, 700);
  };
  const cursorRecoveryLabel = syncResult?.cursorRecovery === 'graph_expired'
    ? t('deltaLink Graph ripristinato', 'deltaLink de Graph restablecido')
    : syncResult?.cursorRecovery === 'graph_invalid'
      ? t('link Graph ripristinato', 'enlace de Graph restablecido')
      : syncResult?.cursorRecovery === 'local_corrupt'
        ? t('cursore locale ripristinato', 'cursor local restablecido')
        : '';

  return <section className="panel mb-4 p-4" data-testid="outlook-inbox-review">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">{t('Richieste email Outlook', 'Solicitudes de correo de Outlook')}</h2>
          <span className="rounded-sm border border-border px-2 py-0.5 text-[10px] text-muted-foreground" data-testid="status-outlook-inbox">
            {loadingProvider ? t('Verifica stato…', 'Comprobando estado…')
              : connected ? t('Collegato', 'Conectado')
                : missingConfiguration ? t('Configurazione mancante', 'Falta configuración')
                  : provider?.status === 'error' ? t('Errore connessione', 'Error de conexión')
                    : t('Da collegare', 'Por conectar')}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {loadingProvider
            ? t('Verifica della connessione Outlook…', 'Comprobando la conexión de Outlook…')
            : providerError ? t('Stato Outlook non disponibile. Riprova la verifica.', 'Estado de Outlook no disponible. Reintenta la comprobación.')
            : canSync
              ? provider?.automaticSyncEnabled
                ? t('Sincronizzazione automatica ogni 5 minuti e lettura manuale. I lead richiedono conferma.', 'Sincronización automática cada 5 minutos y lectura manual. Los leads requieren confirmación.')
                : provider?.automaticSyncEnabled === false
                  ? t('Lettura manuale disponibile. Sincronizzazione automatica disattivata sul server. I lead richiedono conferma.', 'Lectura manual disponible. Sincronización automática desactivada en el servidor. Los leads requieren confirmación.')
                  : t('Lettura manuale disponibile. Stato della sincronizzazione automatica non disponibile. I lead richiedono conferma.', 'Lectura manual disponible. Estado de sincronización automática no disponible. Los leads requieren confirmación.')
              : t('Collega Outlook per leggere le anteprime email. Nessun lead viene creato senza conferma.', 'Conecta Outlook para leer las vistas previas. No se crea ningún lead sin confirmación.')}
        </p>
      </div>
      {canSync
        ? <Button size="sm" variant="outline" onClick={() => {
          if (syncClickGuard.current || waiting || sync.isPending) return;
          syncClickGuard.current = true;
          setSyncError(''); setSyncResult(null); sync.mutate();
        }}
          disabled={sync.isPending || waiting || checkingSyncState} data-testid="button-sync-outlook-inbox">
          {sync.isPending ? t('Lettura email…', 'Leyendo correo…') : t('Sincronizza email', 'Sincronizar correo')}
        </Button>
        : loadingProvider || configurationRequired || providerError || !provider
          ? <Button size="sm" variant="outline" onClick={beginConnection}
            disabled={loadingProvider}
            data-testid="button-connect-outlook-inbox">
            {loadingProvider ? t('Verifica stato…', 'Comprobando estado…') : configurationRequired ? t('Configura Outlook', 'Configurar Outlook') : t('Apri Connessioni', 'Abrir Conexiones')}
          </Button>
          : <Button asChild size="sm" variant="outline" data-testid="button-connect-outlook-inbox">
            <a
              href="/api/integration-hub/email/oauth/authorize"
              target="_blank"
              rel="noopener noreferrer"
              aria-busy={connecting}
              onClick={beginOAuthNavigation}
            >{connecting ? t('Apertura scheda…', 'Abriendo pestaña…') : t('Connetti Outlook', 'Conectar Outlook')}</a>
          </Button>}
    </div>
    {configurationRequired && <MicrosoftOAuthSetupNotice
      missingSecrets={provider?.requiredSecrets ?? []}
      testId="microsoft-oauth-setup-inbox"
    />}
    {oauthLaunchNotice && <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="outlook-oauth-new-tab-notice">
      {t(
        'Microsoft si apre in una nuova scheda. Se non compare, consenti l’apertura di schede e fai clic di nuovo; eventuali errori o annullamenti sono mostrati in Connessioni.',
        'Microsoft se abre en una pestaña nueva. Si no aparece, permite abrir pestañas y vuelve a hacer clic; los errores o cancelaciones se muestran en Conexiones.',
      )}
    </p>}
    {providerError && <div className="mt-3 flex items-center justify-between gap-2 rounded border border-destructive/30 px-3 py-2 text-xs text-destructive" role="alert">
      <span>{t('Stato Outlook non disponibile.', 'Estado de Outlook no disponible.')}</span>
      <Button size="sm" variant="outline" onClick={onRetryProvider}>{t('Riprova', 'Reintentar')}</Button>
    </div>}
    {provider?.lastSync && <p className="mt-2 text-[10px] text-muted-foreground" data-testid="outlook-last-success">
      {t('Ultimo successo:', 'Último éxito:')} {new Date(provider.lastSync).toLocaleString(locale)}
    </p>}
    {provider?.lastAttemptAt && (provider.status !== 'connected' || !provider.lastSync ||
      new Date(provider.lastAttemptAt).getTime() > new Date(provider.lastSync).getTime()) &&
      <p className="mt-1 text-[10px] text-muted-foreground" data-testid="outlook-last-attempt">
        {t('Ultimo tentativo:', 'Último intento:')} {new Date(provider.lastAttemptAt).toLocaleString(locale)}
      </p>}
    {provider?.lastError && provider.lastErrorAt && provider.status !== 'connected' && (!syncResult || Date.parse(provider.lastErrorAt) > Date.parse(syncResult.syncedAt)) && <p
      className="mt-2 text-xs text-destructive" role="alert" data-testid="outlook-last-error">
      {t('Ultimo errore:', 'Último error:')} {outlookErrorMessage(provider.lastError, t, provider.lastErrorContext)} · {new Date(provider.lastErrorAt).toLocaleString(locale)}
    </p>}
    {!sync.isPending && (runsQuery.isFetching || checkingSyncState) && <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="outlook-refreshing">
      {t('Aggiornamento elenco…', 'Actualizando lista…')}
    </p>}
    {waiting && <p className="mt-1 text-xs text-muted-foreground" role="status" data-testid="outlook-cooldown">
      {t('Prossima lettura disponibile tra', 'Próxima lectura disponible en')} {Math.ceil((blockedUntil - now) / 1000)} s
    </p>}
    {provider?.retryAfterAt && new Date(provider.retryAfterAt).getTime() > Date.now() &&
      <p className="mt-1 text-[10px] text-muted-foreground" data-testid="outlook-retry-after">
        {t('Nuovo tentativo non prima di:', 'Siguiente intento a partir de:')} {new Date(provider.retryAfterAt).toLocaleString(locale)}
      </p>}
    {canSync && <p className="mt-1 text-[10px] text-muted-foreground" data-testid="outlook-pending-candidate-count">
      {t(`${pendingCount} candidati email in attesa di revisione`, `${pendingCount} candidatos de correo pendientes de revisión`)}
    </p>}
    {syncError && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-outlook-sync-error">{visibleError}</p>}
    {syncResult && <p className="mt-2 text-xs text-primary" role="status" data-testid="text-outlook-sync-result">
      {t(
        `${syncResult.scanned} email controllate · ${syncResult.candidatesCreated} candidati · ${syncResult.duplicates} già viste · ${syncResult.excluded} escluse · ${syncResult.pendingCandidates} in revisione${syncResult.hasMore ? ' · continua al prossimo ciclo' : ''}`,
        `${syncResult.scanned} correos revisados · ${syncResult.candidatesCreated} candidatos · ${syncResult.duplicates} repetidos · ${syncResult.excluded} excluidos · ${syncResult.pendingCandidates} pendientes${syncResult.hasMore ? ' · continuará en el siguiente ciclo' : ''}`,
      )}{cursorRecoveryLabel && <> · {cursorRecoveryLabel}</>}
    </p>}
    {runsQuery.isLoading ? <p className="mt-3 text-xs text-muted-foreground">{t('Caricamento anteprime…', 'Cargando vistas previas…')}</p>
      : runsQuery.isError ? <div className="mt-3 flex items-center justify-between gap-2 text-xs text-destructive" role="alert">
        <span>{t('Anteprime Outlook non disponibili.', 'Vistas previas de Outlook no disponibles.')}</span>
        <Button size="sm" variant="outline" onClick={() => runsQuery.refetch()}>{t('Riprova', 'Reintentar')}</Button>
      </div>
        : candidates.length === 0 ? <p className="mt-3 text-xs text-muted-foreground" data-testid="outlook-empty-candidates">
          {canSync
            ? t('Nessuna richiesta in attesa di revisione.', 'No hay solicitudes pendientes de revisión.')
            : t('Collega Outlook per visualizzare le richieste in arrivo.', 'Conecta Outlook para ver las solicitudes recibidas.')}
        </p>
          : <div className="mt-3 space-y-2">
            <div className="text-xs text-muted-foreground">{t(`${pendingCount} email in attesa di revisione`, `${pendingCount} correos pendientes de revisión`)}</div>
            {candidates.map((run) => {
              const preview = run.preview;
              const selectedRun = selected.has(run.id);
              const failed = run.status === 'failed';
              const name = typeof preview.name === 'string' ? preview.name : '';
              const email = typeof preview.email === 'string' ? preview.email : '';
              const subject = typeof preview.subject === 'string' ? preview.subject : '';
              const message = typeof preview.message === 'string' ? preview.message : '';
              const classification = preview.classification && typeof preview.classification === 'object'
                ? preview.classification as Record<string, unknown> : null;
              const strategyId = strategyByRun[run.id] ?? '';
              const messageReference = run.messageReference;
              return <article key={run.id} className="rounded-md border border-border p-3" data-testid={`outlook-candidate-${run.id}`}>
                <div className="flex items-start gap-2">
                  {!failed && <input type="checkbox" checked={selectedRun} onChange={() => toggleSelected(run.id)}
                    aria-label={t(`Seleziona email da ${name || email}`, `Seleccionar correo de ${name || email}`)}
                    data-testid={`checkbox-outlook-candidate-${run.id}`} />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{name || email || t('Mittente non disponibile', 'Remitente no disponible')}</p>
                        {email && <p className="break-all text-xs text-muted-foreground">{email}</p>}
                      </div>
                      <time className="text-[10px] text-muted-foreground">{new Date(run.receivedAt).toLocaleString(locale)}</time>
                    </div>
                    {subject && <p className="mt-2 text-xs font-medium">{subject}</p>}
                    {message && <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 text-xs">{message}</p>}
                    {classification?.method === 'local_rules' && classification.reason === 'commercial_request' && (
                        <p className="mt-1 text-[10px] text-primary">
                          {t('Candidato rilevato con regole locali; nessun contenuto è stato inviato a servizi IA.', 'Candidato detectado con reglas locales; no se envió contenido a servicios de IA.')}
                        </p>
                      )}
                    {messageReference && <p className="mt-1 truncate text-[10px] text-muted-foreground" title={messageReference}>
                      {t('Riferimento messaggio:', 'Referencia del mensaje:')} <code>{messageReference}</code>
                    </p>}
                    {failed && <p className="mt-2 text-xs text-destructive">{outlookErrorMessage(run.lastError ?? 'OUTLOOK_REQUEST_FAILED', t)}</p>}
                    {!failed && <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <label className="grid gap-1 text-xs">
                        <span>{t('Strategia collegata (facoltativa)', 'Estrategia vinculada (opcional)')}</span>
                        <select className="h-9 min-w-0 rounded border border-border bg-background px-2"
                          value={strategyId}
                          onChange={(event) => setStrategyByRun((current) => ({ ...current, [run.id]: event.target.value }))}
                          aria-label={t('Strategia di acquisizione per questa email', 'Estrategia de captación para este correo')}
                          data-testid={`select-outlook-strategy-${run.id}`}>
                          <option value="">{t('Nessuna strategia', 'Sin estrategia')}</option>
                          {(strategyQuery.data ?? []).map((strategy) => <option key={strategy.id} value={strategy.id}>{strategy.title}</option>)}
                        </select>
                      </label>
                      <Button size="sm" onClick={() => approveRun(run.id)}
                        disabled={!selectedRun || approve.isPending} data-testid={`button-approve-outlook-${run.id}`}>
                        {approve.isPending && approve.variables?.runId === run.id
                          ? t('Salvataggio…', 'Guardando…')
                          : t('Approva e crea lead', 'Aprobar y crear lead')}
                      </Button>
                    </div>}
                    {failed && <Button size="sm" variant="outline" className="mt-2"
                      onClick={() => retry.mutate(run.id)} disabled={retry.isPending}
                      data-testid={`button-retry-outlook-${run.id}`}>
                      {retry.isPending && retry.variables === run.id ? t('Ripristino…', 'Reactivando…') : t('Riprova', 'Reintentar')}
                    </Button>}
                    {actionError?.runId === run.id && <p className="mt-2 text-xs text-destructive" role="alert">{outlookErrorMessage(actionError.code, t)}</p>}
                  </div>
                </div>
              </article>;
            })}
          </div>}
    {strategyQuery.isError && <p className="mt-2 text-xs text-destructive" role="alert">{t('Strategie non disponibili; puoi procedere senza collegarne una.', 'Estrategias no disponibles; puedes continuar sin vincular una.')}</p>}
  </section>;
}
