import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, LoaderCircle, Plug, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  getGetSettingsQueryKey, getGetIntegrationHubQueryKey, getGetAiDiagnosticsQueryKey, getListRecordsQueryKey,
  useGetAiDiagnostics, useGetIntegrationHub, useGetOpenClawHealth, useGetSettings, useListRecords,
  revokeIntegration, useRunAiDiagnosticsTest, useTestConnection, useUpdateSettings,
  type AiDiagnosticRun, type AiDiagnosticTestType,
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
const aiDiagnosticErrorCodes = new Set([
  'OPENAI_NOT_CONFIGURED', 'OPENAI_CREDENTIALS', 'OPENAI_ACCESS_DENIED', 'OPENAI_QUOTA_INSUFFICIENT',
  'OPENAI_RATE_LIMIT', 'OPENAI_MODEL_UNAVAILABLE', 'OPENAI_REQUEST_REJECTED', 'OPENAI_PROVIDER_ERROR',
  'OPENAI_INVALID_RESPONSE', 'OPENAI_RESPONSE_FORMAT', 'OPENAI_EMPTY_RESPONSE', 'OPENAI_TRUNCATED',
  'OPENAI_REFUSAL', 'OPENAI_USAGE_MISSING', 'AI_TIMEOUT', 'AI_INPUT_LIMIT', 'AI_MONTHLY_TOKEN_LIMIT',
  'LOCAL_RATE_LIMIT', 'AI_DIAGNOSTIC_RATE_LIMIT', 'AI_OUTPUT_INVALID_JSON', 'AI_OUTPUT_SCHEMA_INVALID',
  'AI_TOOL_NOT_ENABLED', 'AI_TOOL_SIMULATION_INVALID', 'AI_PROVIDER_UNAVAILABLE',
  'AGENT_ACTION_PERMISSION_INVALID', 'AGENT_ACTION_UNAVAILABLE', 'AI_REQUEST_FAILED',
]);

