import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Copy, FileText, Plus, Save, Sparkles, Trash2, RotateCcw, ExternalLink } from 'lucide-react';
import { Link } from 'wouter';
import {
  getGetAcquisitionStrategyQueryKey, getListAcquisitionStrategiesQueryKey, getListRecordsQueryKey,
  useAnalyzeAcquisitionNiche, useCreateAcquisitionStrategy, useCreateRecord, useGenerateAcquisitionOffers,
  useGetAcquisitionStrategy, useListAcquisitionStrategies, useListRecords, useUpdateAcquisitionStrategy, useUpdateRecord,
  useGetSettings, getGetSettingsQueryKey,
  type AcquisitionOffer, type AcquisitionStrategy, type AcquisitionStrategyData, type AcquisitionStrategyInput,
  type AcquisitionNiche, type AcquisitionProblem, type RecordInput, type WorkRecord,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, PageHeader, copyText } from '@/components/kit';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';
import { errMsg } from '@/lib/records';
import { duplicateRecordIdFromError } from '@/lib/quick-action-matching';
import { AcquisitionSimulatorPanel } from '@/components/acquisition-simulator-panel';
import { buildAcquisitionLandingPrompt } from '@/lib/acquisition-prompt';

const STEPS = [
  ['Problemi', 'Problemas'], ['Nicchie', 'Nichos'], ['Analisi', 'Análisis'], ['Offerte', 'Ofertas'],
  ['Simulatore', 'Simulador'], ['Pagina di acquisizione', 'Página de captación'], ['Salva', 'Guardar'],
] as const;
const PROBLEMS: { id: AcquisitionProblem; it: string; es: string; hint: string; hintEs: string }[] = [
  { id: 'landing_page', it: 'Pagina di acquisizione poco efficace', es: 'Página de captación poco eficaz', hint: 'Messaggio e percorso poco chiari', hintEs: 'Mensaje y recorrido poco claros' },
  { id: 'lead_capture', it: 'Acquisizione di contatti potenziali', es: 'Captación de clientes potenciales', hint: 'Richieste perse o difficili da qualificare', hintEs: 'Solicitudes perdidas o difíciles de calificar' },
  { id: 'lead_attention', it: 'Gestione dei contatti commerciali', es: 'Atención a los contactos potenciales', hint: 'Tempi di risposta e priorità', hintEs: 'Tiempos de respuesta y prioridades' },
  { id: 'follow_ups', it: 'Promemoria commerciali manuali', es: 'Seguimientos comerciales manuales', hint: 'Promemoria e continuità commerciale', hintEs: 'Recordatorios y continuidad comercial' },
  { id: 'ltv', it: 'Valore cliente nel tempo', es: 'Valor del cliente a largo plazo', hint: 'Opportunità di relazione ricorrente', hintEs: 'Oportunidades de relación recurrente' },
  { id: 'loyalty', it: 'Fidelizzazione', es: 'Fidelización', hint: 'Clienti che non ritornano', hintEs: 'Clientes que no regresan' },
  { id: 'offers_communication', it: 'Comunicazione delle offerte', es: 'Comunicación de ofertas', hint: 'Proposte poco visibili o rilevanti', hintEs: 'Propuestas poco visibles o relevantes' },
  { id: 'upsell_cross_sell', it: 'Vendite aggiuntive e complementari', es: 'Ventas adicionales y complementarias', hint: 'Servizi complementari non proposti', hintEs: 'Servicios complementarios no ofrecidos' },
];
const newData = (language: 'it' | 'es'): AcquisitionStrategyData => ({
  selectedProblems: [], customProblem: '', niches: [],
  simulator: { leadsPerMonth: 0, adBudget: 0, averageTicket: 0 },
  landingPage: { agencyName: 'NEXTFORM AI', nicheId: null, language, mode: 'service', prompt: '', promptRecordId: null },
  selectedOfferId: null,
});
const uid = () => crypto.randomUUID();
const localDateAfterDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const initialStrategy = (language: 'it' | 'es'): AcquisitionStrategyInput => ({ id: uid(), title: language === 'es' ? 'Nueva estrategia' : 'Nuova strategia', currentStep: 1, status: 'draft', projectId: null, data: newData(language) });

