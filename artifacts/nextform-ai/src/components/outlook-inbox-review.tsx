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

export function outlookErrorMessage(code: string, t: (it: string, es: string) => string) {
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
    return t('È attivo un limite temporaneo. Attendi un minuto prima di riprovare.', 'Hay un límite temporal activo. Espera un minuto antes de volver a intentarlo.');
  }
  return t('La lettura Outlook non è riuscita. Riprova o riconnetti l’account.', 'No se pudo leer Outlook. Reintenta o vuelve a conectar la cuenta.');
}

function oauthErrorCode(error: unknown) {
  const data = (error as { data?: { error?: unknown } })?.data;
  return typeof data?.error === 'string' && /^[A-Z0-9_]{2,80}$/.test(data.error)
    ? data.error : 'OAUTH_START_FAILED';
}

function oauthErrorMessage(code: string, t: (it: string, es: string) => string) {
  if (code === 'INTEGRATION_NOT_CONFIGURED') {
    return t('Configurazione Microsoft OAuth mancante o non valida. Segui i requisiti indicati sotto.', 'Falta la configuración de Microsoft OAuth o no es válida. Sigue los requisitos indicados abajo.');
  }
  if (code === 'OAUTH_TOP_LEVEL_NAVIGATION_BLOCKED') {
    return t('La navigazione Microsoft non è partita. Riprova da questa pagina o da Connessioni.', 'No se inició la navegación a Microsoft. Vuelve a intentarlo desde esta página o desde Conexiones.');
  }
  return t('Microsoft non ha avviato l’autorizzazione. Riprova o controlla la configurazione in Connessioni.', 'Microsoft no inició la autorización. Vuelve a intentarlo o revisa la configuración en Conexiones.');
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
  const [syncResult, setSyncResult] = useState<{ scanned: number; previewsCreated: number; duplicates: number } | null>(null);
  const [connectError, setConnectError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const oauthNavigationStarted = useRef(false);
  const oauthNavigationTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (oauthNavigationTimer.current !== null) window.clearTimeout(oauthNavigationTimer.current);
  }, []);

  const runsQuery = useQuery({
    queryKey: ['integration-automations'],
    queryFn: () => getIntegrationAutomations(),
    enabled: signedIn,
  });
  const strategyQuery = useQuery({
    queryKey: getListAcquisitionStrategiesQueryKey(),
    queryFn: () => listAcquisitionStrategies(),
    enabled: signedIn,
    staleTime: 30_000,
  });
  const sync = useMutation({
    mutationFn: () => syncOutlookInboxPreviews(),
    onSuccess: async (result) => {
      setSyncError('');
      setSyncResult(result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['integration-automations'] }),
        queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() }),
      ]);
    },
    onError: async (error) => {
      setSyncResult(null);
      setSyncError(errorCode(error));
      await queryClient.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() });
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
  const missingConfiguration = provider?.status === 'not_configured' || !!provider?.requiredSecrets.length;
  const configurationRequired = missingConfiguration
    || connectError === 'INTEGRATION_NOT_CONFIGURED'
    || connectError === 'MICROSOFT_REDIRECT_URI_MISMATCH';
  const currentError = syncError || actionError?.code || provider?.lastError || '';
  const visibleError = currentError ? outlookErrorMessage(currentError, t) : '';
  const pendingCount = candidates.filter((run) => run.status === 'awaiting_confirmation').length;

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
    setConnectError('');
    if (!provider || loadingProvider || providerError || configurationRequired) {
      onConnect();
    }
  };
  const beginOAuthNavigation = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (oauthNavigationStarted.current || connecting) {
      event.preventDefault();
      return;
    }
    oauthNavigationStarted.current = true;
    setConnectError('');
    setConnecting(true);
    oauthNavigationTimer.current = window.setTimeout(() => {
      oauthNavigationStarted.current = false;
      setConnecting(false);
      setConnectError('OAUTH_TOP_LEVEL_NAVIGATION_BLOCKED');
    }, 8_000);
  };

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
          {t(
            'Lettura manuale della posta in arrivo. Nessuna email viene inviata, modificata o eliminata; i lead si creano solo dopo la tua conferma.',
            'Lectura manual de la bandeja de entrada. No se envían, modifican ni eliminan correos; los leads solo se crean tras tu confirmación.',
          )}
        </p>
      </div>
      {connected
        ? <Button size="sm" variant="outline" onClick={() => { setSyncError(''); setSyncResult(null); sync.mutate(); }}
          disabled={sync.isPending} data-testid="button-sync-outlook-inbox">
          {sync.isPending ? t('Lettura email…', 'Leyendo correo…') : t('Leggi email in arrivo', 'Leer correo recibido')}
        </Button>
        : configurationRequired || providerError || !provider
          ? <Button size="sm" variant="outline" onClick={beginConnection}
            disabled={loadingProvider}
            data-testid="button-connect-outlook-inbox">
            {configurationRequired ? t('Configura Outlook', 'Configurar Outlook') : t('Apri Connessioni', 'Abrir Conexiones')}
          </Button>
          : <Button asChild size="sm" variant="outline" data-testid="button-connect-outlook-inbox">
            <a
              href="/api/integration-hub/email/oauth/authorize"
              target="_top"
              rel="noreferrer"
              aria-busy={connecting}
              onClick={beginOAuthNavigation}
            >{connecting ? t('Apertura autorizzazione…', 'Abriendo autorización…') : t('Connetti Outlook', 'Conectar Outlook')}</a>
          </Button>}
    </div>
    {configurationRequired && <MicrosoftOAuthSetupNotice
      missingSecrets={connectError === 'MICROSOFT_REDIRECT_URI_MISMATCH' ? ['MS_REDIRECT_URI'] : provider?.requiredSecrets ?? []}
      testId="microsoft-oauth-setup-inbox"
    />}
    {connectError && connectError !== 'INTEGRATION_NOT_CONFIGURED' && connectError !== 'MICROSOFT_REDIRECT_URI_MISMATCH' && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="outlook-oauth-start-error">
      {oauthErrorMessage(connectError, t)}
    </p>}
    {providerError && <div className="mt-3 flex items-center justify-between gap-2 rounded border border-destructive/30 px-3 py-2 text-xs text-destructive" role="alert">
      <span>{t('Stato Outlook non disponibile.', 'Estado de Outlook no disponible.')}</span>
      <Button size="sm" variant="outline" onClick={onRetryProvider}>{t('Riprova', 'Reintentar')}</Button>
    </div>}
    {provider?.lastSync && <p className="mt-2 text-[10px] text-muted-foreground">{t('Ultima lettura confermata:', 'Última lectura confirmada:')} {new Date(provider.lastSync).toLocaleString(locale)}</p>}
    {syncError && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-outlook-sync-error">{visibleError}</p>}
    {syncResult && <p className="mt-2 text-xs text-primary" role="status" data-testid="text-outlook-sync-result">
      {t(
        `Controllo confermato: ${syncResult.scanned} email lette, ${syncResult.previewsCreated} anteprime nuove, ${syncResult.duplicates} già viste.`,
        `Lectura confirmada: ${syncResult.scanned} correos, ${syncResult.previewsCreated} vistas previas nuevas, ${syncResult.duplicates} ya vistos.`,
      )}
    </p>}
    {runsQuery.isLoading ? <p className="mt-3 text-xs text-muted-foreground">{t('Caricamento anteprime…', 'Cargando vistas previas…')}</p>
      : runsQuery.isError ? <div className="mt-3 flex items-center justify-between gap-2 text-xs text-destructive" role="alert">
        <span>{t('Anteprime Outlook non disponibili.', 'Vistas previas de Outlook no disponibles.')}</span>
        <Button size="sm" variant="outline" onClick={() => runsQuery.refetch()}>{t('Riprova', 'Reintentar')}</Button>
      </div>
        : candidates.length === 0 ? <p className="mt-3 text-xs text-muted-foreground" data-testid="outlook-empty-candidates">
          {connected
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
