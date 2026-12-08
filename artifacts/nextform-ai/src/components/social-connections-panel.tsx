import { useQueryClient } from '@tanstack/react-query';
import { Activity, Instagram, LoaderCircle, RefreshCw } from 'lucide-react';
import {
  getListSocialConnectionsQueryKey, useListSocialConnections, useStartInstagramOAuth,
  useSyncSocialConnection, type SocialConnectionState,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingRows } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';
import { InstagramProfileSearch } from '@/components/instagram-profile-search';

const PLATFORMS = ['instagram', 'tiktok'] as const;

function stateText(connection: SocialConnectionState | undefined, platform: string, t: (it: string, es?: string) => string) {
  if (platform === 'tiktok') return t('Non collegato', 'No conectado');
  if (connection?.status === 'not_configured') return t('Da configurare', 'Pendiente de configuración');
  if (connection?.status === 'connecting') return t('Collegamento in corso', 'Conexión en curso');
  if (connection?.status === 'connected') return t('Collegato', 'Conectado');
  if (connection?.status === 'error') return t('Errore', 'Error');
  return t('Da collegare', 'Pendiente de conexión');
}

export function SocialConnectionsPanel() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const query = useListSocialConnections({
    query: { enabled: signedIn, queryKey: getListSocialConnectionsQueryKey() },
  });
  const sync = useSyncSocialConnection();
  const oauth = useStartInstagramOAuth();
  const [instagram, tiktok] = PLATFORMS.map((platform) =>
    query.data?.find((connection) => connection.platform === platform));
  const callbackUri = typeof window === 'undefined'
    ? '/api/social/instagram/oauth/callback'
    : `${window.location.origin}/api/social/instagram/oauth/callback`;

  const runSync = (platform: typeof PLATFORMS[number]) => {
    sync.mutate({ platform }, {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getListSocialConnectionsQueryKey() }),
    });
  };
  const startOAuth = () => oauth.mutate(undefined, {
    onSuccess: (result) => window.location.assign(result.authorizationUrl),
  });

  return (
    <details className="panel p-5" data-testid="panel-social-connections">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3">
        <Activity className="h-5 w-5 text-primary" />
        <span className="font-semibold">{t('Connessioni Social', 'Conexiones sociales')}</span>
        <span className="ml-auto text-right text-xs text-muted-foreground" data-testid="summary-social-status">
          {query.isLoading ? t('Verifica…', 'Comprobando…') : query.isError ? t('Non disponibile', 'No disponible') : `${stateText(instagram, 'instagram', t)} · ${stateText(tiktok, 'tiktok', t)}`}
        </span>
      </summary>
      <div className="mt-4">
        <p className="mb-4 text-xs text-muted-foreground">{t('Profili e metriche solo da provider reali.', 'Perfiles y métricas solo de proveedores reales.')}</p>
      {query.isLoading ? <LoadingRows /> : query.isError ? (
        <ErrorBlock onRetry={() => query.refetch()} message={errMsg(query.error)} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            { platform: 'instagram' as const, label: 'Instagram', icon: Instagram, connection: instagram },
            { platform: 'tiktok' as const, label: 'TikTok', icon: Activity, connection: tiktok },
          ]).map(({ platform, label, icon: Icon, connection }) => {
            const connected = connection?.status === 'connected';
            const isInstagram = platform === 'instagram';
            const missing = isInstagram ? connection?.missingSecrets ?? [] : [];
            const canConnect = isInstagram && missing.length === 0 &&
              (connection?.status === 'not_connected' || connection?.status === 'error');
            return (
              <article key={platform} className="rounded-md border border-border bg-card/70 p-4" data-testid={'social-connection-' + platform}>
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 text-primary" />
                  <span className="font-medium">{label}</span>
                  <span className={'ml-auto font-mono text-[10px] uppercase tracking-wide ' + (connected ? 'text-primary' : 'text-muted-foreground')}
                    data-testid={'social-status-' + platform}>
                    {stateText(connection, platform, t)}
                  </span>
                </div>
                {connection?.provider && <p className="mt-2 text-xs text-muted-foreground">{t('Provider:', 'Proveedor:')} {connection.provider}</p>}
                {isInstagram && missing.length > 0 && (
                  <div className="mt-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
                    <p className="font-medium">{t('Aggiungi queste variabili d’ambiente al server (.env o pannello dell’hosting):', 'Añade estas variables de entorno al servidor (.env o panel del hosting):')}</p>
                    <ul className="mt-2 list-inside list-disc font-mono text-muted-foreground">
                      {missing.map((name) => <li key={name}>{name}</li>)}
                    </ul>
                    {missing.includes('META_REDIRECT_URI') && (
                      <p className="mt-2 break-all text-muted-foreground">
                        {t('URI di reindirizzamento Meta (Secret):', 'URI de redirección de Meta (Secret):')} <code className="font-mono">META_REDIRECT_URI</code> <span className="font-mono">{callbackUri}</span>
                      </p>
                    )}
                    <p className="mt-2 text-muted-foreground">{t('Non incollare credenziali nell’interfaccia o nei log. Riavvia il workflow API dopo averle salvate.', 'No pegues credenciales en la interfaz ni en los registros. Reinicia el workflow API después de guardarlas.')}</p>
                  </div>
                )}
                {connection?.accounts.length ? connection.accounts.map((account) => (
                  <div key={account.id} className="mt-3 border-t border-border pt-3">
                    <div className="text-sm">{account.accountName}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">{account.accountType ?? t('Tipo non rilevato', 'Tipo no detectado')} · {account.externalAccountId}</div>
                    {account.lastSyncedAt && <div className="mt-1 text-[10px] text-muted-foreground">{t('Ultima sincronizzazione:', 'Última sincronización:')} {new Date(account.lastSyncedAt).toLocaleString(locale)}</div>}
                    {Object.keys(account.metrics).length > 0 && (
                      <dl className="mt-2 grid grid-cols-2 gap-2">
                        {Object.entries(account.metrics).map(([name, value]) => (
                          <div key={name} className="rounded border border-border p-2">
                            <dt className="text-[10px] text-muted-foreground">{name}</dt>
                            <dd className="font-mono text-sm">{Number(value).toLocaleString(locale)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {account.tokenExpiresAt && <p className="mt-2 text-[10px] text-muted-foreground">{t('Token valido fino al:', 'Token válido hasta:')} {new Date(account.tokenExpiresAt).toLocaleDateString(locale)}</p>}
                  </div>
                )) : <p className="mt-3 text-xs text-muted-foreground">{isInstagram && connection?.status === 'not_configured'
                  ? t('La connessione resta disattivata finché i Secrets Meta non sono configurati.', 'La conexión permanece desactivada hasta configurar los Secrets de Meta.')
                  : t('Account e metriche non disponibili finché un provider non è collegato.', 'La cuenta y las métricas no están disponibles hasta conectar un proveedor.')}</p>}
                {isInstagram && connection?.lastError && (
                  <p className="mt-2 text-xs text-destructive" role="alert" data-testid="text-instagram-error">
                    {t('Errore Meta:', 'Error de Meta:')} {connection.lastError}
                  </p>
                )}
                <Button className="mt-3 w-full" variant={connected ? 'outline' : 'secondary'} size="sm"
                  disabled={isInstagram ? (!connected && !canConnect || oauth.isPending || sync.isPending) : true}
                  onClick={() => connected ? runSync(platform) : canConnect ? startOAuth() : undefined}
                  data-testid={'button-social-action-' + platform}>
                  {oauth.isPending && isInstagram ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : connected ? <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> : null}
                  {connected
                    ? t('Sincronizza profilo e metriche', 'Sincronizar perfil y métricas')
                    : isInstagram && connection?.status === 'connecting'
                      ? t('Collegamento in corso', 'Conexión en curso')
                      : canConnect
                        ? t('Collega Instagram', 'Conectar Instagram')
                        : stateText(connection, platform, t)}
                </Button>
              </article>
            );
          })}
        </div>
      )}
      {instagram?.status === 'connected' && <InstagramProfileSearch />}
      {sync.isError && <p className="mt-3 text-xs text-destructive" role="alert">{errMsg(sync.error)}</p>}
      {oauth.isError && <p className="mt-3 text-xs text-destructive" role="alert">{errMsg(oauth.error)}</p>}
      </div>
    </details>
  );
}