function aiDiagnosticErrorCode(error: unknown) {
  if (!error || typeof error !== 'object') return 'AI_PROVIDER_ERROR';
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return 'AI_PROVIDER_ERROR';
  const code = (data as { error?: unknown }).error;
  return typeof code === 'string' && aiDiagnosticErrorCodes.has(code) ? code : 'AI_PROVIDER_ERROR';
}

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
    openstreetmap: 'OpenStreetMap',
    google_places: 'Google Places',
  }[id] ?? id.replaceAll('_', ' '));
  const authMethodName = (method: string) => method === 'oauth' ? 'OAuth'
    : method === 'public_api' ? t('API pubblica, senza chiave', 'API pública, sin clave')
      : method === 'api_key' ? t('Chiave API', 'Clave API')
        : method;
  const integrationDetail = (providerId: string, detail: string) => {
    if (providerId === 'openstreetmap') {
      if (detail === 'Nominatim geocoding') return t('Geocodifica Nominatim', 'Geocodificación Nominatim');
      if (detail === 'Overpass public business data') return t('Dati pubblici Overpass', 'Datos públicos de Overpass');
      if (detail === 'ODbL attribution required') return t('Attribuzione ODbL richiesta', 'Atribución ODbL obligatoria');
    }
    if (providerId === 'google_places') {
      return t('Chiave Google Places non configurata: non vengono eseguite chiamate.', 'Clave de Google Places no configurada: no se realizan llamadas.');
    }
    return detail;
  };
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
  const agentParams = { kind: 'agent' as const };
  const agents = useListRecords(agentParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(agentParams) },
  });
  const diagnostics = useGetAiDiagnostics({
    query: { enabled: signedIn, queryKey: getGetAiDiagnosticsQueryKey(), refetchOnWindowFocus: false },
  });
  const upd = useUpdateSettings();
  const test = useTestConnection();
  const runDiagnostic = useRunAiDiagnosticsTest();
  const [model, setModel] = useState('');
  const [max, setMax] = useState('');
  const [err, setErr] = useState('');
  const [result, setResult] = useState<{ ok: boolean; testedAt: string; errorCode?: string } | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [selectedDiagnosticType, setSelectedDiagnosticType] = useState<AiDiagnosticTestType>('text');
  const [diagnosticResult, setDiagnosticResult] = useState<AiDiagnosticRun | null>(null);
  const [diagnosticError, setDiagnosticError] = useState('');
  const [quotaNow, setQuotaNow] = useState(Date.now());
  const init = useRef(false);
  useEffect(() => { if (q.data && !init.current) { init.current = true; setModel(q.data.model); setMax(String(q.data.maxTokens)); } }, [q.data]);
  useEffect(() => {
    const timer = window.setInterval(() => setQuotaNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const resetAt = diagnostics.data?.quota.resetAt;
    if (!resetAt) return;
    const delay = Math.max(0, Date.parse(resetAt) - Date.now() + 500);
    const timer = window.setTimeout(() => { void diagnostics.refetch(); }, delay);
    return () => window.clearTimeout(timer);
  }, [diagnostics.data?.quota.resetAt, diagnostics.refetch]);
  useEffect(() => {
    if (!selectedAgentId && agents.data?.length) setSelectedAgentId(agents.data[0].id);
  }, [agents.data, selectedAgentId]);
  const runAiDiagnostic = async (testType: AiDiagnosticTestType) => {
    setSelectedDiagnosticType(testType);
    setDiagnosticError('');
    try {
      const response = await runDiagnostic.mutateAsync({ data: { agentId: selectedAgentId, testType } });
      setDiagnosticResult(response);
      await qc.invalidateQueries({ queryKey: getGetAiDiagnosticsQueryKey() });
      await refresh();
    } catch (error) {
      setDiagnosticError(aiDiagnosticErrorCode(error));
    }
  };
  const s = q.data;
  const diagnosticQuota = diagnostics.data?.quota;
  const resetMinutes = diagnosticQuota?.resetAt
    ? Math.max(0, Math.ceil((Date.parse(diagnosticQuota.resetAt) - quotaNow) / 60_000))
    : null;
  const resetDuration = resetMinutes === null ? null
    : resetMinutes >= 60 ? `${Math.floor(resetMinutes / 60)} h ${resetMinutes % 60} min`
      : `${resetMinutes} min`;
  const quotaResetLabel = resetDuration
    ? t(`Reset tra ${resetDuration}`, `Restablecimiento en ${resetDuration}`)
    : t('Nessun invio OpenAI nell’ultima ora', 'Sin solicitudes enviadas a OpenAI en la última hora');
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

  const diagnosticKeyStatus = diagnosticResult?.keyStatus ?? diagnostics.data?.keyStatus ?? 'present_unverified';
  const diagnosticKeyStatusText = diagnosticKeyStatus === 'not_configured'
    ? t('Chiave non configurata', 'Clave no configurada')
    : diagnosticKeyStatus === 'valid'
      ? t('Chiave valida all’ultimo test', 'Clave válida en la última prueba')
      : diagnosticKeyStatus === 'rejected'
        ? t('Chiave rifiutata', 'Clave rechazada')
        : t('Chiave presente · non verificata', 'Clave presente · sin verificar');
  const diagnosticRuns = diagnosticResult
    ? [diagnosticResult, ...(diagnostics.data?.runs ?? []).filter((run) => run.id !== diagnosticResult.id)]
    : diagnostics.data?.runs ?? [];
  const diagnosticErrorText = (code: string) => {
    const messages: Record<string, [string, string]> = {
      OPENAI_NOT_CONFIGURED: ['Configura OPENAI_API_KEY nei Secrets protetti di Replit.', 'Configura OPENAI_API_KEY en los Secrets protegidos de Replit.'],
      OPENAI_CREDENTIALS: ['OpenAI ha rifiutato la chiave (401). Sostituiscila nei Secrets di Replit.', 'OpenAI rechazó la clave (401). Sustitúyela en los Secrets de Replit.'],
      OPENAI_ACCESS_DENIED: ['Accesso negato dal provider: verifica i permessi API.', 'El proveedor denegó el acceso: revisa los permisos de la API.'],
      OPENAI_QUOTA_INSUFFICIENT: ['Quota o budget API insufficiente.', 'Cuota o presupuesto de API insuficiente.'],
      OPENAI_RATE_LIMIT: ['Limite temporaneo del provider raggiunto; riprova più tardi.', 'Se alcanzó el límite temporal del proveedor; inténtalo más tarde.'],
      AI_DIAGNOSTIC_RATE_LIMIT: ['Raggiunto il limite orario di chiamate OpenAI. Attendi il reset indicato nel pannello.', 'Se alcanzó el límite horario de llamadas a OpenAI. Espera al restablecimiento indicado en el panel.'],
      LOCAL_RATE_LIMIT: ['Limite locale di richieste raggiunto; riprova tra poco.', 'Se alcanzó el límite local de solicitudes; inténtalo más tarde.'],
      OPENAI_MODEL_UNAVAILABLE: ['Il modello non è disponibile per questa chiave o progetto.', 'El modelo no está disponible para esta clave o proyecto.'],
      AI_TIMEOUT: ['La richiesta ha superato il tempo massimo.', 'La solicitud superó el tiempo máximo.'],
      AI_MONTHLY_TOKEN_LIMIT: ['È stato raggiunto il limite token configurato.', 'Se alcanzó el límite de tokens configurado.'],
      AI_TOOL_NOT_ENABLED: ['Attiva almeno un’azione CRM nell’agente. La simulazione non modifica dati.', 'Activa al menos una acción CRM en el agente. La simulación no modifica datos.'],
      AI_TOOL_SIMULATION_INVALID: ['Il provider non ha prodotto una proposta CRM di simulazione valida.', 'El proveedor no generó una propuesta de simulación CRM válida.'],
      AI_PROVIDER_UNAVAILABLE: ['L’agente non ha un provider supportato. In Agenti seleziona OpenAI; il test usa la chiave server e non richiede una connessione separata.', 'El agente no tiene un proveedor compatible. En Agentes, selecciona OpenAI; la prueba usa la clave del servidor y no requiere una conexión independiente.'],
      OPENAI_PROVIDER_ERROR: ['OpenAI ha restituito un errore del provider. Riprova o verifica la connessione.', 'OpenAI devolvió un error del proveedor. Reintenta o comprueba la conexión.'],
      AGENT_ACTION_PERMISSION_INVALID: ['Le autorizzazioni CRM dell’agente non sono valide. Controllale nella sezione Agenti.', 'Los permisos CRM del agente no son válidos. Revísalos en la sección Agentes.'],
      AGENT_ACTION_UNAVAILABLE: ['Una delle azioni CRM configurate non è disponibile.', 'Una de las acciones CRM configuradas no está disponible.'],
      AI_REQUEST_FAILED: ['Il test non è stato completato. Riprova; nessun dettaglio tecnico grezzo è stato esposto.', 'La prueba no se completó. Reintenta; no se expusieron detalles técnicos sin filtrar.'],
      OPENAI_REFUSAL: ['Il provider ha rifiutato la richiesta di test.', 'El proveedor rechazó la solicitud de prueba.'],
      OPENAI_EMPTY_RESPONSE: ['Il provider non ha restituito testo utilizzabile.', 'El proveedor no devolvió texto utilizable.'],
      OPENAI_TRUNCATED: ['La risposta è stata interrotta dal limite token.', 'La respuesta se interrumpió por el límite de tokens.'],
      OPENAI_RESPONSE_FORMAT: ['Il formato della risposta non è stato riconosciuto.', 'No se reconoció el formato de respuesta.'],
      AI_OUTPUT_INVALID_JSON: ['L’output strutturato non è JSON valido.', 'La salida estructurada no es JSON válido.'],
      AI_OUTPUT_SCHEMA_INVALID: ['L’output non rispetta lo schema richiesto.', 'La salida no cumple el esquema solicitado.'],
    };
    const message = messages[code];
    return message ? t(message[0], message[1]) : t('Provider non disponibile o richiesta non completata.', 'Proveedor no disponible o solicitud incompleta.');
  };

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
      <PageHeader kicker={t('Sistema', 'Sistema')} title={t('Connessioni', 'Conexiones')} desc={t('Stato servizi e integrazioni.', 'Estado de servicios e integraciones.')} />
      <section className="mb-5 grid gap-2 sm:grid-cols-3" data-testid="connections-status-summary" aria-label={t('Riepilogo connessioni', 'Resumen de conexiones')}>
        <div className="panel flex min-w-0 items-center justify-between gap-3 p-3">
          <span className="text-xs font-medium">OpenAI</span>
          <span className="truncate text-right text-xs text-muted-foreground" data-testid="summary-openai-status">{q.isLoading ? t('Verifica…', 'Comprobando…') : q.isError || !s ? t('Non disponibile', 'No disponible') : statusText}</span>
        </div>
        <div className="panel flex min-w-0 items-center justify-between gap-3 p-3">
          <span className="text-xs font-medium">{t('Integration Hub', 'Integration Hub')}</span>
          <span className="truncate text-right text-xs text-muted-foreground" data-testid="summary-hub-status">{hub.isLoading ? t('Verifica…', 'Comprobando…') : hub.isError || !hub.data ? t('Non disponibile', 'No disponible') : `${hub.data.providers.filter((provider) => provider.status === 'connected').length}/${hub.data.providers.length} ${t('collegati', 'conectados')}`}</span>
        </div>
        <div className="panel flex min-w-0 items-center justify-between gap-3 p-3">
          <span className="text-xs font-medium">{t('Test motore IA', 'Prueba del motor de IA')}</span>
          <span className="truncate text-right text-xs text-muted-foreground" data-testid="summary-ai-diagnostics-status">{diagnostics.isLoading ? t('Verifica…', 'Comprobando…') : diagnostics.isError ? t('Non disponibile', 'No disponible') : diagnosticKeyStatusText}</span>
        </div>
      </section>
      <details className="panel mb-5 p-5" data-testid="panel-integration-hub">
        <summary className="cursor-pointer font-semibold">{t('Integration Hub', 'Integration Hub')} <span className="ml-2 text-xs font-normal text-muted-foreground">{hub.isLoading ? t('Verifica…', 'Comprobando…') : hub.data ? `${hub.data.providers.filter((provider) => provider.status === 'connected').length} ${t('collegati', 'conectados')}` : t('Stato non disponibile', 'Estado no disponible')}</span></summary>
        <div className="mt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="kicker mb-1">{t('Visibilità e budget', 'Visibilidad y presupuesto')}</div>
            <h2 className="text-lg font-semibold">{t('Integration Hub', 'Integration Hub')}</h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t('Stato effettivo delle connessioni. Le integrazioni non collegate non sono attive.', 'Estado real de las conexiones. Las integraciones no conectadas no están activas.')}</p>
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
                const statusLabel = provider.id === 'openstreetmap' && provider.status === 'error'
                  ? t('Provider non disponibile', 'Proveedor no disponible')
                  : provider.id === 'openstreetmap' && !provider.lastSync
                    ? t('Non verificato', 'Sin verificar')
                  : provider.status === 'connected' ? t('Collegato', 'Conectado') : provider.status === 'configured' ? t('Configurato, non testato', 'Configurado, sin probar') : provider.status === 'error' ? t('Errore', 'Error') : provider.status === 'available' ? t('Disponibile', 'Disponible') : t('Non collegato', 'No conectado');
                const active = provider.status === 'connected';
                return <article key={provider.id} className="grid gap-2 p-3 sm:grid-cols-[minmax(120px,1fr)_auto] sm:items-start" data-testid={`integration-${provider.id}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{providerName(provider.id)}</span>
                      <span className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${active ? 'border-primary/30 text-primary' : provider.status === 'error' ? 'border-destructive/30 text-destructive' : 'border-border text-muted-foreground'}`} data-testid={`status-integration-${provider.id}`}>{statusLabel}</span>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{t('Autenticazione', 'Autenticación')}: <span className="font-mono">{authMethodName(provider.authMethod)}</span>{isLeadProvider(provider.id) && provider.status !== 'connected' && <> · {t('OAuth previsto', 'OAuth previsto')}</>}{provider.lastSync ? <> · {provider.id === 'openstreetmap' ? t('Ultimo controllo', 'Última comprobación') : t('Ultimo sync provider', 'Última sincronización del proveedor')}: {new Date(provider.lastSync).toLocaleString(locale)}</> : provider.id === 'openstreetmap' ? <> · {t('Non ancora verificato', 'Aún sin verificar')}</> : isLeadProvider(provider.id) && <> · {t('Nessun sync registrato', 'Sin sincronización registrada')}</>}</div>
                    {isLeadProvider(provider.id) && <div className="mt-1 text-xs text-muted-foreground">{t('Importazione automatica lead: non attiva', 'Importación automática de leads: inactiva')}</div>}
                    {provider.id === 'openstreetmap' && <p className="mt-1 text-xs text-muted-foreground">{t('Ricerca pubblica avviata manualmente; raggiungibilità verificata a ogni ricerca, copertura variabile, nessun account o chiave.', 'Búsqueda pública iniciada manualmente; disponibilidad comprobada en cada búsqueda, cobertura variable, sin cuenta ni clave.')}</p>}
                    {provider.id === 'google_places' && <p className="mt-1 text-xs text-muted-foreground">{t('Predisposto per il futuro; provider non collegato e nessuna chiamata eseguita.', 'Preparado para el futuro; proveedor sin conectar y sin llamadas realizadas.')}</p>}
                    {!!provider.scopes.length && <details className="mt-2"><summary className="cursor-pointer text-[10px] text-muted-foreground">{t('Dettagli accesso', 'Detalles de acceso')}</summary><div className="mt-2 flex flex-wrap gap-1.5">{provider.scopes.map((scope) => <span key={scope} className="rounded border border-border bg-muted/30 px-2 py-1 text-[10px] text-muted-foreground">{integrationDetail(provider.id, scope)}</span>)}</div></details>}
                    {provider.lastError && (provider.id === 'openstreetmap'
                      ? <div className="mt-2 space-y-1 text-xs" role="status">
                        <p className="text-destructive">{t('Provider non disponibile — riprova dalla schermata Business Scraper.', 'Proveedor no disponible — reintenta desde Business Scraper.')}</p>
                        <details><summary className="cursor-pointer text-muted-foreground">{t('Dettagli tecnici', 'Detalles técnicos')}</summary><code className="mt-1 block font-mono">{provider.lastError}</code></details>
                      </div>
                      : <p className="mt-2 text-xs text-destructive" role="status">{provider.lastError}</p>)}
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
        </div>
      </details>
      {q.isLoading ? <LoadingRows /> : q.isError || !s ? <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} /> : (
        <div className="grid gap-5 lg:grid-cols-2 rise">
          <details className="panel p-5">
            <summary className="cursor-pointer font-semibold">{t('OpenAI', 'OpenAI')} <span className="ml-2 text-xs font-normal text-muted-foreground">{statusText}</span></summary>
            <div className="mt-4">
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
            </div>
          </details>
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
            <details className="panel p-5 text-sm leading-relaxed text-muted-foreground" data-testid="panel-setup">
              <summary className="cursor-pointer font-semibold text-foreground">{t('Configurazione OpenAI', 'Configuración de OpenAI')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Istruzioni tecniche e sicurezza', 'Instrucciones técnicas y seguridad')}</span></summary>
              <div className="mt-4">
              <div className="kicker mb-2">{t('Configurazione opzionale', 'Configuración opcional')}</div>
              <p>{t('L\'AI è facoltativa. Nell\'editor Replit apri Strumenti (Tools) → Secrets → New Secret. Inserisci OPENAI_API_KEY come nome e la tua chiave come valore esclusivamente nel campo protetto di Replit. Non incollarla in questa app, in chat o nei log.', 'La IA es opcional. En el editor de Replit abre Herramientas (Tools) → Secrets → New Secret. Introduce OPENAI_API_KEY como nombre y tu clave como valor únicamente en el campo protegido de Replit. No la pegues en esta app, en el chat ni en los registros.')}</p>
              <p className="mt-2">{t('Dopo il salvataggio, arresta e riavvia il workflow API Server, poi ricarica Connessioni. Lo stato indica se la chiave è presente; solo «Testa connessione» ne verifica il funzionamento con una richiesta reale. Nessun test viene eseguito automaticamente.', 'Tras guardar, detén y reinicia el workflow API Server y recarga Conexiones. El estado indica si la clave está presente; solo «Probar conexión» comprueba su funcionamiento con una solicitud real. No se ejecuta ninguna prueba automáticamente.')}</p>
              <p className="mt-2">{t('Un abbonamento ChatGPT non include l\'accesso API. I test possono generare costi addebitati dal provider.', 'Una suscripción a ChatGPT no incluye acceso a la API. Las pruebas pueden generar cargos del proveedor.')}</p>
              <p className="mt-2">{t('Altri provider sono solo un\'estensione futura: nessuna connessione attiva.', 'Otros proveedores son solo una extensión futura: ninguna conexión activa.')}</p>
              </div>
            </details>
          </section>
        </div>
      )}
      <details className="panel mt-5 p-5" data-testid="panel-ai-diagnostics">
        <summary className="cursor-pointer text-sm font-semibold">{t('Diagnostica AI', 'Diagnóstico de IA')} <span className="ml-2 text-xs font-normal text-muted-foreground">{diagnostics.isLoading ? t('Controllo…', 'Comprobando…') : diagnosticKeyStatusText}</span></summary>
        <div className="mt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="kicker mb-1">{t('Diagnostica', 'Diagnóstico')}</div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <ShieldCheck className="h-5 w-5 text-primary" />
              {t('Test motore IA', 'Prueba del motor de IA')}
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              {t('Esegue una richiesta breve usando l’agente selezionato. Le prove non restituiscono né salvano il testo generato; la simulazione CRM non modifica opportunità o altri dati.', 'Ejecuta una solicitud breve con el agente seleccionado. Las pruebas no devuelven ni guardan el texto generado; la simulación CRM no modifica oportunidades ni otros datos.')}
            </p>
          </div>
          <div className={'rounded-md border px-3 py-2 text-xs font-medium ' + (
            diagnosticKeyStatus === 'valid' ? 'border-primary/40 text-primary'
              : diagnosticKeyStatus === 'rejected' ? 'border-destructive/40 text-destructive'
                : 'border-border text-muted-foreground'
          )} data-testid="status-ai-diagnostic-key">
            {diagnostics.isLoading ? t('Verifica stato chiave…', 'Comprobando la clave…') : diagnosticKeyStatusText}
            {diagnostics.data?.keyLastTestAt && diagnosticKeyStatus !== 'present_unverified' && (
              <span className="ml-2 font-normal">{new Date(diagnostics.data.keyLastTestAt).toLocaleString(locale)}</span>
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-[minmax(220px,1fr)_2fr]">
          <Field label={t('Agente da testare', 'Agente que se probará')}>
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={selectedAgentId}
              onChange={(event) => setSelectedAgentId(event.target.value)}
              disabled={agents.isLoading || !agents.data?.length}
              data-testid="select-ai-diagnostic-agent"
            >
              <option value="">{agents.isLoading ? t('Caricamento agenti…', 'Cargando agentes…') : t('Seleziona un agente', 'Selecciona un agente')}</option>
              {agents.data?.map((agent) => <option key={agent.id} value={agent.id}>{agent.title}</option>)}
            </select>
          </Field>
          <div>
            <div className="mb-2 text-sm font-medium">{t('Tipo di prova', 'Tipo de prueba')}</div>
            <p className="mb-2 text-xs text-muted-foreground" data-testid="text-ai-diagnostic-quota">
              {diagnostics.isLoading
                ? t('Caricamento quota…', 'Cargando cuota…')
                : diagnosticQuota
                  ? `${t('Chiamate OpenAI rimanenti', 'Llamadas a OpenAI restantes')}: ${diagnosticQuota.remaining}/${diagnosticQuota.limit} · ${quotaResetLabel}`
                  : t('Quota non disponibile.', 'Cuota no disponible.')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => runAiDiagnostic('text')}
                disabled={!s?.configured || !selectedAgentId || runDiagnostic.isPending || diagnosticQuota?.remaining === 0}
                data-testid="button-ai-test-text"
              >{t('Risposta testuale', 'Respuesta de texto')}</Button>
              <Button
                variant="outline"
                onClick={() => runAiDiagnostic('structured')}
                disabled={!s?.configured || !selectedAgentId || runDiagnostic.isPending || diagnosticQuota?.remaining === 0}
                data-testid="button-ai-test-structured"
              >{t('Output strutturato', 'Salida estructurada')}</Button>
              <Button
                variant="outline"
                onClick={() => runAiDiagnostic('crm_tool_simulation')}
                disabled={!s?.configured || !selectedAgentId || runDiagnostic.isPending || diagnosticQuota?.remaining === 0}
                data-testid="button-ai-test-crm-simulation"
              >{t('Simulazione tool CRM', 'Simulación de herramienta CRM')}</Button>
              {runDiagnostic.isPending && <span className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><LoaderCircle className="h-4 w-4 animate-spin" />{t('Test in corso…', 'Prueba en curso…')}</span>}
            </div>
            {!s?.configured && <p className="mt-2 text-xs text-muted-foreground">{t('Test disabilitati: aggiungi OPENAI_API_KEY nei Secrets protetti di Replit e riavvia il workflow API.', 'Pruebas desactivadas: añade OPENAI_API_KEY en los Secrets protegidos de Replit y reinicia el workflow API.')}</p>}
            {agents.isError && <p className="mt-2 text-sm text-destructive" role="alert">{t('Non è stato possibile caricare gli agenti.', 'No se pudieron cargar los agentes.')}</p>}
            {!agents.isLoading && agents.data?.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t('Crea prima un agente nella sezione Agenti.', 'Primero crea un agente en la sección Agentes.')}</p>}
          </div>
        </div>

        <div className="mt-3 rounded-md border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
          {t('La richiesta invia a OpenAI le istruzioni, i limiti e una parte del contesto dell’agente selezionato. Il limite è 10 chiamate OpenAI per ora mobile e utente; vengono conteggiate solo le richieste inviate, inclusi i fallback. Errori di configurazione o validazione prima dell’invio non consumano quota.', 'La solicitud envía a OpenAI las instrucciones, los límites y parte del contexto del agente seleccionado. El límite es de 10 llamadas a OpenAI por hora móvil y usuario; solo cuentan las solicitudes enviadas, incluidos los fallbacks. Los errores de configuración o validación previos al envío no consumen cuota.')}
        </div>

        {diagnosticError && (
          <div className="mt-4 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert" data-testid="text-ai-diagnostic-error">
            <p>{diagnosticErrorText(diagnosticError)}</p>
            <p className="mt-1 font-mono text-xs">{t('Codice:', 'Código:')} {diagnosticError}</p>
            <Button className="mt-2" size="sm" variant="outline" onClick={() => runAiDiagnostic(selectedDiagnosticType)} disabled={!s?.configured || !selectedAgentId || runDiagnostic.isPending || diagnosticQuota?.remaining === 0}>
              {t('Riprova', 'Reintentar')}
            </Button>
          </div>
        )}

        {diagnostics.isError && <div className="mt-4 flex items-center justify-between gap-3 rounded-md border border-destructive/30 p-3 text-sm text-destructive" role="alert">
          <span>{t('Impossibile leggere le diagnostiche salvate.', 'No se pudieron leer los diagnósticos guardados.')}</span>
          <Button size="sm" variant="outline" onClick={() => diagnostics.refetch()}>{t('Riprova', 'Reintentar')}</Button>
        </div>}

        <div className="mt-5">
          <h3 className="mb-2 text-sm font-semibold">{t('Esiti recenti', 'Resultados recientes')}</h3>
          {diagnostics.isLoading ? <LoadingRows /> : diagnosticRuns.length === 0
            ? <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">{t('Nessun test ancora eseguito.', 'Todavía no se ejecutaron pruebas.')}</p>
            : <div className="space-y-2">
              {diagnosticRuns.slice(0, 5).map((run) => (
                <article key={run.id} className="rounded-md border border-border bg-card p-3 text-sm" data-testid="item-ai-diagnostic-run">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className={run.status === 'success' ? 'font-semibold text-primary' : 'font-semibold text-destructive'}>
                      {run.status === 'success' ? t('Riuscito', 'Correcto') : t('Fallito', 'Fallido')}
                    </span>
                    <span>{run.testType === 'text' ? t('Testo', 'Texto') : run.testType === 'structured' ? t('Output strutturato', 'Salida estructurada') : t('Simulazione tool CRM', 'Simulación de herramienta CRM')}</span>
                    <span className="font-mono text-xs text-muted-foreground">{run.provider} · {run.model}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{t('Latenza', 'Latencia')}: {run.latencyMs} ms</span>
                    {run.inputTokens !== null && <span>{t('Token input', 'Tokens de entrada')}: {run.inputTokens}</span>}
                    {run.outputTokens !== null && <span>{t('Token output', 'Tokens de salida')}: {run.outputTokens}</span>}
                    <span>{t('Fallback', 'Respaldo')}: {run.fallbackUsed ? t('usato', 'usado') : t('no', 'no')}</span>
                    <span>{new Date(run.testedAt).toLocaleString(locale)}</span>
                  </div>
                  {run.errorCode && <div className="mt-2 text-xs text-destructive" data-testid="text-ai-diagnostic-run-error">
                    {diagnosticErrorText(run.errorCode)} · <span className="font-mono">{run.errorCode}</span>
                    <Button className="ml-2 h-7" size="sm" variant="outline" onClick={() => runAiDiagnostic(run.testType)} disabled={!s?.configured || !selectedAgentId || runDiagnostic.isPending || diagnosticQuota?.remaining === 0}>
                      {t('Riprova', 'Reintentar')}
                    </Button>
                  </div>}
                </article>
              ))}
            </div>}
        </div>
        </div>
      </details>
      <details className="panel mt-5 p-5" data-testid="panel-openclaw-connection">
        <summary className="cursor-pointer font-semibold">{t('Gateway OpenClaw', 'Pasarela OpenClaw')} <span className="ml-2 text-xs font-normal text-muted-foreground">{openClaw.data?.status === 'reachable' ? t('Raggiungibile', 'Accesible') : t('Non configurato', 'No configurado')}</span></summary>
        <div className="mt-4">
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
        </div>
      </details>
      <div className="mt-5"><SocialConnectionsPanel /></div>
      <details className="panel mt-5 p-5" data-testid="panel-outlook-status">
        <summary className="cursor-pointer font-semibold">Outlook <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Non collegato', 'No conectado')}</span></summary>
        <p className="mt-3 text-xs text-muted-foreground">{t('Nessun accesso o sincronizzazione Outlook è attivo.', 'No hay acceso ni sincronización de Outlook activos.')}</p>
      </details>
    </div>
  );
}
