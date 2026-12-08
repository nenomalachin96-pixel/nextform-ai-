import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'wouter';
import {
  ArrowDownToLine, ArrowUpRight, Check, ChevronLeft, ChevronRight, CircleAlert,
  ExternalLink, LoaderCircle, RotateCw, Search, ShieldCheck, SquareArrowOutUpRight, StopCircle,
  WandSparkles,
} from 'lucide-react';
import {
  getGetBusinessScraperQuotaQueryKey, getGetBusinessScraperScanQueryKey,
  getGetAcquisitionStrategyQueryKey,
  getGetBusinessScraperProvidersQueryKey, getListBusinessScraperScansQueryKey,
  getListLeadInboxQueryKey, useAnalyzeBusinessScraperCandidate,
  useGetAcquisitionStrategy,
  useCreateBusinessScraperScan, useGetBusinessScraperQuota, useGetBusinessScraperScan,
  useGetBusinessScraperProviders,
  useImportBusinessScraperCandidate, useListBusinessScraperScans, useRetryBusinessScraperScan,
  useStopBusinessScraperScan, type BusinessScraperCandidate, type BusinessScraperScanSummary,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { EmptyBlock, ErrorBlock, Field, LoadingRows, PageHeader, Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';

const PAGE_SIZE = 8;

type ImportDraft = {
  name: string;
  companyName: string;
  email: string;
  phone: string;
  location: string;
  sector: string;
  notes: string;
};

const emptyDraft: ImportDraft = {
  name: '', companyName: '', email: '', phone: '', location: '', sector: '', notes: '',
};

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function apiErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as Record<string, unknown>;
  const data = value.data && typeof value.data === 'object' ? value.data as Record<string, unknown> : {};
  const response = value.response && typeof value.response === 'object' ? value.response as Record<string, unknown> : {};
  const responseData = response.data && typeof response.data === 'object' ? response.data as Record<string, unknown> : {};
  const dataError = data.error && typeof data.error === 'object' ? data.error as Record<string, unknown> : {};
  const responseError = responseData.error && typeof responseData.error === 'object'
    ? responseData.error as Record<string, unknown>
    : {};
  const candidates = [
    value.code, value.error, data.error, data.code, dataError.code, dataError.error,
    responseData.error, responseData.code, responseError.code, responseError.error,
  ];
  const code = candidates.find((candidate) => typeof candidate === 'string' && /^[A-Z0-9_]{2,80}$/.test(candidate));
  return typeof code === 'string' ? code : null;
}

function apiErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as Record<string, unknown>;
  const response = value.response && typeof value.response === 'object' ? value.response as Record<string, unknown> : {};
  const status = [value.status, response.status].find((candidate) => typeof candidate === 'number');
  return typeof status === 'number' ? status : null;
}

function providerAvailabilityError(error: unknown): string | null {
  const code = apiErrorCode(error);
  if (['OSM_PROVIDER_UNAVAILABLE', 'OSM_PROVIDER_TIMEOUT', 'OSM_RATE_LIMIT'].includes(code ?? '')) return code;
  return [502, 503, 504].includes(apiErrorStatus(error) ?? 0) ? 'OSM_PROVIDER_UNAVAILABLE' : null;
}

