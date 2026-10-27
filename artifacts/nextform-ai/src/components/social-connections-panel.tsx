import { useQueryClient } from '@tanstack/react-query';
import { Activity, Instagram, RefreshCw } from 'lucide-react';
import {
  getListSocialConnectionsQueryKey, useListSocialConnections, useSyncSocialConnection,
  type SocialConnectionState,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingRows } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';

const PLATFORMS = ['instagram', 'tiktok'] as const;

export function SocialConnectionsPanel() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const query = useListSocialConnections({
    query: { enabled: signedIn, queryKey: getListSocialConnectionsQueryKey() },
  });
  const sync = useSyncSocialConnection();
  const [instagram, tiktok] = PLATFORMS.map((platform) =>
    query.data?.find((connection) => connection.platform === platform));

  const runSync = (platform: typeof PLATFORMS[number]) => {
    sync.mutate({ platform }, {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getListSocialConnectionsQueryKey() }),
    });
  };

  return (
    <section className="panel p-5" data-testid="panel-social-connections">
      <div className="mb-4 flex items-center gap-3">
        <Activity className="h-5 w-5 text-primary" />
        <div>
          <div className="font-semibold">{t('Connessioni Social', 'Conexiones sociales')}</div>
          <div className="text-xs text-muted-foreground">{t('Nessun profilo o metrica viene simulato.', 'No se simulan perfiles ni métricas.')}</div>
        </div>
      </div>
      {query.isLoading ? <LoadingRows /> : query.isError ? (
        <ErrorBlock onRetry={() => query.refetch()} message={errMsg(query.error)} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            { platform: 'instagram' as const, label: 'Instagram', icon: Instagram, connection: instagram },
            { platform: 'tiktok' as const, label: 'TikTok', icon: Activity, connection: tiktok },
          ]).map(({ platform, label, icon: Icon, connection }) => {
            const connected = connection?.status === 'connected';
            const stateLabel = connection?.status === 'connected'
              ? t('Collegato', 'Conectado')
              : connection?.status === 'provider_unavailable'
                ? t('Provider non disponibile', 'Proveedor no disponible')
                : connection?.status === 'error'
                  ? t('Errore di sincronizzazione', 'Error de sincronización')
                  : t('Da collegare', 'Pendiente de conexión');
            return (
              <article key={platform} className="rounded-md border border-border bg-card/70 p-4" data-testid={'social-connection-' + platform}>
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 text-primary" />
                  <span className="font-medium">{label}</span>
                  <span className={'ml-auto font-mono text-[10px] uppercase tracking-wide ' + (connected ? 'text-primary' : 'text-muted-foreground')}
                    data-testid={'social-status-' + platform}>
                    {stateLabel}
                  </span>
                </div>
                {connection?.provider && <p className="mt-2 text-xs text-muted-foreground">{t('Provider:', 'Proveedor:')} {connection.provider}</p>}
                {connection?.accounts.length ? connection.accounts.map((account) => (
                  <div key={account.id} className="mt-3 border-t border-border pt-3">
                    <div className="text-sm">{account.accountName}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">{account.externalAccountId}</div>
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
                  </div>
                )) : <p className="mt-3 text-xs text-muted-foreground">{t('Account e metriche non disponibili finché un provider non è collegato.', 'La cuenta y las métricas no están disponibles hasta conectar un proveedor.')}</p>}
                <Button className="mt-3 w-full" variant={connected ? 'outline' : 'secondary'} size="sm"
                  disabled={!connected || sync.isPending} onClick={() => runSync(platform)}
                  data-testid={'button-sync-social-' + platform}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  {connected ? t('Sincronizza profilo e metriche', 'Sincronizar perfil y métricas') : t('Da collegare', 'Pendiente de conexión')}
                </Button>
              </article>
            );
          })}
        </div>
      )}
      {sync.isError && <p className="mt-3 text-xs text-destructive" role="alert">{errMsg(sync.error)}</p>}
    </section>
  );
}