export default function AcquisitionStrategyPage() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const aiSettings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  // Analysis and offers need real OpenAI output that matches a strict schema; development mock mode cannot serve them.
  const aiUnavailable = aiSettings.data?.configured === false;
  const aiUnavailableNote = aiUnavailable && <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs text-amber-300" role="status" data-testid="acquisition-ai-unavailable">
    {t('OpenAI non è configurato su questo server (OPENAI_API_KEY): analisi e proposte IA non sono disponibili. Puoi comunque compilare e salvare la strategia a mano.',
      'OpenAI no está configurado en este servidor (OPENAI_API_KEY): el análisis y las propuestas con IA no están disponibles. Puedes seguir rellenando y guardando la estrategia a mano.')}
  </p>;
  const queryClient = useQueryClient();
  const params = useParams<{ strategyId?: string }>();
  const [location, setLocation] = useLocation();
  const isNew = location.endsWith('/new');
  const isList = location === '/acquisition-strategy';
  const strategyId = params.strategyId;
  const strategies = useListAcquisitionStrategies({ query: { enabled: signedIn && isList, queryKey: getListAcquisitionStrategiesQueryKey() } });
  const detail = useGetAcquisitionStrategy(strategyId ?? '', { query: { enabled: signedIn && !!strategyId && !isNew, queryKey: getGetAcquisitionStrategyQueryKey(strategyId ?? '') } });
  const projectsParams = { kind: 'project' as const };
  const projects = useListRecords(projectsParams, { query: { enabled: signedIn, queryKey: getListRecordsQueryKey(projectsParams) } });
  const create = useCreateAcquisitionStrategy();
  const update = useUpdateAcquisitionStrategy();
  const analyze = useAnalyzeAcquisitionNiche();
  const generateOffers = useGenerateAcquisitionOffers();
  const createRecord = useCreateRecord();
  const updateRecord = useUpdateRecord();
  const [draft, setDraft] = useState<AcquisitionStrategy | null>(null);
  const [error, setError] = useState('');
  const [retryAction, setRetryAction] = useState<{ label: string; run: () => void } | null>(null);
  const [duplicateLink, setDuplicateLink] = useState<{ href: string; label: string } | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [newNiche, setNewNiche] = useState('');
  const [offerCount, setOfferCount] = useState(3);
  const [oppOpen, setOppOpen] = useState(false);
  const [oppTitle, setOppTitle] = useState('');
  const [oppNextAction, setOppNextAction] = useState('');
  const [oppNextActionDate, setOppNextActionDate] = useState('');
  const [oppConfirmed, setOppConfirmed] = useState(false);
  const creating = useRef(false);
  const loadedId = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const opportunitySubmitLock = useRef(false);
  const projectRows = (projects.data ?? []).filter((item) => item.kind === 'project');
  const missingAudienceSources = draft?.data.niches.some(
    (niche) => niche.audienceEstimate != null && !niche.audienceSource?.trim(),
  ) ?? false;
  const tStep = (i: number) => t(STEPS[i][0], STEPS[i][1]);

  useEffect(() => {
    if (!isNew || creating.current) return;
    creating.current = true;
    const body = initialStrategy(locale === 'es-ES' ? 'es' : 'it');
    create.mutate({ data: body }, {
      onSuccess: (created) => {
        void queryClient.invalidateQueries({ queryKey: getListAcquisitionStrategiesQueryKey() });
        setLocation(`/acquisition-strategy/${created.id}`);
      },
      onError: (failure) => { creating.current = false; setError(errMsg(failure)); setRetryAction({ label: t('Riprova', 'Reintentar'), run: () => { creating.current = false; setLocation('/acquisition-strategy'); window.setTimeout(() => setLocation('/acquisition-strategy/new'), 0); } }); },
    });
  }, [isNew]);

  useEffect(() => {
    if (detail.data && loadedId.current !== detail.data.id) {
      loadedId.current = detail.data.id;
      setDraft(detail.data);
    }
  }, [detail.data]);

  const persist = (next: AcquisitionStrategy, status = next.status) => {
    setDraft(next);
    setError('');
    setRetryAction(null);
    setDuplicateLink(null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      update.mutate({ strategyId: next.id, data: { title: next.title || t('Nuova strategia', 'Nueva estrategia'), currentStep: next.currentStep, status, projectId: next.projectId, data: next.data } }, {
        onSuccess: (saved) => {
          setSavedAt(new Date());
          queryClient.setQueryData(getGetAcquisitionStrategyQueryKey(saved.id), saved);
          void queryClient.invalidateQueries({ queryKey: getListAcquisitionStrategiesQueryKey() });
        },
        onError: (failure) => { setError(errMsg(failure)); setRetryAction({ label: t('Riprova salvataggio', 'Reintentar guardado'), run: () => persist(next, status) }); },
      });
    }, 550);
  };
  const patch = (change: Partial<AcquisitionStrategy> & { data?: AcquisitionStrategyData }) => {
    if (!draft) return;
    persist({ ...draft, ...change, data: change.data ?? draft.data });
  };
  const setData = (change: Partial<AcquisitionStrategyData>) => {
    if (!draft) return;
    patch({ data: { ...draft.data, ...change } });
  };
  const step = Math.max(1, Math.min(7, draft?.currentStep ?? 1));
  const updateNiche = (id: string, updateFields: Partial<AcquisitionNiche>) => {
    if (!draft) return;
    setData({ niches: draft.data.niches.map((n) => n.id === id ? { ...n, ...updateFields } : n) });
  };
  const updateOffer = (nicheId: string, offerId: string, changes: Partial<AcquisitionOffer>) => {
    const niche = draft?.data.niches.find((n) => n.id === nicheId);
    if (niche) updateNiche(nicheId, { offers: (niche.offers ?? []).map((o) => o.id === offerId ? { ...o, ...changes } : o) });
  };
  const addNiche = () => {
    if (!draft || !newNiche.trim() || draft.data.niches.length >= 20) return;
    const niche: AcquisitionNiche = { id: uid(), name: newNiche.trim(), audienceEstimate: null, audienceSource: '', analysis: null, offers: [] };
    setData({ niches: [...draft.data.niches, niche] });
    setNewNiche('');
  };
  const analyseNiche = (niche: AcquisitionNiche) => {
    if (!draft) return;
    setError('');
    setRetryAction(null);
    setDuplicateLink(null);
    analyze.mutate({ strategyId: draft.id, data: { nicheId: niche.id } }, {
      onSuccess: (result) => {
        if (result.strategy?.data) {
          setDraft(result.strategy);
          queryClient.setQueryData(getGetAcquisitionStrategyQueryKey(draft.id), result.strategy);
        }
        toast({ title: t('Analisi aggiornata: verifica le ipotesi', 'Análisis actualizado: revisa las hipótesis') });
      },
      onError: (failure) => { setError(errMsg(failure)); setRetryAction({ label: t('Riprova analisi', 'Reintentar análisis'), run: () => analyseNiche(niche) }); },
    });
  };
  const makeOffers = (niche: AcquisitionNiche) => {
    if (!draft) return;
    setError('');
    setRetryAction(null);
    setDuplicateLink(null);
    generateOffers.mutate({ strategyId: draft.id, data: { nicheId: niche.id, count: offerCount } }, {
      onSuccess: (result) => {
        if (result.strategy?.data) {
          setDraft(result.strategy);
          queryClient.setQueryData(getGetAcquisitionStrategyQueryKey(draft.id), result.strategy);
        }
        toast({ title: t('Offerte generate come ipotesi modificabili', 'Propuestas generadas como hipótesis editables') });
      },
      onError: (failure) => { setError(errMsg(failure)); setRetryAction({ label: t('Riprova generazione', 'Reintentar generación'), run: () => makeOffers(niche) }); },
    });
  };
  const buildLandingPrompt = () => {
    if (!draft) return;
    const lp = draft.data.landingPage;
    const niche = draft.data.niches.find((n) => n.id === lp.nicheId);
    const offer = niche?.offers?.find((o) => o.id === draft.data.selectedOfferId) ?? niche?.offers?.[0];
    const spanish = lp.language === 'es';
    const promptText = buildAcquisitionLandingPrompt({
      agencyName: lp.agencyName,
      language: lp.language,
      mode: lp.mode,
      niche: niche?.name ?? '',
      problems: draft.data.selectedProblems.map((id) => {
        const problem = PROBLEMS.find((item) => item.id === id);
        return problem ? (spanish ? problem.es : problem.it) : '';
      }).filter(Boolean),
      customProblem: draft.data.customProblem,
      offer: offer ? {
        title: offer.title,
        solution: offer.solution,
        expectedResult: offer.expectedResult,
        deliverables: offer.deliverables,
      } : null,
    });
    setData({ landingPage: { ...lp, prompt: promptText } });
  };
  const savePrompt = () => {
    if (!draft || !draft.data.landingPage.prompt.trim()) return;
    setError('');
    setRetryAction(null);
    setDuplicateLink(null);
    const input: RecordInput = { kind: 'prompt', title: `${t('Pagina di acquisizione', 'Página de captación')} · ${draft.title}`, objective: t('Istruzioni per la pagina create dalla strategia di acquisizione.', 'Instrucciones para la página creadas desde la estrategia de captación.'), context: draft.data.landingPage.nicheId ? draft.data.niches.find((n) => n.id === draft.data.landingPage.nicheId)?.name : '', audience: draft.data.landingPage.language, tone: t('Pratico, chiaro, senza promesse non verificate.', 'Práctico, claro, sin promesas no verificadas.'), content: draft.data.landingPage.prompt, format: t('Guida per pagina di acquisizione', 'Guía para página de captación') };
    const onSaved = (record: WorkRecord) => {
        setData({ landingPage: { ...draft.data.landingPage, promptRecordId: record.id } });
        void queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'prompt' }) });
        toast({ title: t('Istruzioni salvate nel laboratorio', 'Instrucciones guardadas en el laboratorio') });
    };
    const onError = (failure: unknown) => {
      const existingId = duplicateRecordIdFromError(failure);
      if (existingId) {
        setData({ landingPage: { ...draft.data.landingPage, promptRecordId: existingId } });
        setDuplicateLink({ href: `/prompts?open=${encodeURIComponent(existingId)}`, label: t('Apri prompt esistente', 'Abrir prompt existente') });
        setError(t('Questo prompt esiste già. Ho collegato il record esistente.', 'Este prompt ya existe. He vinculado el registro existente.'));
        return;
      }
      setError(errMsg(failure));
      setRetryAction({ label: t('Riprova salvataggio prompt', 'Reintentar guardar prompt'), run: () => savePrompt() });
    };
    if (draft.data.landingPage.promptRecordId) {
      updateRecord.mutate({ id: draft.data.landingPage.promptRecordId, data: input }, { onSuccess: onSaved, onError });
    } else createRecord.mutate({ data: input }, { onSuccess: onSaved, onError });
  };
  const finish = (saveOpportunity = false) => {
    if (!draft) return;
    setError('');
    setRetryAction(null);
    setDuplicateLink(null);
    if (!draft.projectId || !draft.data.landingPage.promptRecordId) {
      setError(t('Per salvare, seleziona un progetto e collega le istruzioni per la pagina.', 'Para guardar, selecciona un proyecto y vincula las instrucciones de la página.'));
      return;
    }
    update.mutate({ strategyId: draft.id, data: { title: draft.title || t('Strategia acquisizione', 'Estrategia de adquisición'), currentStep: 7, status: 'saved', projectId: draft.projectId, data: draft.data } }, {
      onSuccess: (saved) => {
        setDraft(saved);
        setSavedAt(new Date());
        queryClient.setQueryData(getGetAcquisitionStrategyQueryKey(saved.id), saved);
        void queryClient.invalidateQueries({ queryKey: getListAcquisitionStrategiesQueryKey() });
        if (saveOpportunity) {
          if (opportunitySubmitLock.current) return;
          opportunitySubmitLock.current = true;
          createRecord.mutate({ data: {
            kind: 'opportunity',
            title: oppTitle.trim(),
            status: 'new',
            source: 'acquisition-strategy',
            need: t('Ipotesi da strategia di acquisizione: ', 'Hipótesis de estrategia de adquisición: ') + saved.title,
            nextAction: oppNextAction.trim(),
            nextActionDate: oppNextActionDate,
            interestedService: saved.data.niches.find((n) => n.offers?.some((o) => o.id === saved.data.selectedOfferId))?.offers?.find((o) => o.id === saved.data.selectedOfferId)?.title ?? '',
            ...(saved.projectId ? { projectId: saved.projectId } : {}),
            estimatedValue: saved.data.niches.flatMap((n) => n.offers ?? []).find((o) => o.id === saved.data.selectedOfferId)?.setupPrice ?? 0,
          } }, {
            onSuccess: (created) => {
              void queryClient.invalidateQueries({ queryKey: getListRecordsQueryKey() });
              setOppConfirmed(false);
        toast({ title: t('Opportunità creata', 'Oportunidad creada') });
              setLocation(`/opportunities?open=${encodeURIComponent(created.id)}`);
            },
            onError: (failure) => {
              const existingId = duplicateRecordIdFromError(failure);
              if (existingId) {
                opportunitySubmitLock.current = false;
                setDuplicateLink({ href: `/opportunities?open=${encodeURIComponent(existingId)}`, label: t('Apri opportunità esistente', 'Abrir oportunidad existente') });
                setError(t('Opportunità già esistente.', 'La oportunidad ya existe.'));
                return;
              }
              opportunitySubmitLock.current = false;
              setError(errMsg(failure));
              setRetryAction({ label: t('Riprova creazione opportunità', 'Reintentar creación de oportunidad'), run: () => finish(true) });
            },
          });
        } else toast({ title: t('Strategia salvata', 'Estrategia guardada') });
      },
      onError: (failure) => {
        const existingId = duplicateRecordIdFromError(failure);
        if (saveOpportunity && existingId) {
          setDuplicateLink({ href: `/opportunities?open=${encodeURIComponent(existingId)}`, label: t('Apri opportunità esistente', 'Abrir oportunidad existente') });
          setError(t('Questa opportunità esiste già.', 'Esta oportunidad ya existe.'));
          return;
        }
        setError(errMsg(failure));
        setRetryAction({ label: t('Riprova salvataggio finale', 'Reintentar guardado final'), run: () => finish(saveOpportunity) });
      },
    });
  };
  const openBusinessScraper = () => {
    if (!draft) return;
    if (timer.current) clearTimeout(timer.current);
    setError('');
    setRetryAction(null);
    update.mutate({
      strategyId: draft.id,
      data: {
        title: draft.title || t('Nuova strategia', 'Nueva estrategia'),
        currentStep: draft.currentStep,
        status: draft.status,
        projectId: draft.projectId,
        data: draft.data,
      },
    }, {
      onSuccess: (saved) => {
        setDraft(saved);
        setSavedAt(new Date());
        queryClient.setQueryData(getGetAcquisitionStrategyQueryKey(saved.id), saved);
        void queryClient.invalidateQueries({ queryKey: getListAcquisitionStrategiesQueryKey() });
        setLocation(`/business-scraper?strategyId=${encodeURIComponent(saved.id)}`);
      },
      onError: (failure) => {
        setError(errMsg(failure));
        setRetryAction({ label: t('Riprova e continua', 'Reintentar y continuar'), run: openBusinessScraper });
      },
    });
  };
  const saveStatus = update.isPending ? t('Salvataggio…', 'Guardando…') : savedAt ? t(`Salvato ${savedAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`, `Guardado ${savedAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`) : t('Bozza salvata automaticamente', 'Borrador guardado automáticamente');
  if (isList) return <div>
    <PageHeader kicker={t('Strumento interno', 'Herramienta interna')} title={t('Strategia di acquisizione', 'Estrategia de captación')} desc={t('Ipotesi chiare, decisioni rapide. Nessun numero senza una fonte.', 'Hipótesis claras, decisiones rápidas. Ninguna cifra sin fuente.')} />
    <div className="mb-5 flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{t('Le strategie restano private e riprendibili in ogni momento.', 'Las estrategias son privadas y puedes retomarlas en cualquier momento.')}</p>
      <Button onClick={() => setLocation('/acquisition-strategy/new')} data-testid="button-new-strategy"><Plus className="mr-2 h-4 w-4" />{t('Nuova strategia', 'Nueva estrategia')}</Button>
    </div>
    {strategies.isError && <div className="panel p-5" role="alert" data-testid="state-strategy-error"><p>{t('Impossibile caricare le strategie.', 'No se pudieron cargar las estrategias.')}</p><Button variant="outline" className="mt-3" onClick={() => strategies.refetch()} data-testid="button-retry-strategies">{t('Riprova', 'Reintentar')}</Button></div>}
    {strategies.isLoading && <div className="space-y-3">{[0, 1, 2].map((x) => <Skeleton key={x} className="h-24 w-full" />)}</div>}
    {!strategies.isLoading && !strategies.isError && (strategies.data ?? []).length === 0 && <div className="panel p-8 text-center" data-testid="state-strategy-empty"><div className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-primary/30 bg-primary/10"><Sparkles className="h-5 w-5 text-primary" /></div><h2 className="mt-4 text-lg font-semibold">{t('Parti da una domanda concreta', 'Empieza con una pregunta concreta')}</h2><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">{t('Definisci un problema, confronta nicchie e crea offerte verificabili.', 'Define un problema, compara nichos y crea ofertas verificables.')}</p><Button className="mt-5" onClick={() => setLocation('/acquisition-strategy/new')} data-testid="button-empty-new">{t('Avvia il wizard', 'Iniciar asistente')}</Button></div>}
    <div className="space-y-3">{(strategies.data ?? []).map((item) => <button type="button" key={item.id} onClick={() => setLocation(`/acquisition-strategy/${item.id}`)} className="panel flex w-full items-center gap-4 p-4 text-left transition-colors hover:border-primary/40" data-testid={`strategy-row-${item.id}`}><span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-primary/20 bg-primary/10 text-primary"><FileText className="h-4 w-4" /></span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{item.title}</span><span className="mt-1 block text-xs text-muted-foreground">{item.data.niches.length} {t('nicchie', 'nichos')} · {t('passo', 'paso')} {item.currentStep} / 7 · {new Date(item.updatedAt).toLocaleDateString(locale)}</span></span><span className="rounded border border-border px-2 py-1 font-mono text-[10px] uppercase text-muted-foreground">{item.status === 'saved' ? t('Salvata', 'Guardada') : t('Bozza', 'Borrador')}</span><ArrowRight className="h-4 w-4 text-primary" /></button>)}</div>
  </div>;

  if (isNew || create.isPending) return <div className="panel mx-auto max-w-xl p-6" data-testid="state-create-strategy"><Skeleton className="h-5 w-48" /><Skeleton className="mt-4 h-3 w-full" /><p className="mt-4 text-sm text-muted-foreground">{t('Creazione bozza persistente…', 'Creando borrador persistente…')}</p>{error && <p role="alert" className="mt-3 text-sm text-destructive">{error}<Button className="ml-3" variant="outline" onClick={() => { creating.current = false; setError(''); setLocation('/acquisition-strategy'); window.setTimeout(() => setLocation('/acquisition-strategy/new'), 0); }} data-testid="button-retry-create">{t('Riprova', 'Reintentar')}</Button></p>}</div>;
  if (detail.isLoading || (!draft && !detail.isError)) return <div className="space-y-4" data-testid="state-strategy-loading"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-36 w-full" /><Skeleton className="h-48 w-full" /></div>;
  if (detail.isError || !draft) return <div className="panel p-6" role="alert" data-testid="state-strategy-load-error"><p>{t('Strategia non disponibile.', 'Estrategia no disponible.')}</p><Button className="mt-3" variant="outline" onClick={() => detail.refetch()} data-testid="button-retry-strategy">{t('Riprova', 'Reintentar')}</Button></div>;

  return <div className="space-y-5" data-testid="acquisition-wizard">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><button type="button" onClick={() => setLocation('/acquisition-strategy')} className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" data-testid="link-back-strategies"><ArrowLeft className="h-3.5 w-3.5" />{t('Tutte le strategie', 'Todas las estrategias')}</button><PageHeader kicker={t('Pianificazione guidata · 7 passi', 'Planificación guiada · 7 pasos')} title={draft.title} desc={t('Un piano di lavoro, non una previsione. Rivedi ogni ipotesi.', 'Un plan de trabajo, no una predicción. Revisa cada hipótesis.')} /></div>
      <div className="mt-8 inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1.5 font-mono text-[11px] text-muted-foreground" role="status" data-testid="status-autosave"><span className={`h-1.5 w-1.5 rounded-full ${update.isPending ? 'bg-amber-400' : 'bg-primary'}`} />{saveStatus}</div>
    </div>
    <section className="panel p-4" aria-label={t('Avanzamento strategia', 'Progreso de estrategia')} data-testid="wizard-progress">
      <div className="mb-3 flex items-center justify-between"><span className="kicker">{t('Avanzamento', 'Progreso')}</span><span className="font-mono text-xs text-primary">{String(step).padStart(2, '0')} / 07</span></div>
      <div className="mb-3 h-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(step / 7) * 100}%` }} /></div>
      <div className="grid grid-cols-4 gap-1 sm:grid-cols-7">{STEPS.map((_, i) => <button type="button" key={i} onClick={() => patch({ currentStep: i + 1 })} className={`min-h-9 rounded px-1 text-left text-[10px] transition-colors sm:text-xs ${step === i + 1 ? 'bg-primary/10 text-primary' : step > i + 1 ? 'text-foreground' : 'text-muted-foreground hover:bg-muted/50'}`} data-testid={`wizard-step-${i + 1}`} aria-current={step === i + 1 ? 'step' : undefined}><span className="mr-1 font-mono">{i + 1}</span>{t(STEPS[i][0], STEPS[i][1])}</button>)}</div>
    </section>
    {error && <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert" data-testid="text-wizard-error"><span>{error}</span>{retryAction && <Button size="sm" variant="outline" className="ml-3" onClick={() => { const retry = retryAction.run; setRetryAction(null); setError(''); retry(); }} data-testid="button-retry-operation"><RotateCcw className="mr-1.5 h-3.5 w-3.5" />{retryAction.label}</Button>}{duplicateLink && <Link href={duplicateLink.href} className="ml-3 inline-flex items-center gap-1 underline" data-testid="link-existing-duplicate">{duplicateLink.label}<ExternalLink className="h-3 w-3" /></Link>}<button type="button" onClick={() => { setError(''); setRetryAction(null); setDuplicateLink(null); }} className="ml-3 underline" data-testid="button-dismiss-error">{t('Chiudi', 'Cerrar')}</button></div>}

    {step === 1 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-problems"><div><p className="kicker">01 · {t('Problema', 'Problema')}</p><h2 className="mt-1 text-xl font-semibold">{t('Dove si inceppa la crescita?', '¿Dónde se atasca el crecimiento?')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('Scegli fino a quattro aree. Sono punti di partenza, non diagnosi.', 'Elige hasta cuatro áreas. Son puntos de partida, no diagnósticos.')}</p></div><div className="grid gap-2 sm:grid-cols-2">{PROBLEMS.map((p) => { const selected = draft.data.selectedProblems.includes(p.id); return <button type="button" key={p.id} aria-pressed={selected} onClick={() => { const current = draft.data.selectedProblems; if (!selected && current.length >= 4) return; setData({ selectedProblems: selected ? current.filter((x) => x !== p.id) : [...current, p.id] }); }} className={`flex min-h-16 items-start gap-3 rounded-md border p-3 text-left transition-colors ${selected ? 'border-primary/50 bg-primary/10' : 'border-border bg-background/30 hover:border-primary/30'}`} data-testid={`problem-${p.id}`}><span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border ${selected ? 'border-primary bg-primary text-primary-foreground' : 'border-input'}`}>{selected && <Check className="h-3 w-3" />}</span><span><span className="block text-sm font-medium">{t(p.it, p.es)}</span><span className="mt-1 block text-xs text-muted-foreground">{t(p.hint, p.hintEs)}</span></span></button>; })}</div><p className="font-mono text-xs text-muted-foreground" data-testid="text-problem-count">{draft.data.selectedProblems.length} / 4</p><Field label={t('Altro problema (facoltativo)', 'Otro problema (opcional)')}><Textarea rows={3} maxLength={500} value={draft.data.customProblem} onChange={(e) => setData({ customProblem: e.target.value })} placeholder={t('Descrivi un attrito osservabile…', 'Describe una fricción observable…')} data-testid="input-custom-problem" /></Field></section>}

    {step === 2 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-niches"><div><div className="flex items-start justify-between gap-3"><div><p className="kicker">02 · {t('Mercato', 'Mercado')}</p><h2 className="mt-1 text-xl font-semibold">{t('Scegli nicchie da verificare', 'Elige nichos para validar')}</h2></div><p className="shrink-0 font-mono text-xs text-muted-foreground" data-testid="text-niche-count">{draft.data.niches.length} / 20 {draft.data.niches.length === 1 ? t('nicchia', 'nicho') : t('nicchie', 'nichos')}</p></div><p className="mt-1 text-sm text-muted-foreground">{t('Stima e fonte sono facoltative; il mercato non verrà dedotto automaticamente.', 'La estimación y la fuente son opcionales; el mercado no se inferirá automáticamente.')}</p></div><div className="flex gap-2"><Input value={newNiche} maxLength={160} onChange={(e) => setNewNiche(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNiche(); } }} placeholder={t('Es. studi dentistici indipendenti', 'Ej. clínicas dentales independientes')} aria-label={t('Nome nicchia', 'Nombre del nicho')} data-testid="input-new-niche" /><Button onClick={addNiche} disabled={!newNiche.trim()} data-testid="button-add-niche"><Plus className="mr-1 h-4 w-4" />{t('Aggiungi', 'Añadir')}</Button></div>
      {!draft.data.niches.length && <div className="rounded-md border border-dashed border-border p-7 text-center text-sm text-muted-foreground" data-testid="state-niche-empty">{t('Aggiungi una nicchia per iniziare il confronto.', 'Añade un nicho para empezar la comparación.')}</div>}
      <div className="space-y-3">{draft.data.niches.map((niche) => <div key={niche.id} className="rounded-md border border-border bg-background/25 p-4" data-testid={`niche-card-${niche.id}`}><div className="flex items-start gap-2"><Input aria-label={t('Nome nicchia', 'Nombre del nicho')} value={niche.name} onChange={(e) => updateNiche(niche.id, { name: e.target.value })} data-testid={`input-niche-name-${niche.id}`} /><Button variant="ghost" size="icon" aria-label={t('Rimuovi nicchia', 'Eliminar nicho')} onClick={() => setData({ niches: draft.data.niches.filter((n) => n.id !== niche.id) })} data-testid={`button-remove-niche-${niche.id}`}><Trash2 className="h-4 w-4" /></Button></div><div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label={t('Stima pubblico (facoltativa)', 'Estimación de audiencia (opcional)')}><Input type="number" min="0" value={niche.audienceEstimate ?? ''} onChange={(e) => updateNiche(niche.id, { audienceEstimate: e.target.value ? Number(e.target.value) : null })} data-testid={`input-audience-${niche.id}`} /></Field><Field label={t('Fonte fornita da te', 'Fuente aportada por ti')}><Input value={niche.audienceSource ?? ''} onChange={(e) => updateNiche(niche.id, { audienceSource: e.target.value })} placeholder={t('URL, report o nota interna', 'URL, informe o nota interna')} data-testid={`input-audience-source-${niche.id}`} /></Field></div><p className="mt-2 text-xs text-muted-foreground" data-testid={`text-market-size-${niche.id}`}>{niche.audienceEstimate !== null && niche.audienceEstimate !== undefined && niche.audienceSource?.trim() ? t(`Stima inserita: ${niche.audienceEstimate.toLocaleString(locale)} · fonte: ${niche.audienceSource}`, `Estimación introducida: ${niche.audienceEstimate.toLocaleString(locale)} · fuente: ${niche.audienceSource}`) : t('Dimensione mercato non disponibile: inserisci una stima e la relativa fonte.', 'Tamaño de mercado no disponible: introduce una estimación y su fuente.')}</p></div>)}</div></section>}

    {step === 3 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-analysis">
      <div>
        <p className="kicker">03 · {t('Analisi', 'Análisis')}</p>
        <h2 className="mt-1 text-xl font-semibold">{t('Analisi orientativa', 'Análisis orientativo')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('L’IA propone spunti da verificare con conversazioni e dati reali.', 'La IA propone ideas para comprobar con conversaciones y datos reales.')}</p>
      </div>
      {aiUnavailableNote}
      {!draft.data.niches.length && <p className="rounded-md border border-dashed border-border p-5 text-sm text-muted-foreground">{t('Aggiungi una nicchia al passaggio precedente.', 'Añade un nicho en el paso anterior.')}</p>}
      {draft.data.niches.map((niche) => <article key={niche.id} className="rounded-md border border-border p-4" data-testid={`analysis-${niche.id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{niche.name}</h3>
          <Button variant="outline" size="sm" onClick={() => analyseNiche(niche)} disabled={analyze.isPending || aiUnavailable} data-testid={`button-analyze-${niche.id}`}><Sparkles className="mr-2 h-3.5 w-3.5" />{analyze.isPending ? t('Analisi…', 'Analizando…') : t('Genera analisi', 'Generar análisis')}</Button>
        </div>
        {niche.analysis ? <div className="mt-4 space-y-3">
          <div className="rounded bg-primary/5 p-3 text-sm">{niche.analysis.summary}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><h4 className="kicker">{t('Problemi ricorrenti', 'Problemas frecuentes')}</h4><ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">{niche.analysis.commonProblems.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
            <div><h4 className="kicker">{t('Segnali commerciali', 'Señales comerciales')}</h4><ul className="mt-2 list-inside list-disc space-y-1 text-sm text-muted-foreground">{niche.analysis.commercialSignals.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          </div>
          <div><h4 className="kicker">{t('Ipotesi da verificare', 'Hipótesis por validar')}</h4><ul className="mt-2 space-y-2">{niche.analysis.hypotheses.map((item, index) => <li key={index} className="rounded border border-border/70 px-3 py-2 text-sm" data-testid={`hypothesis-${niche.id}-${index}`}>{item}</li>)}</ul></div>
          <p className="font-mono text-[10px] uppercase text-amber-300">{t('Spunto IA · non è un dato di mercato', 'Idea de IA · no es un dato de mercado')}</p>
        </div> : <p className="mt-3 text-sm text-muted-foreground">{t('Nessuna analisi ancora. Non verranno aggiunti dati esterni.', 'Aún no hay análisis. No se añadirán datos externos.')}</p>}
      </article>)}
    </section>}
    {step === 3 && draft.data.niches.some((niche) => niche.analysis) && <section className="panel p-4" data-testid="analysis-opportunity-summary">
      <p className="kicker">{t('Potenziale di mercato · ipotesi IA', 'Potencial de mercado · hipótesis de IA')}</p>
      <div className="mt-3 flex flex-wrap gap-2">{draft.data.niches.filter((niche) => niche.analysis).map((niche) => <span key={niche.id} className="rounded-md border border-primary/25 bg-primary/5 px-3 py-2 text-sm" data-testid={`opportunity-potential-${niche.id}`}><strong>{niche.name}</strong><span className="ml-2 text-primary">{niche.analysis?.opportunityPotential === 'high' ? t('Alto', 'Alto') : niche.analysis?.opportunityPotential === 'medium' ? t('Medio', 'Medio') : t('Basso', 'Bajo')}</span><span className="ml-2 text-xs text-muted-foreground">{t('indicazione qualitativa, da verificare', 'indicación cualitativa, por comprobar')}</span></span>)}</div>
    </section>}

    {step === 4 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-offers">
      <div>
        <p className="kicker">04 · {t('Proposte', 'Propuestas')}</p>
        <h2 className="mt-1 text-xl font-semibold">{t('Crea proposte concrete', 'Crea propuestas concretas')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('Da 2 a 4 proposte per nicchia. Prezzi e risultati sono ipotesi modificabili, non promesse.', 'De 2 a 4 propuestas por nicho. Precios y resultados son hipótesis editables, no promesas.')}</p>
      </div>
      {aiUnavailableNote}
      <div className="flex items-center gap-3">
        <label className="text-sm" htmlFor="offer-count">{t('Numero di proposte IA', 'Número de propuestas de IA')}</label>
        <select id="offer-count" className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={offerCount} onChange={(event) => setOfferCount(Number(event.target.value))} data-testid="select-offer-count">{[2, 3, 4].map((count) => <option key={count}>{count}</option>)}</select>
      </div>
      {draft.data.niches.map((niche) => <article key={niche.id} className="rounded-md border border-border p-4" data-testid={`offers-${niche.id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{niche.name}</h3>
          <Button variant="outline" size="sm" onClick={() => makeOffers(niche)} disabled={generateOffers.isPending || aiUnavailable} data-testid={`button-generate-offers-${niche.id}`}><Sparkles className="mr-2 h-3.5 w-3.5" />{generateOffers.isPending ? t('Generazione…', 'Generando…') : t('Genera proposte', 'Generar propuestas')}</Button>
        </div>
        {(niche.offers ?? []).map((offer) => <div key={offer.id} className="mt-3 space-y-3 rounded-md bg-muted/20 p-3" data-testid={`offer-card-${offer.id}`}>
          <Field label={t('Nome della proposta', 'Nombre de la propuesta')}><Input value={offer.title} onChange={(event) => updateOffer(niche.id, offer.id, { title: event.target.value })} data-testid={`input-offer-title-${offer.id}`} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Esigenza', 'Necesidad')}><Textarea rows={2} value={offer.problem} onChange={(event) => updateOffer(niche.id, offer.id, { problem: event.target.value })} data-testid={`input-offer-problem-${offer.id}`} /></Field>
            <Field label={t('Soluzione', 'Solución')}><Textarea rows={2} value={offer.solution} onChange={(event) => updateOffer(niche.id, offer.id, { solution: event.target.value })} data-testid={`input-offer-solution-${offer.id}`} /></Field>
            <Field label={t('Risultato atteso (ipotesi)', 'Resultado esperado (hipótesis)')}><Textarea rows={2} value={offer.expectedResult} onChange={(event) => updateOffer(niche.id, offer.id, { expectedResult: event.target.value })} data-testid={`input-offer-result-${offer.id}`} /></Field>
            <Field label={t('Elementi inclusi (separati da virgola)', 'Elementos incluidos (separados por coma)')}><Input value={offer.deliverables.join(', ')} onChange={(event) => updateOffer(niche.id, offer.id, { deliverables: event.target.value.split(',').map((value) => value.trim()).filter(Boolean).slice(0, 8) })} data-testid={`input-offer-deliverables-${offer.id}`} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Costo di avvio (€) · ipotesi', 'Puesta en marcha (€) · hipótesis')}><Input type="number" min="0" value={offer.setupPrice} onChange={(event) => updateOffer(niche.id, offer.id, { setupPrice: Number(event.target.value) })} data-testid={`input-offer-setup-${offer.id}`} /></Field>
            <Field label={t('Costo mensile (€) · ipotesi', 'Cuota mensual (€) · hipótesis')}><Input type="number" min="0" value={offer.recurringPrice} onChange={(event) => updateOffer(niche.id, offer.id, { recurringPrice: Number(event.target.value) })} data-testid={`input-offer-monthly-${offer.id}`} /></Field>
          </div>
          <label className="flex items-center gap-2 text-xs"><input type="radio" name="chosen-offer" checked={draft.data.selectedOfferId === offer.id} onChange={() => setData({ selectedOfferId: offer.id })} data-testid={`radio-select-offer-${offer.id}`} />{t('Usa per pagina di acquisizione e simulazione', 'Usar para página de captación y simulación')}</label>
        </div>)}
        {!niche.offers?.length && <p className="mt-3 text-sm text-muted-foreground">{t('Nessuna proposta ancora. Puoi generarla o aggiungerla in seguito.', 'Aún no hay propuestas. Puedes generarlas o añadirlas más adelante.')}</p>}
      </article>)}
    </section>}

    {step === 5 && <AcquisitionSimulatorPanel value={draft.data.simulator} onChange={(simulator) => setData({ simulator })} locale={locale} t={t} />}

    {step === 6 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-landing">
      <div>
        <p className="kicker">06 · {t('Messaggio', 'Mensaje')}</p>
        <h2 className="mt-1 text-xl font-semibold">{t('Prepara le istruzioni per la pagina', 'Prepara las instrucciones de la página')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('Contenuti pronti da rivedere e salvare nel laboratorio.', 'Contenido listo para revisar y guardar en el laboratorio.')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Nome agenzia', 'Nombre de agencia')}>
          <Input value={draft.data.landingPage.agencyName} onChange={(e) => setData({ landingPage: { ...draft.data.landingPage, agencyName: e.target.value } })} data-testid="input-landing-agency" />
        </Field>
        <Field label={t('Nicchia', 'Sector')}>
          <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={draft.data.landingPage.nicheId ?? ''} onChange={(e) => setData({ landingPage: { ...draft.data.landingPage, nicheId: e.target.value || null } })} data-testid="select-landing-niche">
            <option value="">{t('Seleziona…', 'Seleccionar…')}</option>
            {draft.data.niches.map((n) => <option value={n.id} key={n.id}>{n.name}</option>)}
          </select>
        </Field>
        <Field label={t('Lingua dei contenuti', 'Idioma del contenido')}>
          <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={draft.data.landingPage.language} onChange={(e) => setData({ landingPage: { ...draft.data.landingPage, language: e.target.value as 'it' | 'es' } })} data-testid="select-landing-language">
            <option value="it">Italiano</option>
            <option value="es">Español</option>
          </select>
        </Field>
        <Field label={t('Tipo di pagina', 'Tipo de página')}>
          <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={draft.data.landingPage.mode} onChange={(e) => setData({ landingPage: { ...draft.data.landingPage, mode: e.target.value as 'service' | 'product' | 'lead_capture' } })} data-testid="select-landing-mode">
            <option value="service">{t('Servizio', 'Servicio')}</option>
            <option value="product">{t('Prodotto', 'Producto')}</option>
            <option value="lead_capture">{t('Acquisizione contatti', 'Captación de contactos')}</option>
          </select>
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={buildLandingPrompt} data-testid="button-compose-landing"><Sparkles className="mr-2 h-4 w-4" />{t('Crea le istruzioni per la pagina', 'Prepara las instrucciones de la página')}</Button>
        <Button variant="outline" onClick={() => copyText(draft.data.landingPage.prompt).then(() => toast({ title: t('Copiato', 'Copiado') }))} disabled={!draft.data.landingPage.prompt} data-testid="button-copy-landing"><Copy className="mr-2 h-4 w-4" />{t('Copia', 'Copiar')}</Button>
        <Button onClick={savePrompt} disabled={!draft.data.landingPage.prompt || createRecord.isPending} data-testid="button-save-prompt"><Save className="mr-2 h-4 w-4" />{createRecord.isPending ? t('Salvataggio…', 'Guardando…') : draft.data.landingPage.promptRecordId ? t('Salvato nel laboratorio', 'Guardado en el laboratorio') : t('Salva nel laboratorio', 'Guardar en el laboratorio')}</Button>
      </div>
      <Field label={t('Istruzioni complete · modificabili', 'Instrucciones completas · editables')}>
        <Textarea rows={16} value={draft.data.landingPage.prompt} onChange={(e) => setData({ landingPage: { ...draft.data.landingPage, prompt: e.target.value } })} placeholder={t('Crea le istruzioni per iniziare…', 'Prepara las instrucciones para empezar…')} className="font-mono text-xs" data-testid="textarea-landing-prompt" />
      </Field>
      <p className="text-xs text-muted-foreground" data-testid="text-prompt-status">{draft.data.landingPage.promptRecordId ? t('Istruzioni collegate al laboratorio.', 'Instrucciones vinculadas al laboratorio.') : t('Non salvate nel laboratorio.', 'Aún no están guardadas en el laboratorio.')}</p>
    </section>}

    {step === 7 && <section className="panel space-y-4 p-4 sm:p-5" data-testid="step-save">
      <div><p className="kicker">07 · {t('Decisione', 'Decisión')}</p><h2 className="mt-1 text-xl font-semibold">{t('Collega la strategia a un progetto', 'Vincula la estrategia a un proyecto')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('Per salvare servono un progetto e le istruzioni per la pagina.', 'Para guardar necesitas un proyecto y las instrucciones de la página.')}</p></div>
      <Field label={t('Titolo strategia', 'Título de estrategia')}><Input value={draft.title} onChange={(e) => patch({ title: e.target.value })} data-testid="input-strategy-title" /></Field>
      <Field label={t('Progetto *', 'Proyecto *')}><select required className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={draft.projectId ?? ''} onChange={(e) => patch({ projectId: e.target.value || null })} data-testid="select-strategy-project"><option value="">{t('Seleziona un progetto', 'Selecciona un proyecto')}</option>{projectRows.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></Field>
      {projectRows.length === 0 && !projects.isLoading && <p className="text-sm text-muted-foreground" data-testid="text-no-crm-projects">{t('Non ci sono progetti disponibili.', 'No hay proyectos disponibles.')} <Link href="/projects" className="text-primary underline" data-testid="link-create-project">{t('Crea un progetto', 'Crear un proyecto')}</Link></p>}
      {projects.isError && <p className="text-xs text-destructive" role="alert">{t('Progetti non caricati; riprova.', 'No se cargaron los proyectos; inténtalo de nuevo.')}</p>}
      <div className="rounded-md border border-border bg-background/25 p-3 text-sm" data-testid="prompt-link-requirement"><span className="kicker">{t('Istruzioni per la pagina', 'Instrucciones de la página')}</span><p className="mt-1">{draft.data.landingPage.promptRecordId ? t('Istruzioni collegate e pronte.', 'Instrucciones vinculadas y listas.') : t('Crea e salva le istruzioni nel passaggio precedente.', 'Prepara y guarda las instrucciones en el paso anterior.')}</p>{draft.data.landingPage.promptRecordId && <Link href={`/prompts?open=${encodeURIComponent(draft.data.landingPage.promptRecordId)}`} className="mt-1 inline-block text-primary underline" data-testid="link-saved-prompt">{t('Apri le istruzioni collegate', 'Abrir las instrucciones vinculadas')}</Link>}</div>
      {missingAudienceSources && <p className="rounded border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-200" role="alert" data-testid="text-audience-source-required">{t('Aggiungi una fonte alle stime inserite o rimuovi i valori prima di salvare.', 'Añade una fuente a las estimaciones o elimina los valores antes de guardar.')}</p>}
      <div className="grid gap-3 sm:grid-cols-3"><div className="rounded border border-border p-3"><p className="kicker">{t('Problemi', 'Problemas')}</p><p className="mt-1 text-lg font-semibold">{draft.data.selectedProblems.length}</p></div><div className="rounded border border-border p-3"><p className="kicker">{t('Nicchie', 'Nichos')}</p><p className="mt-1 text-lg font-semibold">{draft.data.niches.length}</p></div><div className="rounded border border-border p-3"><p className="kicker">{t('Offerte', 'Ofertas')}</p><p className="mt-1 text-lg font-semibold">{draft.data.niches.reduce((sum,n) => sum + (n.offers?.length ?? 0), 0)}</p></div></div>
      <details className="rounded border border-border p-3" data-testid="details-review-strategy"><summary className="cursor-pointer text-sm font-semibold">{t('Riepilogo e dettagli tecnici', 'Resumen y detalles técnicos')}</summary><pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground">{JSON.stringify(draft.data, null, 2)}</pre></details>
      <Button onClick={() => finish(false)} disabled={update.isPending || !draft.projectId || !draft.data.landingPage.promptRecordId || missingAudienceSources} data-testid="button-final-save"><Save className="mr-2 h-4 w-4" />{update.isPending ? t('Salvataggio…', 'Guardando…') : t('Salva strategia', 'Guardar estrategia')}</Button>
      <div className="rounded-md border border-border bg-muted/20 p-4">
        <h3 className="text-sm font-semibold">{t('Continua con la ricerca di aziende', 'Continúa con la búsqueda de empresas')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('La ricerca verrà collegata a questa strategia. I contatti richiederanno revisione e conferma prima dell’importazione.', 'La búsqueda se vinculará a esta estrategia. Los contactos requerirán revisión y confirmación antes de importarse.')}</p>
        <Button className="mt-3" variant="outline" onClick={openBusinessScraper} disabled={update.isPending} data-testid="button-open-business-scraper">
          <ExternalLink className="mr-2 h-4 w-4" />{update.isPending ? t('Salvataggio…', 'Guardando…') : t('Apri Business Scraper', 'Abrir Business Scraper')}
        </Button>
      </div>
      <div className="rounded-md border border-border bg-muted/20 p-4">
        <h3 className="text-sm font-semibold">{t('Crea un’opportunità (facoltativo)', 'Crea una oportunidad (opcional)')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('Richiede un progetto e un prompt collegato; non viene creato nulla senza conferma esplicita.', 'Requiere un proyecto y un prompt vinculado; no se crea nada sin confirmación explícita.')}</p>
        {!oppOpen ? <Button className="mt-3" variant="outline" onClick={() => {
          setOppTitle(draft.title);
          setOppNextAction(t('Validare l’offerta con l’azienda target', 'Validar la oferta con la empresa objetivo'));
          setOppNextActionDate(localDateAfterDays(2));
          setOppConfirmed(false);
          opportunitySubmitLock.current = false;
          setOppOpen(true);
        }} data-testid="button-open-opportunity">{t('Prepara opportunità', 'Preparar oportunidad')}</Button> : <div className="mt-3 space-y-3">
          <Field label={t('Titolo opportunità *', 'Título de oportunidad *')}><Input required value={oppTitle} onChange={(e) => setOppTitle(e.target.value)} data-testid="input-opportunity-title" /></Field>
          <Field label={t('Prossima azione *', 'Próxima acción *')}><Input required value={oppNextAction} onChange={(e) => setOppNextAction(e.target.value)} placeholder={t('Definisci il prossimo passo commerciale', 'Define el próximo paso comercial')} data-testid="input-opportunity-next-action" /></Field>
          <Field label={t('Data prossima azione *', 'Fecha de próxima acción *')}><Input required type="date" min={localDateAfterDays(0)} value={oppNextActionDate} onChange={(e) => setOppNextActionDate(e.target.value)} data-testid="input-opportunity-next-action-date" /></Field>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={oppConfirmed} onChange={(e) => setOppConfirmed(e.target.checked)} data-testid="checkbox-confirm-opportunity" /><span>{t('Confermo la creazione dell’opportunità usando questa ipotesi.', 'Confirmo la creación de la oportunidad a partir de esta hipótesis.')}</span></label>
          <div className="flex flex-wrap gap-2"><Button disabled={!oppConfirmed || !oppTitle.trim() || !oppNextAction.trim() || !oppNextActionDate || createRecord.isPending || update.isPending || opportunitySubmitLock.current || !draft.projectId || !draft.data.landingPage.promptRecordId || missingAudienceSources} onClick={() => finish(true)} data-testid="button-confirm-opportunity">{createRecord.isPending || update.isPending ? t('Creazione…', 'Creando…') : t('Conferma e crea', 'Confirmar y crear')}</Button><Button variant="ghost" onClick={() => { setOppOpen(false); setOppConfirmed(false); }} data-testid="button-cancel-opportunity">{t('Annulla', 'Cancelar')}</Button></div>
        </div>}
      </div>
    </section>}

    <footer className="panel sticky bottom-16 z-10 flex items-center justify-between gap-3 p-3 backdrop-blur md:bottom-4" data-testid="wizard-controls">
      <Button variant="outline" disabled={step === 1} onClick={() => patch({ currentStep: step - 1 })} data-testid="button-step-back"><ArrowLeft className="mr-2 h-4 w-4" />{t('Indietro', 'Atrás')}</Button>
      <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{t('Passo', 'Paso')} {step} / 7</span>
      {step < 7 ? <Button onClick={() => patch({ currentStep: step + 1 })} data-testid="button-step-next">{t('Avanti', 'Siguiente')}<ArrowRight className="ml-2 h-4 w-4" /></Button> : <Button variant="outline" onClick={() => finish(false)} disabled={update.isPending || !draft.projectId || !draft.data.landingPage.promptRecordId || missingAudienceSources} data-testid="button-save-step">{t('Salva strategia', 'Guardar estrategia')}<Save className="ml-2 h-4 w-4" /></Button>}
    </footer>
  </div>;
}