export default function BusinessScraper() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const [, setPath] = useLocation();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selectedScanId, setSelectedScanId] = useState(
    () => new URLSearchParams(window.location.search).get('scanId')?.trim() ?? '',
  );
  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [providerMode, setProviderMode] = useState<'openstreetmap' | 'google_places' | 'authorized_urls'>('openstreetmap');
  const [sector, setSector] = useState('');
  const [niche, setNiche] = useState('');
  const [location, setLocation] = useState('');
  const [areaShape, setAreaShape] = useState<'radius' | 'square'>('radius');
  const [radiusMeters, setRadiusMeters] = useState('1000');
  const [maxResults, setMaxResults] = useState('10');
  const [urlsText, setUrlsText] = useState('');
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [providerFailureCode, setProviderFailureCode] = useState<string | null>(null);
  const [draft, setDraft] = useState<ImportDraft>(emptyDraft);
  const [importConfirmed, setImportConfirmed] = useState(false);
  const acquisitionStrategyId = useMemo(
    () => new URLSearchParams(window.location.search).get('strategyId')?.trim() ?? '',
    [],
  );
  const params = useMemo(() => ({
    page, pageSize: PAGE_SIZE, ...(search.trim() ? { search: search.trim() } : {}),
  }), [page, search]);

  const quota = useGetBusinessScraperQuota({
    query: { enabled: signedIn, queryKey: getGetBusinessScraperQuotaQueryKey() },
  });
  const providerInfo = useGetBusinessScraperProviders({
    query: { enabled: signedIn, queryKey: getGetBusinessScraperProvidersQueryKey() },
  });
  const scans = useListBusinessScraperScans(params, {
    query: { enabled: signedIn, queryKey: getListBusinessScraperScansQueryKey(params) },
  });
  const acquisitionStrategy = useGetAcquisitionStrategy(acquisitionStrategyId, {
    query: {
      enabled: signedIn && !!acquisitionStrategyId,
      queryKey: getGetAcquisitionStrategyQueryKey(acquisitionStrategyId),
    },
  });
  const detail = useGetBusinessScraperScan(selectedScanId, {
    query: {
      enabled: signedIn && !!selectedScanId,
      queryKey: getGetBusinessScraperScanQueryKey(selectedScanId),
      refetchInterval: (query) => {
        const status = query.state.data?.scan.status;
        return status === 'queued' || status === 'running' || status === 'stopping' ? 2500 : false;
      },
    },
  });
  const createScan = useCreateBusinessScraperScan();
  const stopScan = useStopBusinessScraperScan();
  const retryScan = useRetryBusinessScraperScan();
  const analyze = useAnalyzeBusinessScraperCandidate();
  const importCandidate = useImportBusinessScraperCandidate();

  const activeScan = detail.data?.scan;
  const candidates = detail.data?.candidates ?? [];
  const osmProviderInfo = providerInfo.data?.providers.find((provider) => provider.id === 'openstreetmap');
  const googlePlacesAvailable = providerInfo.data?.providers.some((provider) => provider.id === 'google_places' && provider.status === 'available') ?? false;
  const activeProviderError = detail.data?.targets.find((target) =>
    target.errorCode === 'OSM_PROVIDER_UNAVAILABLE' ||
    target.errorCode === 'OSM_PROVIDER_TIMEOUT' ||
    target.errorCode === 'OSM_RATE_LIMIT',
  )?.errorCode ?? null;
  const createProviderError = createScan.isError ? providerAvailabilityError(createScan.error) : null;
  const providerErrorCode = activeProviderError ?? createProviderError ?? providerFailureCode ??
    (osmProviderInfo?.availability === 'unavailable' ? osmProviderInfo.errorCode : null);
  const providerUnavailable = ['OSM_PROVIDER_UNAVAILABLE', 'OSM_PROVIDER_TIMEOUT', 'OSM_RATE_LIMIT'].includes(providerErrorCode ?? '') ||
    (providerMode === 'openstreetmap' && osmProviderInfo?.availability === 'unavailable');
  const selectedCandidate = candidates.find((candidate) => candidate.id === selectedCandidateId) ?? null;
  const urls = useMemo(() => urlsText.split(/\r?\n/).map((url) => url.trim()).filter(Boolean), [urlsText]);
  const osmCategories = providerInfo.data?.categories ?? [];
  const selectedOsmCategory = osmCategories.find((category) => category.id === niche);
  const parsedUrls = useMemo(() => {
    try {
      return urls.map((url) => {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' && !!parsed.hostname && !parsed.username && !parsed.password;
      });
    } catch {
      return urls.map(() => false);
    }
  }, [urls]);
  const validUrls = urls.length > 0 && urls.length <= (quota.data?.maxUrlsPerScan ?? 10)
    && parsedUrls.length === urls.length && parsedUrls.every(Boolean)
    && new Set(urls.map((url) => url.toLowerCase())).size === urls.length;
  const validSearch = providerMode === 'openstreetmap'
    ? !!sector.trim() && !!selectedOsmCategory && !!location.trim()
      && Number(radiusMeters) >= 250 && Number(radiusMeters) <= (providerInfo.data?.maxRadiusMeters ?? 5000)
      && Number.isInteger(Number(maxResults)) && Number(maxResults) >= 1
      && Number(maxResults) <= (providerInfo.data?.maxResults ?? 30)
    : providerMode === 'google_places'
      ? googlePlacesAvailable && !!sector.trim() && !!niche.trim() && !!location.trim()
        && Number.isInteger(Number(maxResults)) && Number(maxResults) >= 1 && Number(maxResults) <= 20
      : !!sector.trim() && !!niche.trim() && !!location.trim() && validUrls;
  const operationError = (error: unknown) => {
    const code = apiErrorCode(error);
    const messages: Record<string, [string, string]> = {
      BUSINESS_SCRAPER_RATE_LIMIT: ['Hai raggiunto il limite orario di ricerche.', 'Has alcanzado el límite horario de búsquedas.'],
      BUSINESS_SCRAPER_SCAN_ACTIVE: ['Attendi la fine della ricerca in corso.', 'Espera a que termine la búsqueda en curso.'],
      BUSINESS_SCRAPER_URL_LIMIT: ['La ricerca supera il numero massimo di siti.', 'La búsqueda supera el número máximo de sitios.'],
      OSM_UNSUPPORTED_CATEGORY: ['Scegli una categoria supportata.', 'Elige una categoría compatible.'],
      OSM_LOCATION_NOT_FOUND: ['Località non trovata: specifica una città o zona più precisa.', 'No se encontró la ubicación: indica una ciudad o zona más concreta.'],
      OSM_RATE_LIMIT: ['Il provider pubblico è temporaneamente occupato. Riprova più tardi.', 'El proveedor público está ocupado temporalmente. Inténtalo más tarde.'],
      OSM_PROVIDER_UNAVAILABLE: ['Provider non disponibile — riprova.', 'Proveedor no disponible — reintentar.'],
      OSM_PROVIDER_TIMEOUT: ['Provider non disponibile — riprova.', 'Proveedor no disponible — reintentar.'],
      OSM_RESPONSE_INVALID: ['Il provider ha restituito una risposta non valida.', 'El proveedor devolvió una respuesta no válida.'],
      OSM_RESPONSE_TOO_LARGE: ['La risposta del provider supera il limite sicuro.', 'La respuesta del proveedor supera el límite seguro.'],
      OSM_AREA_TOO_LARGE: ['Riduci il raggio o l’area entro il limite consentito.', 'Reduce el radio o el área al límite permitido.'],
      OSM_SEARCH_STOPPED: ['Ricerca interrotta.', 'Búsqueda detenida.'],
      OSM_PROVIDER_NOT_CONFIGURED: ['Il provider non è disponibile.', 'El proveedor no está disponible.'],
      OSM_RESULT_LIMIT: ['Riduci il numero massimo di risultati.', 'Reduce el número máximo de resultados.'],
      PLACES_NOT_CONFIGURED: ['Google Places non è configurato: manca GOOGLE_PLACES_API_KEY sul server.', 'Google Places no está configurado: falta GOOGLE_PLACES_API_KEY en el servidor.'],
      PLACES_AUTH_FAILED: ['Google ha rifiutato la chiave API: controlla chiave, restrizioni e fatturazione.', 'Google rechazó la clave API: revisa la clave, sus restricciones y la facturación.'],
      PLACES_RATE_LIMIT: ['Quota Google Places esaurita: riprova più tardi.', 'Cuota de Google Places agotada: inténtalo más tarde.'],
      PLACES_PROVIDER_UNAVAILABLE: ['Google Places non disponibile — riprova.', 'Google Places no disponible — reintentar.'],
      PLACES_PROVIDER_TIMEOUT: ['Google Places non ha risposto in tempo — riprova.', 'Google Places no respondió a tiempo — reintentar.'],
      PLACES_RESPONSE_INVALID: ['Google Places ha restituito una risposta non valida.', 'Google Places devolvió una respuesta no válida.'],
      BUSINESS_SCRAPER_URLS_NOT_ALLOWED_FOR_PROVIDER: ['Gli URL sono ammessi solo nella modalità siti autorizzati.', 'Las URL solo se permiten en el modo de sitios autorizados.'],
      BUSINESS_SCRAPER_TERMS_REQUIRED: ['Conferma l’avviso prima di avviare la ricerca.', 'Confirma el aviso antes de iniciar la búsqueda.'],
      BUSINESS_SCRAPER_DUPLICATE_URL: ['Rimuovi gli URL duplicati.', 'Elimina las URL duplicadas.'],
      BUSINESS_SCRAPER_DUPLICATE_CONFLICT: ['Esistono più contatti corrispondenti. Verifica l’Inbox prima di importare.', 'Hay varios contactos coincidentes. Revisa la bandeja antes de importar.'],
      BUSINESS_SCRAPER_ANALYSIS_ACTIVE: ['È già in corso un’analisi per questo sito.', 'Ya hay un análisis en curso para este sitio.'],
      BUSINESS_SCRAPER_RETRY_LIMIT: ['Questo sito ha già raggiunto il numero massimo di tentativi.', 'Este sitio ya alcanzó el máximo de intentos.'],
      BUSINESS_SCRAPER_NO_FAILED_TARGETS: ['Non ci sono siti da riprovare.', 'No hay sitios que reintentar.'],
      INVALID_URL: ['Controlla l’indirizzo HTTPS inserito.', 'Revisa la dirección HTTPS introducida.'],
      URL_NOT_ALLOWED: ['Questo sito non è consentito. Usa un URL HTTPS aziendale pubblico autorizzato.', 'Este sitio no está permitido. Usa una URL HTTPS pública y autorizada de una empresa.'],
      OPENAI_NOT_CONFIGURED: ['OpenAI non è configurato. L’analisi non è stata eseguita.', 'OpenAI no está configurado. No se realizó el análisis.'],
      OPENAI_CREDENTIALS: ['OpenAI ha rifiutato la credenziale configurata.', 'OpenAI rechazó la credencial configurada.'],
      OPENAI_QUOTA_INSUFFICIENT: ['La quota OpenAI non è disponibile.', 'La cuota de OpenAI no está disponible.'],
      OPENAI_RATE_LIMIT: ['OpenAI ha raggiunto un limite temporaneo. Riprova più tardi.', 'OpenAI alcanzó un límite temporal. Inténtalo más tarde.'],
      OPENAI_MODEL_UNAVAILABLE: ['Il modello OpenAI configurato non è disponibile.', 'El modelo de OpenAI configurado no está disponible.'],
      AI_TIMEOUT: ['L’analisi ha superato il tempo consentito.', 'El análisis superó el tiempo permitido.'],
      AI_PROVIDER_UNAVAILABLE: ['Il provider IA non è disponibile.', 'El proveedor de IA no está disponible.'],
      LOCAL_RATE_LIMIT: ['Hai raggiunto il limite temporaneo di richieste. Riprova più tardi.', 'Has alcanzado el límite temporal de solicitudes. Inténtalo más tarde.'],
      AI_MONTHLY_TOKEN_LIMIT: ['È stato raggiunto il limite mensile di utilizzo IA.', 'Se alcanzó el límite mensual de uso de IA.'],
      OPENAI_PROVIDER_ERROR: ['OpenAI non ha completato la richiesta.', 'OpenAI no pudo completar la solicitud.'],
      AI_OUTPUT_INVALID_JSON: ['L’analisi non ha prodotto un risultato leggibile.', 'El análisis no produjo un resultado legible.'],
      AI_OUTPUT_LANGUAGE_INVALID: ['L’analisi non è nella lingua selezionata.', 'El análisis no está en el idioma seleccionado.'],
    };
    return code && messages[code]
      ? t(messages[code]![0], messages[code]![1])
      : t('Operazione non riuscita. Riprova.', 'No se pudo completar. Inténtalo de nuevo.');
  };
  const scoreReason = (reason: string) => {
    const labels: Record<string, [string, string]> = {
      public_site: ['Sito pubblico disponibile', 'Sitio web público disponible'],
      meta_description: ['Descrizione del sito presente', 'Descripción del sitio disponible'],
      page_heading: ['Titolo principale presente', 'Título principal disponible'],
      contact_path: ['Percorso di contatto visibile', 'Ruta de contacto visible'],
      public_email: ['Email pubblica disponibile', 'Correo público disponible'],
      public_phone: ['Telefono pubblico disponibile', 'Teléfono público disponible'],
      social_links: ['Profili social pubblici collegati', 'Perfiles sociales públicos enlazados'],
      rating_data: ['Valutazione pubblica disponibile', 'Valoración pública disponible'],
      osm_category: ['Categoria OpenStreetMap', 'Categoría de OpenStreetMap'],
      public_website: ['Sito pubblico indicato', 'Sitio público disponible'],
      address_data: ['Dati pubblici di località', 'Datos públicos de ubicación'],
      opening_hours: ['Orari pubblici indicati', 'Horario público disponible'],
    };
    return labels[reason] ? t(labels[reason]![0], labels[reason]![1]) : t('Segnale pubblico verificabile', 'Señal pública verificable');
  };
  const targetError = (code: string | null) => {
    if (!code) return '';
    const labels: Record<string, [string, string]> = {
      ROBOTS_UNAVAILABLE: ['regole del sito non verificabili', 'no se pudieron verificar las reglas del sitio'],
      ROBOTS_DISALLOWED: ['accesso non consentito dalle regole del sito', 'acceso no permitido por las reglas del sitio'],
      ROBOTS_BLOCKED: ['accesso non consentito dalle regole del sito', 'acceso no permitido por las reglas del sitio'],
      FETCH_TIMEOUT: ['tempo di risposta superato', 'tiempo de respuesta agotado'],
      FETCH_FAILED: ['sito non raggiungibile', 'sitio no disponible'],
      HOST_UNAVAILABLE: ['host non raggiungibile', 'host no disponible'],
      DNS_FAILED: ['dominio non raggiungibile', 'dominio no disponible'],
      REDIRECT_NOT_ALLOWED: ['il sito ha reindirizzato a un altro indirizzo', 'el sitio redirigió a otra dirección'],
      CONTENT_TYPE_UNSUPPORTED: ['formato della pagina non supportato', 'formato de página no compatible'],
      PAGE_TOO_LARGE: ['pagina oltre il limite consentito', 'página supera el límite permitido'],
      NO_BUSINESS_DATA: ['dati aziendali insufficienti', 'datos empresariales insuficientes'],
      URL_NOT_ALLOWED: ['URL non consentito', 'URL no permitida'],
      OSM_RATE_LIMIT: ['provider temporaneamente occupato', 'proveedor ocupado temporalmente'],
      OSM_PROVIDER_UNAVAILABLE: ['provider non disponibile', 'proveedor no disponible'],
      OSM_PROVIDER_TIMEOUT: ['tempo del provider esaurito', 'tiempo del proveedor agotado'],
      OSM_LOCATION_NOT_FOUND: ['località non trovata', 'ubicación no encontrada'],
      OSM_RESPONSE_INVALID: ['risposta provider non valida', 'respuesta del proveedor no válida'],
      OSM_SEARCH_STOPPED: ['ricerca interrotta', 'búsqueda detenida'],
      PLACES_NOT_CONFIGURED: ['Google Places non configurato', 'Google Places no configurado'],
      PLACES_AUTH_FAILED: ['chiave Google rifiutata', 'clave de Google rechazada'],
      PLACES_KEY_INVALID: ['chiave Google non valida: ricopiala su Railway', 'clave de Google no válida: vuelve a copiarla en Railway'],
      PLACES_KEY_RESTRICTED: ['la chiave non è autorizzata per Places API (New)', 'la clave no está autorizada para Places API (New)'],
      PLACES_BILLING_REQUIRED: ['fatturazione Google Cloud non attiva', 'facturación de Google Cloud no activa'],
      PLACES_API_DISABLED: ['Places API (New) non abilitata o non ancora attiva', 'Places API (New) no habilitada o aún no activa'],
      PLACES_RATE_LIMIT: ['quota Google esaurita', 'cuota de Google agotada'],
      PLACES_PROVIDER_UNAVAILABLE: ['Google Places non disponibile', 'Google Places no disponible'],
      PLACES_PROVIDER_TIMEOUT: ['tempo di Google esaurito', 'tiempo de Google agotado'],
      PLACES_RESPONSE_INVALID: ['risposta Google non valida', 'respuesta de Google no válida'],
      PLACES_SEARCH_STOPPED: ['ricerca interrotta', 'búsqueda detenida'],
    };
    return labels[code] ? t(labels[code]![0], labels[code]![1]) : t('errore di lettura', 'error de lectura');
  };
  const auditAction = (action: string) => {
    const labels: Record<string, [string, string]> = {
      scan_created: ['Ricerca avviata', 'Investigación iniciada'],
      provider_search_started: ['Ricerca OpenStreetMap avviata', 'Búsqueda de OpenStreetMap iniciada'],
      provider_availability_check_started: ['Verifica disponibilità provider', 'Comprobación de disponibilidad del proveedor'],
      provider_availability_check_passed: ['Provider disponibile', 'Proveedor disponible'],
      provider_availability_check_failed: ['Provider non disponibile', 'Proveedor no disponible'],
      provider_search_completed: ['Risultati OpenStreetMap raccolti', 'Resultados de OpenStreetMap recopilados'],
      provider_cache_hit: ['Risultati riutilizzati dalla cache', 'Resultados reutilizados de la caché'],
      provider_search_failed: ['Ricerca provider non riuscita', 'Búsqueda del proveedor fallida'],
      scan_retry_requested: ['Nuovo tentativo richiesto', 'Nuevo intento solicitado'],
      candidate_created: ['Risultato aggiunto alla revisione', 'Resultado añadido para revisar'],
      candidate_deduplicated: ['Risultato duplicato ignorato', 'Resultado duplicado omitido'],
      scan_stopped: ['Ricerca fermata', 'Investigación detenida'],
      scan_retry_started: ['Nuovo tentativo avviato', 'Nuevo intento iniciado'],
      candidate_analysis_requested: ['Analisi IA richiesta', 'Análisis de IA solicitado'],
      candidate_analysis_completed: ['Analisi IA completata', 'Análisis de IA completado'],
      candidate_analysis_failed: ['Analisi IA non riuscita', 'Análisis de IA fallido'],
      lead_imported: ['Lead importato', 'Lead importado'],
      lead_import_duplicate: ['Lead già presente nell’Inbox', 'Lead ya presente en la bandeja'],
    };
    return labels[action] ? t(labels[action]![0], labels[action]![1]) : t('Attività registrata', 'Actividad registrada');
  };

  useEffect(() => {
    if (selectedCandidate) {
      setDraft({
        name: selectedCandidate.businessName,
        companyName: selectedCandidate.businessName,
        email: selectedCandidate.email ?? '',
        phone: selectedCandidate.phone ?? '',
        location: selectedCandidate.location ?? '',
        sector: selectedCandidate.category ?? activeScan?.sector ?? '',
        notes: [
          `${t('Fonte consultata', 'Fuente consultada')}: ${selectedCandidate.sourceUrl}`,
          selectedCandidate.scoreReasons.length ? `${t('Motivazione punteggio', 'Motivo de puntuación')}: ${selectedCandidate.scoreReasons.map(scoreReason).join('; ')}` : '',
        ].filter(Boolean).join('\n'),
      });
      setImportConfirmed(false);
    }
  // Reinitialize only when the user changes the selected candidate.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCandidateId]);

  useEffect(() => {
    const status = activeScan?.status;
    if (!['queued', 'running', 'stopping'].includes(status ?? '')) return;
    const timer = setInterval(() => { void providerInfo.refetch(); }, 2_500);
    return () => clearInterval(timer);
  }, [activeScan?.status]);

  useEffect(() => {
    if (['completed', 'failed', 'partial', 'stopped', 'interrupted'].includes(activeScan?.status ?? '')) {
      void providerInfo.refetch();
    }
  }, [activeScan?.status]);

  const invalidateScanViews = (scanId?: string) => {
    void qc.invalidateQueries({ queryKey: getListBusinessScraperScansQueryKey() });
    void qc.invalidateQueries({ queryKey: getListBusinessScraperScansQueryKey(params) });
    if (scanId) void qc.invalidateQueries({ queryKey: getGetBusinessScraperScanQueryKey(scanId) });
    void qc.invalidateQueries({ queryKey: getGetBusinessScraperQuotaQueryKey() });
  };

  const submitScan = () => {
    if (!validSearch || !termsConfirmed) return;
    createScan.mutate({
      data: {
        provider: providerMode,
        language: locale === 'es' ? 'es' : 'it',
        ...(acquisitionStrategyId ? { acquisitionStrategyId } : {}),
        sector: sector.trim(),
        niche: providerMode === 'openstreetmap' ? selectedOsmCategory!.id : niche.trim(),
        location: location.trim(),
        ...(providerMode === 'openstreetmap'
          ? { areaShape, radiusMeters: Number(radiusMeters), maxResults: Number(maxResults) }
          : providerMode === 'google_places' ? { maxResults: Number(maxResults) } : { urls }),
        termsConfirmed: true,
      },
    }, {
      onSuccess: (result) => {
        invalidateScanViews(result.id);
        if (providerMode !== 'authorized_urls') {
          void providerInfo.refetch();
        } else {
          setSector('');
          setNiche('');
          setLocation('');
          setUrlsText('');
          setAreaShape('radius');
          setRadiusMeters('1000');
          setMaxResults('10');
          setTermsConfirmed(false);
        }
        setSelectedScanId(result.id);
        setSelectedCandidateId('');
        setProviderFailureCode(null);
        toast({ title: t('Ricerca avviata', 'Investigación iniciada') });
      },
      onError: (error) => {
        const code = providerAvailabilityError(error);
        if (code?.startsWith('OSM_PROVIDER') || code === 'OSM_RATE_LIMIT') {
          setProviderFailureCode(code);
          void providerInfo.refetch();
        }
        toast({ title: operationError(error), variant: 'destructive' });
      },
    });
  };

  const stopActiveScan = () => {
    if (!activeScan) return;
    stopScan.mutate({ scanId: activeScan.id }, {
      onSuccess: () => { invalidateScanViews(activeScan.id); toast({ title: t('Richiesta di arresto inviata', 'Solicitud de detención enviada') }); },
      onError: (error) => toast({ title: operationError(error), variant: 'destructive' }),
    });
  };

  const retryFailedTargets = () => {
    if (!activeScan) return;
    retryScan.mutate({ scanId: activeScan.id }, {
      onSuccess: () => { invalidateScanViews(activeScan.id); toast({ title: t('Nuovo tentativo avviato', 'Nuevo intento iniciado') }); },
      onError: (error) => toast({ title: operationError(error), variant: 'destructive' }),
    });
  };

  const retryProviderOrScan = () => {
    if (activeScan?.provider !== 'authorized_urls' && activeScan?.status === 'failed' && retryAvailable) {
      retryFailedTargets();
      return;
    }
    submitScan();
  };

  const analyzeCandidate = () => {
    if (!selectedCandidate) return;
    analyze.mutate({
      candidateId: selectedCandidate.id,
      data: { language: locale === 'es' ? 'es' : 'it' },
    }, {
      onSuccess: () => {
        if (activeScan) void qc.invalidateQueries({ queryKey: getGetBusinessScraperScanQueryKey(activeScan.id) });
        toast({ title: t('Analisi completata', 'Análisis completado') });
      },
      onError: (error) => toast({ title: operationError(error), variant: 'destructive' }),
    });
  };

  const confirmImport = () => {
    if (!selectedCandidate || !draft.name.trim() || !draft.companyName.trim() || !importConfirmed) return;
    importCandidate.mutate({
      candidateId: selectedCandidate.id,
      data: {
        name: draft.name.trim(), companyName: draft.companyName.trim(),
        email: draft.email.trim() || null, phone: draft.phone.trim() || null,
        location: draft.location.trim() || null, sector: draft.sector.trim() || null,
        notes: draft.notes.trim() || null,
      },
    }, {
      onSuccess: (result) => {
        if (activeScan) invalidateScanViews(activeScan.id);
        void qc.invalidateQueries({ queryKey: getListLeadInboxQueryKey() });
        setImportConfirmed(false);
        const leadHref = `/lead-inbox?open=${encodeURIComponent(result.leadId)}${result.duplicate ? '' : `&afterApproval=${encodeURIComponent(result.leadId)}`}`;
        toast({
          title: result.duplicate
            ? t('Il contatto era già presente', 'El contacto ya estaba registrado')
            : t('Lead aggiunto a “Da verificare”', 'Lead añadido a «Por verificar»'),
          action: <button type="button" className="text-xs font-semibold text-primary underline" onClick={() => setPath(leadHref)}>{t('Apri lead', 'Abrir lead')}</button>,
        });
        setPath(leadHref);
      },
      onError: (error) => toast({ title: operationError(error), variant: 'destructive' }),
    });
  };

  const exportCsv = () => {
    if (!candidates.length) return;
    const headers = [
      t('Nome attività', 'Nombre del negocio'), t('Categoria', 'Categoría'),
      t('Località', 'Ubicación'), t('Sito', 'Sitio'), t('Telefono', 'Teléfono'),
      'Email', 'Social', t('Valutazione', 'Valoración'), t('Recensioni', 'Reseñas'),
      t('Punteggio', 'Puntuación'), t('Motivi punteggio', 'Motivos de puntuación'),
      t('Stato', 'Estado'), t('Data raccolta', 'Fecha de recopilación'), t('Provider fonte', 'Proveedor de origen'),
      t('ID esterno', 'ID externo'), t('Precisione località', 'Precisión de ubicación'),
      'Latitudine', 'Longitudine', t('URL fonte', 'URL de origen'),
    ];
    const rows = candidates.map((candidate) => [
      candidate.businessName, candidate.category, candidate.location, candidate.website,
      candidate.phone, candidate.email, candidate.socialUrls.join(' | '), candidate.rating,
      candidate.reviewCount, candidate.leadScore, candidate.scoreReasons.map(scoreReason).join(' | '),
      candidateStatus(candidate), candidate.collectedAt, candidate.sourceProvider,
      candidate.externalId, candidate.locationPrecision, candidate.latitude, candidate.longitude, candidate.sourceUrl,
    ]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = `nextform-lead-${activeScan?.id ?? 'export'}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const formatDate = (value: string) => new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const scanStatus = (status: string) => ({
    queued: t('In coda', 'En cola'), running: t('In corso', 'En curso'),
    stopping: t('Arresto in corso', 'Detención en curso'), completed: t('Completata', 'Completada'),
    partial: t('Parziale', 'Parcial'), failed: t('Non riuscita', 'Fallida'),
    stopped: t('Interrotta', 'Detenida'), interrupted: t('Interrotta', 'Interrumpida'),
  }[status] ?? t('Stato non disponibile', 'Estado no disponible'));
  const categoryLabel = (value: string) => {
    const category = osmCategories.find((item) => item.id === value);
    return category ? locale === 'es' ? category.es : category.it : value;
  };
  const precisionLabel = (value: string) => ({
    neighbourhood: t('quartiere', 'barrio'),
    city: t('città', 'ciudad'),
    locality: t('località', 'localidad'),
    postcode: t('codice postale', 'código postal'),
    approximate: t('approssimativa', 'aproximada'),
    place: t('attività su Google Maps', 'negocio en Google Maps'),
    text_search: t('ricerca testuale', 'búsqueda de texto'),
  }[value] ?? value);
  const coverageLabel = (value: string | null) => value === 'PLACES_COVERAGE_CAPPED' || value === 'PLACES_COVERAGE_TEXT_SEARCH'
    ? t('Risultati della ricerca testuale di Google: mostrati al massimo quelli impostati, ordinati per pertinenza.', 'Resultados de la búsqueda de texto de Google: se muestran como máximo los indicados, ordenados por relevancia.')
    : value === 'OSM_COVERAGE_CAPPED'
    ? t('Copertura variabile: mostrati al massimo i risultati impostati; l’elenco non è completo.', 'Cobertura variable: se muestran como máximo los resultados indicados; la lista no es completa.')
    : t('Copertura OSM variabile; l’assenza di risultati non dimostra che non esistano attività.', 'Cobertura OSM variable; la ausencia de resultados no demuestra que no haya negocios.');
  const candidateStatus = (candidate: BusinessScraperCandidate) => candidate.status === 'imported'
    ? t('Importato', 'Importado') : candidate.status === 'dismissed' ? t('Escluso', 'Descartado') : t('Da rivedere', 'Por revisar');
  const retryAvailable = !!detail.data?.targets.some((target) => target.status === 'failed' && target.attempts < 2);
  const totalPages = Math.max(1, Math.ceil((scans.data?.total ?? 0) / PAGE_SIZE));

  return <div className="rise space-y-5">
    <PageHeader
      kicker={t('NEXTFORM AI · spazio operativo privato', 'NEXTFORM AI · espacio operativo privado')}
      title={t('Business scraper', 'Business scraper')}
      desc={t('Cerca dati pubblici per nicchia e zona oppure inserisci URL autorizzati; importa solo dopo verifica.', 'Busca datos públicos por nicho y zona o introduce URL autorizadas; importa solo tras revisarlos.')}
      actions={<Link href="/acquisition-strategy" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {t('Strategia acquisizione', 'Estrategia de adquisición')}<ArrowUpRight className="h-4 w-4" />
      </Link>}
    />

    {acquisitionStrategyId && <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/20 bg-primary/[.04] px-3 py-2 text-xs" data-testid="scraper-strategy-context">
      <span className="text-muted-foreground">{t('Provenienza strategia', 'Estrategia de origen')}:</span>
      {acquisitionStrategy.data
        ? <Link className="font-medium text-primary underline underline-offset-2" href={`/acquisition-strategy/${encodeURIComponent(acquisitionStrategyId)}`}>{acquisitionStrategy.data.title}</Link>
        : acquisitionStrategy.isError
          ? <span role="status" className="text-destructive">{t('Strategia non disponibile; la ricerca può continuare senza collegamento.', 'Estrategia no disponible; puedes continuar sin vincularla.')}</span>
          : <span>{t('Caricamento strategia…', 'Cargando estrategia…')}</span>}
    </div>}

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,.75fr)]">
      <div className="panel overflow-hidden">
        <div className="flex items-start gap-3 border-b border-border px-4 py-4 md:px-5">
          <div className="rounded-md border border-primary/20 bg-primary/10 p-2 text-primary"><ShieldCheck className="h-4 w-4" /></div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t('Avvia una ricerca', 'Iniciar una investigación')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('Scegli una ricerca pubblica limitata oppure inserisci URL autorizzati.', 'Elige una búsqueda pública limitada o introduce URL autorizadas.')}</p>
          </div>
        </div>
        <div className="grid gap-4 p-4 md:grid-cols-3 md:px-5">
          <div className="flex flex-wrap gap-2 md:col-span-3" role="group" aria-label={t('Modalità di ricerca', 'Modo de búsqueda')}>
            <Button type="button" size="sm" variant={providerMode === 'openstreetmap' ? 'default' : 'outline'} aria-pressed={providerMode === 'openstreetmap'} onClick={() => { setProviderMode('openstreetmap'); setTermsConfirmed(false); }}>OpenStreetMap</Button>
            <Button type="button" size="sm" variant={providerMode === 'google_places' ? 'default' : 'outline'} aria-pressed={providerMode === 'google_places'} disabled={!googlePlacesAvailable} title={googlePlacesAvailable ? undefined : t('Configura GOOGLE_PLACES_API_KEY sul server', 'Configura GOOGLE_PLACES_API_KEY en el servidor')} onClick={() => { setProviderMode('google_places'); setNiche(''); if (Number(maxResults) > 20) setMaxResults('20'); setTermsConfirmed(false); }} data-testid="button-provider-google-places">Google Places</Button>
            <Button type="button" size="sm" variant={providerMode === 'authorized_urls' ? 'default' : 'outline'} aria-pressed={providerMode === 'authorized_urls'} onClick={() => { setProviderMode('authorized_urls'); setTermsConfirmed(false); }}>{t('URL autorizzati', 'URL autorizadas')}</Button>
          </div>
          {providerMode === 'openstreetmap' && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs md:col-span-3" data-testid="osm-provider-status" aria-live="polite">
            <span className={osmProviderInfo?.availability === 'unavailable' ? 'text-destructive' : 'text-muted-foreground'}>
              {osmProviderInfo?.availability === 'available'
                ? t('OpenStreetMap disponibile', 'OpenStreetMap disponible')
                : osmProviderInfo?.availability === 'unavailable'
                  ? t('Provider non disponibile — riprova', 'Proveedor no disponible — reintentar')
                  : t('Disponibilità verificata all’avvio della ricerca', 'Disponibilidad comprobada al iniciar la búsqueda')}
              {osmProviderInfo?.checkedAt && <span className="ml-2">{formatDate(osmProviderInfo.checkedAt)}</span>}
            </span>
            {providerUnavailable && <div className="flex flex-wrap items-center gap-2">
              {providerErrorCode && <details className="text-muted-foreground">
                <summary className="cursor-pointer">{t('Dettagli tecnici', 'Detalles técnicos')}</summary>
                <code className="mt-1 block font-mono">{providerErrorCode}</code>
              </details>}
              <Button type="button" size="sm" variant="outline" onClick={retryProviderOrScan} disabled={createScan.isPending || retryScan.isPending || (!retryAvailable && (!validSearch || !termsConfirmed))}>
                {(createScan.isPending || retryScan.isPending) && <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {t('Riprova', 'Reintentar')}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setProviderMode('authorized_urls'); setTermsConfirmed(false); }}>
                {t('Passa a URL autorizzati', 'Cambiar a URL autorizadas')}
              </Button>
            </div>}
          </div>}
          <Field label={t('Settore', 'Sector')}><Input aria-label={t('Settore', 'Sector')} value={sector} onChange={(event) => setSector(event.target.value)} maxLength={120} placeholder={t('Es. servizi professionali', 'Ej. servicios profesionales')} /></Field>
          {providerMode === 'openstreetmap'
            ? <Field label={t('Categoria', 'Categoría')}><Pick value={niche} onChange={setNiche} options={osmCategories.map((category) => ({ value: category.id, label: locale === 'es' ? category.es : category.it }))} placeholder={t('Scegli una categoria', 'Elige una categoría')} testid="business-scraper-osm-category" disabled={!providerInfo.data?.providers.some((provider) => provider.id === 'openstreetmap' && provider.status === 'available')} /></Field>
            : <Field label={t('Nicchia', 'Nicho')}><Input aria-label={t('Nicchia', 'Nicho')} value={niche} onChange={(event) => setNiche(event.target.value)} maxLength={120} placeholder={t('Es. studi indipendenti', 'Ej. estudios independientes')} /></Field>}
          <Field label={t('Località', 'Ubicación')}><Input aria-label={t('Località', 'Ubicación')} value={location} onChange={(event) => setLocation(event.target.value)} maxLength={120} placeholder={t('Città o area', 'Ciudad o zona')} /></Field>
          {providerMode === 'google_places' ? <>
            <Field label={t('Risultati massimi', 'Máximo de resultados')}>
              <Pick value={maxResults} onChange={setMaxResults} options={[5, 10, 20].map((value) => ({ value: String(value), label: String(value) }))} />
            </Field>
            <div className="rounded-md border border-primary/20 bg-primary/[.045] p-3 text-xs leading-relaxed text-muted-foreground md:col-span-3">
              <p>{t('Ricerca testuale su Google Places (es. “dentista a Milano”). Ogni ricerca è una richiesta a pagamento sul tuo account Google Cloud; i risultati non vengono messi in cache.', 'Búsqueda de texto en Google Places (p. ej. “dentista en Madrid”). Cada búsqueda es una petición de pago en tu cuenta de Google Cloud; los resultados no se guardan en caché.')}</p>
              <p className="mt-1">{t('Dati forniti da', 'Datos proporcionados por')} Google Maps</p>
            </div>
          </> : providerMode === 'openstreetmap' ? <>
            <Field label={t('Area di ricerca', 'Área de búsqueda')}>
              <Pick value={areaShape} onChange={(value) => setAreaShape(value === 'square' ? 'square' : 'radius')} options={[
                { value: 'radius', label: t('Raggio', 'Radio') },
                { value: 'square', label: t('Area quadrata', 'Área cuadrada') },
              ]} />
            </Field>
            <Field label={areaShape === 'radius' ? t('Raggio', 'Radio') : t('Lato dell’area', 'Lado del área')}>
              <Pick value={radiusMeters} onChange={setRadiusMeters} options={[500, 1000, 2000, 3000, 5000].map((value) => ({ value: String(value), label: value >= 1000 ? `${value / 1000} km` : `${value} m` }))} />
            </Field>
            <Field label={t('Risultati massimi', 'Máximo de resultados')}>
              <Pick value={maxResults} onChange={setMaxResults} options={[5, 10, 20, 30].map((value) => ({ value: String(value), label: String(value) }))} />
            </Field>
            <div className="rounded-md border border-primary/20 bg-primary/[.045] p-3 text-xs leading-relaxed text-muted-foreground md:col-span-3">
              <p>{t('Ricerca avviata solo su tua richiesta. La copertura è variabile e i dati OSM possono essere incompleti; non vengono seguiti siti né inviati contatti.', 'Búsqueda iniciada solo a petición tuya. La cobertura varía y los datos de OSM pueden estar incompletos; no se visitan sitios ni se contacta a nadie.')}</p>
              <p className="mt-1">{t('Attribuzione richiesta:', 'Atribución obligatoria:')} <a className="underline hover:text-foreground" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors · ODbL</a></p>
            </div>
          </> : <div className="md:col-span-3">
            <Field label={t('Siti autorizzati · un URL HTTPS per riga', 'Sitios autorizados · una URL HTTPS por línea')} hint={t(`Inserisci da 1 a ${quota.data?.maxUrlsPerScan ?? 10} URL unici. Verrà letto solo il sito indicato.`, `Introduce de 1 a ${quota.data?.maxUrlsPerScan ?? 10} URL únicos. Solo se leerá el sitio indicado.`)}>
              <Textarea value={urlsText} onChange={(event) => setUrlsText(event.target.value)} rows={4} spellCheck={false} placeholder={'https://esempio.it\nhttps://altro-esempio.es'} aria-label={t('URL dei siti autorizzati', 'URL de los sitios autorizados')} />
            </Field>
            {urls.length > 0 && <p className={`mt-2 text-xs ${validUrls ? 'text-muted-foreground' : 'text-destructive'}`} role={validUrls ? undefined : 'alert'}>
              {validUrls ? t(`${urls.length} URL validi · HTTPS`, `${urls.length} URL válidas · HTTPS`) : t('Controlla gli URL: servono HTTPS validi, senza duplicati, entro il limite.', 'Revisa las URL: deben ser HTTPS válidas, sin duplicados y dentro del límite.')}
            </p>}
          </div>}
          <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted/30 p-3 text-sm leading-relaxed md:col-span-3">
            <input type="checkbox" checked={termsConfirmed} onChange={(event) => setTermsConfirmed(event.target.checked)} className="mt-1 h-4 w-4 accent-primary" />
            <span>{providerMode === 'google_places'
              ? t('Confermo la ricerca su richiesta. Verificherò manualmente i dati e rispetterò i termini di Google Maps Platform.', 'Confirmo la búsqueda solicitada. Verificaré manualmente los datos y respetaré las condiciones de Google Maps Platform.')
              : providerMode === 'openstreetmap'
              ? t('Confermo la ricerca su richiesta. Verificherò manualmente i dati pubblici e rispetterò attribuzione ODbL e limiti del provider.', 'Confirmo la búsqueda solicitada. Verificaré manualmente los datos públicos y respetaré la atribución ODbL y los límites del proveedor.')
              : t('Confermo di avere il diritto di consultare questi siti pubblici e di rispettarne termini d’uso e norme applicabili.', 'Confirmo que tengo derecho a consultar estos sitios públicos y que respetaré sus condiciones de uso y la normativa aplicable.')}</span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-3">
            <p className="flex items-center gap-2 text-xs text-muted-foreground"><CircleAlert className="h-4 w-4 shrink-0 text-primary" />{t('Importa solo lead Da verificare, dopo anteprima e conferma. Non vengono create opportunità.', 'Importa solo leads Por verificar, tras revisar y confirmar. No se crean oportunidades.')}</p>
            <Button onClick={submitScan} disabled={createScan.isPending || !validSearch || !termsConfirmed}>
              {createScan.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t('Avvia ricerca', 'Iniciar investigación')}
            </Button>
          </div>
        </div>
      </div>

      <aside className="panel flex flex-col justify-between gap-4 p-4 md:p-5">
        <div>
          <div className="kicker">{t('Quota personale', 'Cuota personal')}</div>
          {quota.isLoading ? <div className="mt-4 h-16 animate-pulse rounded bg-muted/60" aria-label={t('Caricamento quota', 'Cargando cuota')} /> :
            quota.isError ? <ErrorBlock onRetry={() => void quota.refetch()} /> : quota.data ? <>
              <div className="mt-3 flex items-end gap-2">
                <span className="font-mono text-4xl font-semibold tracking-tight">{quota.data.remaining}</span>
                <span className="pb-1 text-sm text-muted-foreground">{t(`di ${quota.data.limit} ricerche disponibili`, `de ${quota.data.limit} investigaciones disponibles`)}</span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={quota.data.remaining} aria-valuemin={0} aria-valuemax={quota.data.limit}>
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.max(0, Math.min(100, (quota.data.remaining / quota.data.limit) * 100))}%` }} />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">{t('Si rinnova', 'Se restablece')} <time dateTime={quota.data.resetAt}>{formatDate(quota.data.resetAt)}</time></p>
              <p className="mt-1 text-xs text-muted-foreground">{t(`URL autorizzati: max ${quota.data.maxUrlsPerScan} · OSM: max ${quota.data.maxOsmResults} risultati`, `URL autorizadas: máx. ${quota.data.maxUrlsPerScan} · OSM: máx. ${quota.data.maxOsmResults} resultados`)}</p>
              <p className={`mt-2 text-xs ${quota.data.aiAvailable ? 'text-primary' : 'text-muted-foreground'}`}>
                {quota.data.aiAvailable ? t('OpenAI disponibile per analisi su richiesta', 'OpenAI disponible para análisis bajo petición') : t('Analisi IA non disponibile: OpenAI non configurato', 'Análisis de IA no disponible: OpenAI no está configurado')}
              </p>
            </> : null}
        </div>
        <div className="rounded-md border border-border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
          <strong className="font-semibold text-foreground">{t('Uso responsabile', 'Uso responsable')}</strong>
          <p className="mt-1">{t('Esamina solo informazioni pubbliche pertinenti. I dati raccolti restano da verificare prima di qualsiasi contatto.', 'Consulta solo información pública pertinente. Los datos recopilados deben verificarse antes de cualquier contacto.')}</p>
        </div>
      </aside>
    </section>

    <section className="grid items-start gap-5 xl:grid-cols-[minmax(300px,.72fr)_minmax(0,1.28fr)]">
      <div className="panel overflow-hidden">
        <div className="border-b border-border p-4 md:px-5">
          <div className="flex items-center justify-between gap-3">
            <div><h2 className="text-sm font-semibold">{t('Cronologia ricerche', 'Historial de investigaciones')}</h2><p className="mt-1 text-xs text-muted-foreground">{t('Apri una ricerca per vedere risultati e stato.', 'Abre una investigación para ver sus resultados y estado.')}</p></div>
            <span className="font-mono text-xs text-muted-foreground">{scans.data?.total ?? '—'}</span>
          </div>
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className="pl-9" placeholder={t('Cerca settore, nicchia o luogo', 'Buscar sector, nicho o ubicación')} aria-label={t('Cerca ricerche', 'Buscar investigaciones')} />
          </div>
        </div>
        <div className="min-h-40 p-3">
          {scans.isLoading ? <LoadingRows n={4} /> :
            scans.isError ? <ErrorBlock onRetry={() => void scans.refetch()} /> :
              scans.data?.items.length ? <div className="space-y-1">
                {scans.data.items.map((scan: BusinessScraperScanSummary) => <button
                  key={scan.id}
                  type="button"
                  onClick={() => { setSelectedScanId(scan.id); setSelectedCandidateId(''); }}
                  className={`w-full rounded-md border px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedScanId === scan.id ? 'border-primary/40 bg-primary/[.055]' : 'border-transparent hover:border-border hover:bg-muted/40'}`}
                  aria-current={selectedScanId === scan.id ? 'true' : undefined}
                  data-testid={`button-business-scan-${scan.id}`}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{scan.provider === 'openstreetmap' ? categoryLabel(scan.niche) : scan.niche} <span className="font-normal text-muted-foreground">· {scan.location}</span></span>
                      <span className="mt-1 block text-xs text-muted-foreground">{scan.sector} · {formatDate(scan.createdAt)}</span>
                      {scan.acquisitionStrategyId && <Link href={`/acquisition-strategy/${encodeURIComponent(scan.acquisitionStrategyId)}`} onClick={(event) => event.stopPropagation()} className="mt-1 inline-flex text-[10px] text-primary underline">{t('Strategia collegata', 'Estrategia vinculada')}</Link>}
                    </span>
                    <span className={`shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px] font-medium ${scan.status === 'running' || scan.status === 'queued' ? 'border-primary/30 bg-primary/5 text-primary' : 'border-border text-muted-foreground'}`}>{scanStatus(scan.status)}</span>
                  </span>
                  <span className="mt-2 flex items-center gap-3 font-mono text-[10px] text-muted-foreground">
                    <span>{scan.completedCount}/{scan.targetCount} {scan.provider !== 'authorized_urls' ? t('ricerche provider', 'búsquedas de proveedor') : t('siti', 'sitios')}</span><span>{scan.candidateCount} {t('risultati', 'resultados')}</span>{scan.failedCount > 0 && <span className="text-destructive">{scan.failedCount} {t('errori', 'errores')}</span>}
                  </span>
                </button>)}
              </div> : <EmptyBlock title={t('Nessuna ricerca trovata', 'No hay investigaciones')} desc={t('Le ricerche avviate appariranno qui.', 'Las investigaciones iniciadas aparecerán aquí.')} />}
        </div>
        <div className="flex items-center justify-between border-t border-border px-4 py-3">
          <span className="text-xs text-muted-foreground">{t(`Pagina ${page} di ${totalPages}`, `Página ${page} de ${totalPages}`)}</span>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" aria-label={t('Pagina precedente', 'Página anterior')} disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" aria-label={t('Pagina successiva', 'Página siguiente')} disabled={page >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        {!selectedScanId ? <EmptyBlock title={t('Seleziona una ricerca', 'Selecciona una investigación')} desc={t('Dettagli, siti e potenziali lead verranno mostrati qui.', 'Aquí verás los detalles, sitios y posibles leads.')} /> :
          detail.isLoading ? <div className="panel p-4"><LoadingRows n={3} /></div> :
            detail.isError ? <ErrorBlock onRetry={() => void detail.refetch()} /> :
              activeScan ? <>
                <div className="panel p-4 md:p-5">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold">{activeScan.provider === 'openstreetmap' ? categoryLabel(activeScan.niche) : activeScan.niche}</h2><span className="rounded-sm border border-border px-2 py-0.5 text-[10px] font-medium">{scanStatus(activeScan.status)}</span></div>
                      <p className="mt-1 text-sm text-muted-foreground">{activeScan.sector} · {activeScan.location}</p>
                      <p className="mt-2 font-mono text-xs text-muted-foreground">{activeScan.completedCount}/{activeScan.targetCount} {activeScan.provider !== 'authorized_urls' ? t('ricerche provider', 'búsquedas de proveedor') : t('siti elaborati', 'sitios procesados')} · {activeScan.candidateCount} {t('risultati', 'resultados')} · {activeScan.failedCount} {t('errori', 'errores')}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {(activeScan.status === 'queued' || activeScan.status === 'running') && <Button variant="outline" size="sm" onClick={stopActiveScan} disabled={stopScan.isPending}><StopCircle className="mr-1.5 h-4 w-4" />{t('Ferma', 'Detener')}</Button>}
                      {retryAvailable && <Button variant="outline" size="sm" onClick={retryFailedTargets} disabled={retryScan.isPending}><RotateCw className="mr-1.5 h-4 w-4" />{t('Riprova errori', 'Reintentar errores')}</Button>}
                      <Button variant="outline" size="sm" onClick={exportCsv} disabled={!candidates.length}><ArrowDownToLine className="mr-1.5 h-4 w-4" />CSV</Button>
                    </div>
                  </div>
                  {(activeScan.status === 'queued' || activeScan.status === 'running' || activeScan.status === 'stopping') && <p className="mt-4 flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground"><LoaderCircle className="h-3.5 w-3.5 animate-spin text-primary" />{t('Aggiornamento automatico ogni pochi secondi.', 'Actualización automática cada pocos segundos.')}</p>}
                  {activeScan.provider === 'openstreetmap' && activeScan.coverageNote && <div className="mt-4 rounded-md border border-border bg-muted/25 p-3 text-xs text-muted-foreground">
                    <p>{coverageLabel(activeScan.coverageNote)}</p>
                    <p className="mt-1">{t('Località risolta', 'Ubicación resuelta')}: {activeScan.resolvedLocation ?? activeScan.location} · {t('precisione', 'precisión')}: {activeScan.locationPrecision ? precisionLabel(activeScan.locationPrecision) : t('approssimativa', 'aproximada')} · {activeScan.cacheHit ? t('risultati da cache', 'resultados en caché') : t('raccolta live', 'recopilación en vivo')}</p>
                    <a className="mt-1 inline-block underline hover:text-foreground" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors · ODbL</a>
                  </div>}
                  {activeScan.provider === 'google_places' && activeScan.coverageNote && <div className="mt-4 rounded-md border border-border bg-muted/25 p-3 text-xs text-muted-foreground">
                    <p>{coverageLabel(activeScan.coverageNote)}</p>
                    <p className="mt-1">{t('Dati forniti da', 'Datos proporcionados por')} Google Maps</p>
                  </div>}
                  {detail.data?.targets.length ? <div className="mt-4 border-t border-border pt-3">
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{activeScan.provider !== 'authorized_urls' ? t('Ricerca provider', 'Búsqueda del proveedor') : t('Siti autorizzati', 'Sitios autorizados')}</h3>
                    <div className="grid gap-1 sm:grid-cols-2">
                      {detail.data.targets.map((target) => <div key={target.id} className="flex min-w-0 items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-2 text-xs">
                        {target.sourceUrl ? <a href={target.sourceUrl} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 truncate text-primary underline-offset-2 hover:underline">
                          <span className="truncate">{target.sourceUrl}</span><ExternalLink className="h-3 w-3 shrink-0" />
                        </a> : <span className="min-w-0 truncate text-muted-foreground">{target.sourceProvider === 'google_places' ? t('Google Places · ricerca testuale', 'Google Places · búsqueda de texto') : t('OpenStreetMap · area selezionata', 'OpenStreetMap · área seleccionada')}</span>}
                        <span className="shrink-0 text-muted-foreground">{scanStatus(target.status)}{target.errorCode ? ` · ${targetError(target.errorCode)}` : ''}</span>
                      </div>)}
                    </div>
                  </div> : null}
                  {(detail.data?.audit?.length ?? 0) > 0 && <details className="mt-4 border-t border-border pt-3">
                    <summary className="cursor-pointer text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t('Cronologia attività', 'Historial de actividad')} · {detail.data?.audit?.length}</summary>
                    <ul className="mt-3 space-y-2">
                      {detail.data?.audit?.map((event) => <li key={`${event.action}-${event.createdAt}`} className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>{auditAction(event.action)}</span><time dateTime={event.createdAt}>{formatDate(event.createdAt)}</time>
                      </li>)}
                    </ul>
                  </details>}
                </div>

                <div className="panel overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-5">
                    <div><h2 className="text-sm font-semibold">{t('Risultati trovati', 'Resultados encontrados')}</h2><p className="mt-1 text-xs text-muted-foreground">{activeScan.provider === 'google_places' ? t('Risultati Google Places da verificare.', 'Resultados de Google Places para verificar.') : activeScan.provider === 'openstreetmap' ? t('Risultati pubblici OSM da verificare; copertura non esaustiva.', 'Resultados públicos de OSM para verificar; cobertura no exhaustiva.') : t('Dati raccolti dai soli URL indicati.', 'Datos recopilados únicamente de las URL indicadas.')}</p></div>
                    {candidates.length > 0 && <span className="font-mono text-xs text-muted-foreground">{candidates.length}</span>}
                  </div>
                   {activeScan.status === 'partial' && <p className="border-b border-border bg-amber-500/[.04] px-4 py-2 text-xs text-muted-foreground">{t('Raccolta parziale: alcuni siti non hanno restituito dati. Controlla gli errori e verifica i risultati disponibili.', 'Recopilación parcial: algunos sitios no devolvieron datos. Revisa los errores y verifica los resultados disponibles.')}</p>}
                   {candidates.length ? <div className="divide-y divide-border">
                    {candidates.map((candidate) => <button key={candidate.id} type="button" onClick={() => setSelectedCandidateId(candidate.id)} className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${selectedCandidateId === candidate.id ? 'bg-primary/[.045]' : ''}`} data-testid={`button-business-candidate-${candidate.id}`}>
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 truncate text-sm font-medium">{candidate.businessName}<span className="shrink-0 rounded-sm bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">{candidate.leadScore}</span></span>
                        <span className="mt-1 block truncate text-xs text-muted-foreground">{[candidate.sourceProvider === 'openstreetmap' ? categoryLabel(candidate.category ?? '') : candidate.category ?? '', candidate.location ?? ''].filter(Boolean).join(' · ') || candidate.website || ''}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-[10px] text-muted-foreground">{candidateStatus(candidate)}</span>
                        {selectedCandidateId === candidate.id && <Check className="ml-auto mt-1 h-3.5 w-3.5 text-primary" />}
                      </span>
                    </button>)}
                   </div> : <div className="p-3"><EmptyBlock
                     title={activeScan.status === 'completed' ? t('Nessun nuovo risultato', 'Sin resultados nuevos') : providerUnavailable ? t('Provider non disponibile — riprova', 'Proveedor no disponible — reintentar') : t('Nessun risultato ancora', 'Aún no hay resultados')}
                     desc={activeScan.status === 'completed'
                       ? t('Non ci sono nuovi risultati da verificare. I risultati già presenti vengono deduplicati; questo non dimostra che non esistano attività nella zona.', 'No hay nuevos resultados que verificar. Los resultados ya existentes se deduplican; esto no demuestra que no haya negocios en la zona.')
                       : providerUnavailable
                         ? t('La ricerca non ha restituito risultati perché il provider non ha risposto. Usa Riprova o passa a URL autorizzati.', 'La búsqueda no devolvió resultados porque el proveedor no respondió. Reintenta o cambia a URL autorizadas.')
                         : t('I risultati appariranno dopo la verifica del provider e l’elaborazione della ricerca.', 'Los resultados aparecerán después de verificar el proveedor y procesar la búsqueda.')}
                   /></div>}
                </div>

                {selectedCandidate && <div className="panel overflow-hidden">
                  <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-4 md:px-5">
                    <div className="min-w-0"><div className="kicker">{t('Anteprima lead · modifica prima dell’importazione', 'Vista previa · edita antes de importar')}</div><h2 className="mt-1 truncate text-lg font-semibold">{selectedCandidate.businessName}</h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <a href={selectedCandidate.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">{t('Fonte', 'Fuente')}<SquareArrowOutUpRight className="h-3 w-3" /></a>
                        <span>{selectedCandidate.sourceProvider === 'openstreetmap' ? 'OpenStreetMap' : selectedCandidate.sourceProvider === 'google_places' ? 'Google Maps' : t('URL autorizzato', 'URL autorizada')}</span>
                        <span>{t('Raccolto', 'Recopilado')} {formatDate(selectedCandidate.collectedAt)}</span>
                        {selectedCandidate.locationPrecision && <span>{t('Precisione località', 'Precisión de ubicación')}: {precisionLabel(selectedCandidate.locationPrecision)}</span>}
                      </p>
                    </div>
                    <span className="rounded-md border border-primary/25 bg-primary/[.06] px-2.5 py-1.5 text-center"><span className="block font-mono text-lg font-semibold text-primary">{selectedCandidate.leadScore}</span><span className="block text-[9px] uppercase tracking-wide text-muted-foreground">{t('Punteggio', 'Puntuación')}</span></span>
                  </div>
                  <div className="grid gap-4 p-4 md:grid-cols-2 md:px-5">
                    {selectedCandidate.sourceProvider === 'openstreetmap' && <div className="rounded-md border border-border bg-muted/25 p-3 text-xs text-muted-foreground md:col-span-2">
                      <p>{t('Dati pubblici OSM: eventuali campi mancanti non indicano che l’attività non li possieda.', 'Datos públicos de OSM: los campos ausentes no significan que el negocio no disponga de ellos.')}</p>
                      <p className="mt-1">{t('Dati non disponibili', 'Datos no disponibles')}: {[!selectedCandidate.website && t('sito', 'sitio'), !selectedCandidate.email && 'email', !selectedCandidate.phone && t('telefono', 'teléfono')].filter(Boolean).join(', ') || t('nessuno', 'ninguno')}</p>
                    </div>}
                     <Field label={t('Nome contatto', 'Nombre de contacto')}><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={200} data-testid="input-business-import-name" /></Field>
                     <Field label={t('Nome attività', 'Nombre del negocio')}><Input value={draft.companyName} onChange={(event) => setDraft({ ...draft, companyName: event.target.value })} maxLength={200} data-testid="input-business-import-company" /></Field>
                     <Field label="Email"><Input type="email" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} maxLength={254} data-testid="input-business-import-email" /></Field>
                     <Field label={t('Telefono', 'Teléfono')}><Input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} maxLength={80} data-testid="input-business-import-phone" /></Field>
                     <Field label={t('Località', 'Ubicación')}><Input value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} maxLength={200} data-testid="input-business-import-location" /></Field>
                     <Field label={t('Settore', 'Sector')}><Input value={draft.sector} onChange={(event) => setDraft({ ...draft, sector: event.target.value })} maxLength={120} data-testid="input-business-import-sector" /></Field>
                    <div className="md:col-span-2">
                       <Field label={t('Note per la verifica', 'Notas para verificar')}><Textarea rows={3} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} maxLength={2000} data-testid="textarea-business-import-notes" /></Field>
                    </div>
                    <div className="rounded-md border border-border bg-muted/25 p-3 md:col-span-2">
                      <h3 className="text-xs font-semibold">{t('Perché questo punteggio', 'Motivos de esta puntuación')}</h3>
                      {selectedCandidate.scoreReasons.length ? <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{selectedCandidate.scoreReasons.map((reason, index) => <li key={`${reason}-${index}`} className="flex gap-2"><span className="text-primary">—</span><span>{reason}</span></li>)}</ul> : <p className="mt-1 text-xs text-muted-foreground">{t('Non sono disponibili motivazioni del punteggio.', 'No hay motivos de puntuación disponibles.')}</p>}
                    </div>
                    {selectedCandidate.analysis && <div className="rounded-md border border-primary/20 bg-primary/[.035] p-3 md:col-span-2">
                      <div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold">{t('Analisi IA', 'Análisis de IA')}</h3><span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">{t('Affidabilità', 'Confianza')}: {selectedCandidate.analysis.confidence === 'high' ? t('alta', 'alta') : selectedCandidate.analysis.confidence === 'medium' ? t('media', 'media') : t('bassa', 'baja')}</span></div>
                      {selectedCandidate.analysis.observations.length > 0 && <ul className="mt-2 space-y-1 text-xs text-muted-foreground">{selectedCandidate.analysis.observations.map((item, index) => <li key={`obs-${index}`}>— {item}</li>)}</ul>}
                      {selectedCandidate.analysis.opportunities.length > 0 && <div className="mt-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-primary">{t('Possibili opportunità', 'Posibles oportunidades')}</p><ul className="mt-1 space-y-1 text-xs text-muted-foreground">{selectedCandidate.analysis.opportunities.map((item, index) => <li key={`opp-${index}`}>— {item}</li>)}</ul></div>}
                      {selectedCandidate.analysis.caveat && <p className="mt-2 text-xs text-muted-foreground">{selectedCandidate.analysis.caveat}</p>}
                    </div>}
                    <div className="rounded-md border border-amber-500/25 bg-amber-500/[.045] p-3 md:col-span-2">
                      <div className="flex items-start gap-2"><WandSparkles className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" /><div className="min-w-0"><p className="text-xs font-semibold">{t('Analisi facoltativa con provider AI configurato', 'Análisis opcional con el proveedor de IA configurado')}</p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{quota.data?.aiAvailable ? t('Solo avviando l’analisi, il testo visibile viene inviato al provider OpenAI configurato. Il risultato è un’ipotesi, non una verifica dei dati.', 'Solo al iniciar el análisis se envía el texto visible al proveedor OpenAI configurado. El resultado es una hipótesis, no una verificación de los datos.') : t('OpenAI non è configurato: l’analisi è disattivata e non verrà simulato alcun risultato.', 'OpenAI no está configurado: el análisis está desactivado y no se simulará ningún resultado.')}</p>
                        {quota.data?.aiAvailable ? <Button className="mt-3" variant="outline" size="sm" onClick={analyzeCandidate} disabled={analyze.isPending}><WandSparkles className="mr-1.5 h-3.5 w-3.5" />{analyze.isPending ? t('Analisi in corso…', 'Analizando…') : selectedCandidate.analysis ? t('Aggiorna analisi', 'Actualizar análisis') : t('Richiedi analisi IA', 'Solicitar análisis de IA')}</Button> : <p className="mt-3 text-xs font-medium text-muted-foreground">{t('Configura OpenAI nelle Connessioni per abilitare l’analisi.', 'Configura OpenAI en Conexiones para activar el análisis.')}</p>}
                      </div></div>
                    </div>
                    <div className="flex flex-col gap-3 border-t border-border pt-4 md:col-span-2">
                       {selectedCandidate.status === 'imported' ? <div className="flex flex-wrap items-center gap-3 text-sm text-primary"><span className="flex items-center gap-2"><Check className="h-4 w-4" />{t('Questo candidato è già stato importato.', 'Este candidato ya se ha importado.')}</span>{selectedCandidate.importedLeadId && <Link href={`/lead-inbox?open=${encodeURIComponent(selectedCandidate.importedLeadId)}`} className="font-medium underline">{t('Apri lead', 'Abrir lead')}</Link>}</div> :
                         <><label className="flex cursor-pointer items-start gap-2 text-xs leading-relaxed text-muted-foreground"><input type="checkbox" checked={importConfirmed} onChange={(event) => setImportConfirmed(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" data-testid="checkbox-confirm-business-import" /><span>{t('Ho verificato i campi modificabili e confermo una sola importazione come lead “Da verificare”. Non verrà creata un’opportunità.', 'He revisado los campos y confirmo una única importación como lead «Por verificar». No se creará una oportunidad.')}</span></label>
                         <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-xs text-muted-foreground">{t('Potrai qualificare il lead dall’inbox.', 'Podrás cualificar el lead desde la bandeja.')}</span><Button onClick={confirmImport} disabled={!importConfirmed || !draft.name.trim() || !draft.companyName.trim() || importCandidate.isPending} data-testid="button-confirm-business-import"><Check className="mr-1.5 h-4 w-4" />{importCandidate.isPending ? t('Importazione…', 'Importando…') : t('Importa come lead', 'Importar como lead')}</Button></div></>}
                    </div>
                  </div>
                </div>}
              </> : null}
      </div>
    </section>
  </div>;
}
