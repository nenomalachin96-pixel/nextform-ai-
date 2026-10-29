import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, LoaderCircle, Plug, RefreshCw } from 'lucide-react';
import {
  getGetSettingsQueryKey, getGetIntegrationHubQueryKey, useGetIntegrationHub, useGetOpenClawHealth, useGetSettings,
  revokeIntegration, useTestConnection, useUpdateSettings,
} from '@workspace/api-client-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorBlock, Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg, errStatus } from '@/lib/records';
import { useInvalidateSettings, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { SocialConnectionsPanel } from '@/components/social-connections-panel';

const openAiTestErrorCodes = new Set([
  'OPENAI_NOT_CONFIGURED', 'OPENAI_CREDENTIALS', 'OPENAI_ACCESS_DENIED',
  'OPENAI_QUOTA_INSUFFICIENT', 'OPENAI_RATE_LIMIT', 'OPENAI_MODEL_UNAVAILABLE',
  'OPENAI_REQUEST_REJECTED', 'OPENAI_UNAVAILABLE', 'OPENAI_PROVIDER_ERROR', 'OPENAI_INVALID_RESPONSE',
  'OPENAI_EMPTY_RESPONSE', 'OPENAI_TRUNCATED', 'OPENAI_REFUSAL', 'OPENAI_OUTPUT_TRUNCATED', 'OPENAI_OUTPUT_REFUSED',
  'OPENAI_RESPONSE_FORMAT', 'OPENAI_USAGE_MISSING', 'AI_TIMEOUT',
  'LOCAL_RATE_LIMIT', 'AI_REQUEST_FAILED',
]);

function safeOpenAiTestErrorCode(error: unknown) {
  if (!error || typeof error !== 'object') return 'AI_REQUEST_FAILED';
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return 'AI_REQUEST_FAILED';
  const code = (data as { error?: unknown }).error;
  return typeof code === 'string' && openAiTestErrorCodes.has(code) ? code : 'AI_REQUEST_FAILED';
}

export default function Connections() {
  const { t, locale } = useI18n();
  const providerName = (id: string) => ({
    email: 'Email',
    instagram: 'Instagram',
    tiktok: 'TikTok',
    outlook_calendar: 'Outlook Calendar',
    google_calendar: 'Google Calendar',
    whatsapp: 'WhatsApp',
    api_webhook: 'API/Webhook',
    openai: 'OpenAI',
    openclaw: 'OpenClaw',
  }[id] ?? id.replaceAll('_', ' '));
  const isLeadProvider = (id: string) => ['email', 'instagram', 'tiktok'].includes(id);
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const revokeInstagram = useMutation({
    mutationFn: () => revokeIntegration('instagram'),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: getGetIntegrationHubQueryKey() });
      toast({ title: t('Credenziale rimossa da NEXTFORM AI', 'Credencial eliminada de NEXTFORM AI'), description: t('Per revocare anche l’accesso Meta, fallo dalle impostazioni del provider.', 'Para revocar también el acceso de Meta, hazlo desde los ajustes del proveedor.') });
    },
    onError: () => toast({ title: t('Impossibile rimuovere il collegamento', 'No se pudo eliminar la conexión'), variant: 'destructive' }),
  });
  const refresh = useInvalidateSettings();
  const q = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const hub = useGetIntegrationHub({ query: { enabled: signedIn, queryKey: getGetIntegrationHubQueryKey() } });
  const openClaw = useGetOpenClawHealth({
    query: { enabled: signedIn, refetchOnWindowFocus: false, staleTime: 30_000 },
  });
  const upd = useUpdateSettings();
  const test = useTestConnection();
  const [model, setModel] = useState('');
  const [max, setMax] = useState('');
  const [err, setErr] = useState('');
  const [result, setResult] = useState<{ ok: boolean; testedAt: string; errorCode?: string } | null>(null);
  const init = useRef(false);
  useEffect(() => { if (q.data && !init.current) { init.current = true; setModel(q.data.model); setMax(String(q.data.maxTokens)); } }, [q.data]);
  const s = q.data;
  const status = !s?.configured ? 'missing'
    : s.lastTest.startsWith('ok:') ? 'success'
    : s.lastTest.startsWith('error:') ? 'failed'
    : 'untested';
  const statusText = status === 'missing' ? t('Chiave non configurata', 'Clave no configurada')
    : status === 'success' ? t('Test riuscito', 'Prueba correcta')
    : status === 'failed' ? t('Test fallito', 'Prueba fallida')
    : t('Chiave presente · non testata', 'Clave presente · sin probar');
  const lastTestErrorText = s?.lastTestError === 'OPENAI_CREDENTIALS'
    ? t('OpenAI ha rifiutato la chiave (401). Sostituisci OPENAI_API_KEY nei Secrets con una chiave API valida.', 'OpenAI rechazó la clave (401). Sustituye OPENAI_API_KEY en Secrets por una clave API válida.')
    : s?.lastTestError === 'OPENAI_ACCESS_DENIED'
      ? t('OpenAI ha negato l’accesso API. Verifica i permessi del progetto.', 'OpenAI denegó el acceso a la API. Revisa los permisos del proyecto.')
    : s?.lastTestError === 'OPENAI_QUOTA_INSUFFICIENT'
      ? t('Quota API insufficiente. Verifica budget o quota dell’account OpenAI API.', 'Cuota de API insuficiente. Revisa el presupuesto o la cuota de la cuenta OpenAI API.')
    : s?.lastTestError === 'OPENAI_RATE_LIMIT' || s?.lastTestError === 'OPENAI_QUOTA_OR_RATE'
      ? t('Limite temporaneo di richieste OpenAI raggiunto. Riprova più tardi.', 'Se alcanzó el límite temporal de solicitudes de OpenAI. Inténtalo más tarde.')
      : s?.lastTestError === 'OPENAI_MODEL_UNAVAILABLE'
        ? t('Il modello selezionato non è disponibile per questa chiave o progetto.', 'El modelo seleccionado no está disponible para esta clave o proyecto.')
        : s?.lastTestError === 'OPENAI_REQUEST_REJECTED' || s?.lastTestError === 'OPENAI_MODEL_OR_REQUEST'
          ? t('OpenAI ha rifiutato la richiesta. Verifica modello e parametri.', 'OpenAI rechazó la solicitud. Revisa el modelo y los parámetros.')
          : s?.lastTestError === 'OPENAI_TRUNCATED' || s?.lastTestError === 'OPENAI_OUTPUT_TRUNCATED'
           ? t('Risposta interrotta dal limite di token. Il test usa ora un budget più ampio; riprova.', 'Respuesta truncada por el límite de tokens. La prueba ahora usa un presupuesto mayor; inténtalo de nuevo.')
            : s?.lastTestError === 'OPENAI_REFUSAL' || s?.lastTestError === 'OPENAI_OUTPUT_REFUSED'
             ? t('OpenAI ha rifiutato la richiesta di test.', 'OpenAI rechazó la solicitud de prueba.')
                : s?.lastTestError === 'OPENAI_RESPONSE_FORMAT' || s?.lastTestError === 'OPENAI_INVALID_RESPONSE'
               ? t('OpenAI ha restituito un formato di risposta non riconosciuto.', 'OpenAI devolvió un formato de respuesta no reconocido.')
               : s?.lastTestError === 'OPENAI_EMPTY_RESPONSE'
                 ? t('OpenAI ha completato la richiesta senza testo utilizzabile.', 'OpenAI completó la solicitud sin texto utilizable.')
        : s?.lastTestError === 'AI_TIMEOUT'
          ? t('Timeout durante il test.', 'Se agotó el tiempo de espera de la prueba.')
         : s?.lastTestError === 'OPENAI_PROVIDER_ERROR' || s?.lastTestError === 'OPENAI_UNAVAILABLE'
            ? t('OpenAI non disponibile.', 'OpenAI no está disponible.')
            : s?.lastTestError === 'OPENAI_INVALID_RESPONSE' || s?.lastTestError === 'OPENAI_USAGE_MISSING'
              ? t('OpenAI ha restituito una risposta non valida.', 'OpenAI devolvió una respuesta no válida.')
            : s?.lastTestError
              ? t('Test non riuscito per un errore di connessione.', 'La prueba falló por un error de conexión.')
              : '';

  const save = () => {
    const n = Number(max);
    if (!model.trim()) { setErr(t('Il modello è obbligatorio.', 'El modelo es obligatorio.')); return; }
    if (!Number.isInteger(n) || n < 128 || n > 4096) { setErr(t('maxTokens deve essere un intero tra 128 e 4096.', 'maxTokens debe ser un entero entre 128 y 4096.')); return; }
    if (!s) return;
    setErr('');
    upd.mutate({ data: { language: s.language, model: model.trim(), maxTokens: n, maxMonthlyTokens: s.maxMonthlyTokens } }, {
      onSuccess: (d) => { qc.setQueryData(getGetSettingsQueryKey(), d); toast({ title: t('Configurazione salvata', 'Configuración guardada') }); },
      onError: (e) => setErr(errMsg(e)),
    });
  };
  const runTest = () => {
    if (!s?.configured || test.isPending) return;
    setResult(null);
    test.mutate(undefined, {
      onSuccess: (r) => {
        setResult({ ok: true, testedAt: r.testedAt });
        refresh();
      },
      onError: (e) => {
        setResult({
          ok: false,
          testedAt: new Date().toISOString(),
          errorCode: errStatus(e) === 503 ? 'OPENAI_NOT_CONFIGURED' : safeOpenAiTestErrorCode(e),
        });
        refresh();
      },
    });
  };

  return (
    <div>
      <PageHeader kicker={t('Provider AI', 'Proveedor de IA')} title={t('Connessioni', 'Conexiones')} desc={t('Stato OpenAI, gateway OpenClaw e consumo OpenAI registrato dal server.', 'Estado de OpenAI, gateway OpenClaw y consumo de OpenAI registrado por el servidor.')} />
      <section className="panel mb-5 p-5" data-testid="panel-integration-hub">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="kicker mb-1">{t('Visibilità e budget', 'Visibilidad y presupuesto')}</div>
            <h2 className="text-lg font-semibold">{t('Integration Hub', 'Integration Hub')}</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t('Stato effettivo delle integrazioni restituito dal server. Gli scope non collegati sono permessi previsti, non autorizzazioni attive.', 'Estado real de las integraciones devuelto por el servidor. Los alcances no conectados son permisos previstos, no autorizaciones activas.')}</p>
          </div>
          {q.data && <div className="rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-right">
            <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{t('Allowance mensile AI', 'Límite mensual de IA')}</div>
            <div className="font-mono text-xl text-primary" data-testid="text-monthly-allowance">{Math.max(0, Number(q.data.maxMonthlyTokens) - Number(q.data.usedTokens)).toLocaleString(locale)}</div>
            <div className="text-[11px] text-muted-foreground">{t('token residui disponibili', 'tokens restantes disponibles')}</div>
            <div className="mt-1 font-mono text-[10px] text-muted-foreground">{Number(q.data.usedTokens).toLocaleString(locale)} / {Number(q.data.maxMonthlyTokens).toLocaleString(locale)} {t('usati / limite · nessun costo stimato', 'usados / límite · sin costes estimados')}</div>
          </div>}
        </div>
        {hub.isLoading ? <div className="mt-4 space-y-2" aria-label={t('Caricamento integrazioni', 'Cargando integraciones')}><div className="h-10 animate-pulse rounded bg-muted/60" /><div className="h-10 animate-pulse rounded bg-muted/60" /></div>
          : hub.isError ? <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive" role="alert">
            <span>{t('Integration Hub non disponibile.', 'Integration Hub no disponible.')}</span><Button size="sm" variant="outline" onClick={() => hub.refetch()}>{t('Riprova', 'Reintentar')}</Button>
          </div>
          : !hub.data?.providers.length ? <p className="mt-4 rounded-md border border-border p-4 text-sm text-muted-foreground">{t('Nessuna integrazione registrata.', 'No hay integraciones registradas.')}</p>
            : <div className="mt-4 divide-y divide-border rounded-md border border-border">
              {hub.data.providers.map((provider) => {
                const statusLabel = provider.status === 'connected' ? t('Collegato', 'Conectado') : provider.status === 'configured' ? t('Configurato, non testato', 'Configurado, sin probar') : provider.status === 'error' ? t('Errore', 'Error') : provider.status === 'available' ? t('Disponibile', 'Disponible') : t('Non collegato', 'No conectado');
                const active = provider.status === 'connected';
                return <article key={provider.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(120px,1fr)_auto] sm:items-start" data-testid={`integration-${provider.id}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{providerName(provider.id)}</span>
                      <span className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${active ? 'border-primary/30 text-primary' : provider.status === 'error' ? 'border-destructive/30 text-destructive' : 'border-border text-muted-foreground'}`} data-testid={`status-integration-${provider.id}`}>{statusLabel}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{t('Autenticazione', 'Autenticación')}: <span className="font-mono">{provider.authMethod === 'oauth' ? 'OAuth' : provider.authMethod}</span>{isLeadProvider(provider.id) && provider.status !== 'connected' && <> · {t('OAuth previsto', 'OAuth previsto')}</>}{provider.lastSync ? <> · {t('Ultimo sync provider', 'Última sincronización del proveedor')}: {new Date(provider.lastSync).toLocaleString(locale)}</> : isLeadProvider(provider.id) && <> · {t('Nessun sync registrato', 'Sin sincronización registrada')}</>}</div>
                    {isLeadProvider(provider.id) && <div className="mt-1 text-xs text-muted-foreground">{t('Importazione automatica lead: non attiva', 'Importación automática de leads: inactiva')}</div>}
                    {!!provider.scopes.length && <div className="mt-2 flex flex-wrap gap-1.5">{provider.scopes.map((scope) => <span key={scope} className="rounded border border-border bg-muted/30 px-2 py-1 font-mono text-[10px] text-muted-foreground">{scope}</span>)}</div>}
                    {provider.lastError && <p className="mt-2 text-xs text-destructive" role="status">{provider.lastError}</p>}
                  </div>
                  {active && provider.revocable && provider.id === 'instagram' ?
                    <div className="flex flex-col items-start gap-1 sm:items-end">
                      <Button size="sm" variant="outline" disabled={revokeInstagram.isPending} onClick={() => {
                        if (window.confirm(t('Rimuovere da NEXTFORM AI la credenziale Instagram? I dati e le metriche restano salvati. Per revocare anche l’accesso Meta, usa le impostazioni del provider.', '¿Eliminar de NEXTFORM AI la credencial de Instagram? Los datos y métricas se conservarán. Para revocar también el acceso de Meta, usa los ajustes del proveedor.'))) revokeInstagram.mutate();
                      }}>
                        {revokeInstagram.isPending ? t('Rimozione…', 'Eliminando…') : t('Rimuovi collegamento locale', 'Eliminar vínculo local')}
                      </Button>
                      <span className="text-[10px] text-muted-foreground">{t('Non revoca il token su Meta.', 'No revoca el token en Meta.')}</span>
                    </div>
                    : <span className="text-[11px] text-muted-foreground">{!active ? t('Nessun accesso attivo', 'Sin acceso activo') : ''}</span>}
                </article>;
              })}
            </div>}
      </section>
      {q.isLoading ? <LoadingRows /> : q.isError || !s ? <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} /> : (
        <div className="grid gap-5 lg:grid-cols-2 rise">
          <section className="panel p-5">
            <div className="mb-4 flex items-center gap-3">
              <Plug className="h-5 w-5 text-primary" />
              <div className="font-semibold">OpenAI</div>
              <span className={'ml-auto flex items-center gap-1.5 font-mono text-xs ' + (status === 'success' ? 'text-primary' : status === 'failed' ? 'text-destructive' : 'text-muted-foreground')} data-testid="status-openai">
                {status === 'success' ? <CheckCircle2 className="h-4 w-4" /> : <CircleDashed className="h-4 w-4" />}
                {statusText}
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Modello', 'Modelo')}><Input value={model} onChange={(e) => setModel(e.target.value)} data-testid="input-model" /></Field>
              <Field label={t('Token massimi (128-4096)', 'Tokens máximos (128-4096)')}><Input type="number" value={max} onChange={(e) => setMax(e.target.value)} data-testid="input-maxTokens" /></Field>
            </div>
            {err && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={save} disabled={upd.isPending} data-testid="button-save-connection">{upd.isPending ? t('Salvataggio...', 'Guardando...') : t('Salva', 'Guardar')}</Button>
              <Button variant="outline" onClick={runTest} disabled={!s.configured || test.isPending} data-testid="button-test-connection">{test.isPending ? t('Test in corso...', 'Probando...') : t('Testa connessione', 'Probar conexión')}</Button>
            </div>
            {!s.configured && <p className="mt-2 text-xs text-muted-foreground">{t('Il test OpenAI resta disattivato finché la chiave non è configurata.', 'La prueba de OpenAI permanece desactivada hasta que se configure la clave.')}</p>}
            {s.providerMode === 'development_mock' && <p className="mt-2 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" data-testid="text-mock-provider">{t('Fallback simulato di sviluppo attivo: non è una connessione OpenAI e non invia richieste esterne.', 'Respaldo simulado de desarrollo activo: no es una conexión OpenAI ni envía solicitudes externas.')}</p>}
            {result && <p className={'mt-3 rounded-md border p-3 text-sm ' + (result.ok ? 'border-primary/30' : 'border-destructive/40 text-destructive')} role="status" data-testid="text-test-result">
              {result.ok ? t('Test OpenAI riuscito', 'Prueba de OpenAI correcta') : t('Test OpenAI fallito', 'Prueba de OpenAI fallida')}
              {' · '}{new Date(result.testedAt).toLocaleString(locale)}
              {result.errorCode && <> · {t('codice', 'código')}: <span className="font-mono">{result.errorCode}</span></>}
            </p>}
            <div className="mt-4 font-mono text-xs text-muted-foreground" data-testid="text-last-test">
              {t('Ultimo test: ', 'Última prueba: ')}
              {s.lastTest === 'never' ? t('mai', 'nunca') : s.lastTest.startsWith('ok:') || s.lastTest.startsWith('error:')
                ? `${s.lastTest.startsWith('ok:') ? t('riuscito', 'correcto') : t('non riuscito', 'fallido')} · ${new Date(s.lastTest.slice(s.lastTest.indexOf(':') + 1)).toLocaleString(locale)}`
                : t('stato non disponibile', 'estado no disponible')}
               {status === 'failed' && lastTestErrorText && <span className="block text-destructive" data-testid="text-last-test-error">
                 {lastTestErrorText}
                 {s.lastTestError && <> · {t('codice', 'código')}: <span className="font-mono">{s.lastTestError}</span></>}
               </span>}
            </div>
          </section>
          <section className="space-y-5">
            <div className="panel p-5">
              <div className="kicker mb-3">{t('Utilizzo registrato', 'Uso registrado')}</div>
              <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border">
                {[[t('Richieste', 'Solicitudes'), s.requests, 'requests'], [t('Token input', 'Tokens de entrada'), s.inputTokens, 'input'], [t('Token output', 'Tokens de salida'), s.outputTokens, 'output']].map(([l, v, id]) => (
                  <div key={String(id)} className="bg-card p-3"><dt className="text-[11px] text-muted-foreground">{l}</dt><dd className="font-mono text-2xl text-primary" data-testid={'text-usage-' + id}>{Number(v).toLocaleString(locale)}</dd></div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">{t('Solo conteggi reali. Nessun costo o saldo stimato.', 'Solo recuentos reales. Sin costes ni saldo estimados.')}</p>
            </div>
            <div className="panel p-5 text-sm leading-relaxed text-muted-foreground" data-testid="panel-setup">
              <div className="kicker mb-2">{t('Configurazione opzionale', 'Configuración opcional')}</div>
              <p>{t('L\'AI è facoltativa. Nell\'editor Replit apri Strumenti (Tools) → Secrets → New Secret. Inserisci OPENAI_API_KEY come nome e la tua chiave come valore esclusivamente nel campo protetto di Replit. Non incollarla in questa app, in chat o nei log.', 'La IA es opcional. En el editor de Replit abre Herramientas (Tools) → Secrets → New Secret. Introduce OPENAI_API_KEY como nombre y tu clave como valor únicamente en el campo protegido de Replit. No la pegues en esta app, en el chat ni en los registros.')}</p>
              <p className="mt-2">{t('Dopo il salvataggio, arresta e riavvia il workflow API Server, poi ricarica Connessioni. Lo stato indica se la chiave è presente; solo «Testa connessione» ne verifica il funzionamento con una richiesta reale. Nessun test viene eseguito automaticamente.', 'Tras guardar, detén y reinicia el workflow API Server y recarga Conexiones. El estado indica si la clave está presente; solo «Probar conexión» comprueba su funcionamiento con una solicitud real. No se ejecuta ninguna prueba automáticamente.')}</p>
              <p className="mt-2">{t('Un abbonamento ChatGPT non include l\'accesso API. I test possono generare costi addebitati dal provider.', 'Una suscripción a ChatGPT no incluye acceso a la API. Las pruebas pueden generar cargos del proveedor.')}</p>
              <p className="mt-2">{t('Altri provider sono solo un\'estensione futura: nessuna connessione attiva.', 'Otros proveedores son solo una extensión futura: ninguna conexión activa.')}</p>
            </div>
          </section>
        </div>
      )}
      <section className="panel mt-5 p-5" data-testid="panel-openclaw-connection">
        <div className="mb-4 flex items-center gap-3">
          <Plug className="h-5 w-5 text-primary" />
          <div>
            <div className="font-semibold">{t('Gateway OpenClaw', 'Pasarela OpenClaw')}</div>
            <div className="text-xs text-muted-foreground">{t('Adapter separato. Nessun fallback automatico su OpenAI.', 'Adaptador separado. Sin respaldo automático con OpenAI.')}</div>
          </div>
          <span className={'ml-auto flex items-center gap-1.5 font-mono text-xs ' + (
            openClaw.data?.status === 'reachable' ? 'text-primary' :
              openClaw.data?.status === 'unreachable' ? 'text-destructive' : 'text-muted-foreground'
          )} data-testid="status-openclaw">
            {openClaw.isFetching ? <LoaderCircle className="h-4 w-4 animate-spin" /> :
              openClaw.data?.status === 'reachable' ? <CheckCircle2 className="h-4 w-4" /> :
                <CircleDashed className="h-4 w-4" />}
            {openClaw.isLoading ? t('Verifica in corso', 'Comprobando') :
              openClaw.data?.status === 'reachable' ? t('Gateway raggiungibile', 'Gateway accesible') :
                openClaw.data?.status === 'unreachable'
                  ? t('Gateway non configurato/raggiungibile', 'Gateway no configurado/accesible')
                  : t('Gateway non configurato', 'Gateway no configurado')}
          </span>
        </div>
        {openClaw.isError && <p className="mb-3 text-sm text-destructive" role="alert">{t('Impossibile verificare il Gateway.', 'No se pudo comprobar el Gateway.')}</p>}
        {openClaw.data?.missingSecrets.length ? (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-xs">
            <p className="font-medium">{t('Aggiungi in Replit → Tools → Secrets:', 'Añade en Replit → Tools → Secrets:')}</p>
            <ul className="mt-1 list-inside list-disc font-mono text-muted-foreground">
              {openClaw.data.missingSecrets.map((name) => <li key={name}>{name}</li>)}
            </ul>
          </div>
        ) : null}
        <p className="mt-3 text-xs text-muted-foreground">
          {t('OPENCLAW_GATEWAY_URL deve essere un URL HTTPS raggiungibile da Replit; OPENCLAW_GATEWAY_TOKEN resta solo nei Secrets. Un indirizzo 127.0.0.1/WSL non è raggiungibile da Replit. Non viene creato alcun tunnel.', 'OPENCLAW_GATEWAY_URL debe ser una URL HTTPS accesible desde Replit; OPENCLAW_GATEWAY_TOKEN permanece solo en Secrets. Una dirección 127.0.0.1/WSL no es accesible desde Replit. No se crea ningún túnel.')}
        </p>
        {openClaw.data?.errorCode && <p className="mt-2 font-mono text-xs text-destructive" data-testid="text-openclaw-error">{openClaw.data.errorCode}</p>}
        {openClaw.data?.checkedAt && <p className="mt-2 text-[10px] text-muted-foreground">{t('Ultimo controllo:', 'Última comprobación:')} {new Date(openClaw.data.checkedAt).toLocaleString(locale)}</p>}
        <Button className="mt-3" variant="outline" size="sm" onClick={() => openClaw.refetch()} disabled={openClaw.isFetching} data-testid="button-test-openclaw">
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />{openClaw.isFetching ? t('Verifica in corso...', 'Comprobando...') : t('Verifica Gateway', 'Comprobar Gateway')}
        </Button>
      </section>
      <div className="mt-5"><SocialConnectionsPanel /></div>
      <section className="panel mt-5 p-5" data-testid="panel-outlook-status">
        <div className="font-semibold">Outlook</div>
        <p className="mt-1 text-xs text-muted-foreground">{t('Non collegato. Nessun accesso o sincronizzazione Outlook è attivo.', 'No conectado. No hay acceso ni sincronización de Outlook activos.')}</p>
      </section>
    </div>
  );
}
