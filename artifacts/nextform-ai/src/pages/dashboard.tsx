import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useAnimationFrame, useInView, useMotionValue, useSpring } from 'framer-motion';
import {
  getGetSummaryQueryKey, getListActivitiesQueryKey, getListRecordsQueryKey,
  getListLeadInboxQueryKey, useGetSummary, useListActivities, useListRecords, useListLeadInbox,
  useUpdateActivity, getIntegrationAutomations, type ActivityListItem, type WorkRecord,
} from '@workspace/api-client-react';
import { EmptyBlock, ErrorBlock, LoadingRows } from '@/components/kit';
import { Logo3D } from '@/components/logo-3d';
import { useI18n } from '@/lib/i18n';
import { errMsg, kindLabel, kindRoute, oppStatuses } from '@/lib/records';
import { useSignedIn } from '@/lib/use-auth-query';
import { localDateText } from '@/lib/opportunity-automation';
import { openQuickAction } from '@/components/quick-action-center';
import { ArrowLeft, ArrowRight, ArrowUpRight, CalendarPlus, Check, ChevronDown, Inbox, SlidersHorizontal, Target, CalendarCheck } from 'lucide-react';
import { toast } from '@/hooks/use-toast';

/* ───────────────────────── tokens ───────────────────────── */
const CYAN = '#06D8F8';
const OUT = [0.16, 1, 0.3, 1] as const;
const LIVE_MS = 30_000;
const OPEN_STAGES = oppStatuses.filter((s) => s.value !== 'won' && s.value !== 'lost');

function money(value: number, locale: string, compact = false) {
  return new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'it-IT', {
    style: 'currency', currency: 'EUR', maximumFractionDigits: compact ? 1 : 0, notation: compact ? 'compact' : 'standard',
  }).format(value);
}

/* ───────────────────────── rolling digits ───────────────────────── */
function RollingNumber({ value, className = '' }: { value: string; className?: string }) {
  return (
    <span className={'inline-flex tabular-nums ' + className} aria-label={value}>
      {value.split('').map((ch, i) => /\d/.test(ch) ? (
        <span key={i} aria-hidden className="relative inline-block h-[1.1em] overflow-hidden leading-[1.1em]">
          <motion.span className="flex flex-col" initial={{ y: 0 }} animate={{ y: `-${Number(ch) * 1.1}em` }} transition={{ duration: 0.9, ease: OUT }}>
            {Array.from({ length: 10 }, (_, d) => <span key={d} className="h-[1.1em]">{d}</span>)}
          </motion.span>
        </span>
      ) : <span key={i} aria-hidden className="leading-[1.1em]">{ch}</span>)}
    </span>
  );
}

/* ───────────────────────── glass card ───────────────────────── */
function Glass({ title, href, children, className = '', dark = false, from = 'left', delay = 0, testId }: {
  title: string; href?: string; children: ReactNode; className?: string; dark?: boolean; from?: 'left' | 'right'; delay?: number; testId?: string;
}) {
  return (
    <motion.section
      data-testid={testId}
      initial={{ opacity: 0, x: from === 'left' ? -28 : 28 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.7, ease: OUT, delay }}
      whileHover={{ y: -4 }}
      // No backdrop-filter / animated blur: they force a full repaint of the hero on every frame.
      className={'group relative flex flex-col rounded-[22px] border p-5 shadow-[0_20px_50px_-26px_rgba(0,0,0,.6)] ' +
        (dark ? 'border-white/10 bg-[rgba(10,15,27,.78)] ' : 'border-white/15 bg-[rgba(30,44,72,.55)] ') + className}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <h2 className="text-[17px] font-medium tracking-tight text-white">{title}</h2>
        {href && (
          <Link href={href} aria-label={title} className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/20 text-white transition-all duration-500 group-hover:-rotate-45 group-hover:border-transparent group-hover:bg-[#06D8F8] group-hover:text-[#070B13]">
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </div>
      {children}
    </motion.section>
  );
}

/* ───────────────────────── pipeline chart (hatched band) ───────────────────────── */
type StageStat = { value: string; label: string; count: number; total: number; weighted: number };

function PipelineChart({ stages, locale, t }: { stages: StageStat[]; locale: string; t: (it: string, es: string) => string }) {
  const max = Math.max(1, ...stages.map((s) => s.total));
  const best = stages.reduce((b, s, i) => (s.total > stages[b].total ? i : b), 0);
  const [sel, setSel] = useState(best);
  useEffect(() => setSel(best), [best]);
  const W = 100, H = 60, n = stages.length;
  const x = (i: number) => (n === 1 ? W / 2 : 4 + (i * (W - 8)) / (n - 1));
  const yUp = (s: StageStat) => H - 6 - (s.total / max) * (H - 16);
  const yLo = (s: StageStat) => H - 6 - (s.weighted / max) * (H - 16);
  const up = stages.map((s, i) => `${x(i)},${yUp(s)}`);
  const lo = stages.map((s, i) => `${x(i)},${yLo(s)}`).reverse();
  const cur = stages[sel];
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - r.left) / r.width) * W;
    let near = 0;
    stages.forEach((_, i) => { if (Math.abs(x(i) - rel) < Math.abs(x(near) - rel)) near = i; });
    setSel(near);
  };
  const midY = (yUp(cur) + yLo(cur)) / 2;
  return (
    <div className="flex flex-1 flex-col">
      <div className="relative flex-1 cursor-crosshair" onPointerMove={onMove} onPointerLeave={() => setSel(best)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full min-h-[150px] w-full overflow-visible">
          <defs>
            <pattern id="nf-hatch" width="2.2" height="2.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="2.2" stroke="rgba(255,255,255,.5)" strokeWidth="0.5" />
            </pattern>
            <linearGradient id="nf-vline" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={CYAN} /><stop offset="1" stopColor={CYAN} stopOpacity="0" /></linearGradient>
          </defs>
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="rgba(255,255,255,.18)" strokeDasharray="1 1.5" strokeWidth="0.3" vectorEffect="non-scaling-stroke" />
          <motion.g initial={{ clipPath: 'inset(0 100% 0 0)' }} animate={{ clipPath: 'inset(0 0% 0 0)' }} transition={{ duration: 1.2, ease: OUT, delay: 0.4 }}>
            <polygon points={[...up, ...lo].join(' ')} fill="url(#nf-hatch)" />
            <polyline points={up.join(' ')} fill="none" stroke="#fff" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
            <polyline points={lo.join(' ')} fill="none" stroke="rgba(255,255,255,.7)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
          </motion.g>
          <motion.line animate={{ x1: x(sel), x2: x(sel), y1: midY + 3, y2: H - 2 }} transition={{ duration: 0.6, ease: OUT }} stroke="url(#nf-vline)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        </svg>
        {stages.map((s, i) => (
          <span key={s.value}>
            <span className="pointer-events-none absolute h-[6px] w-[6px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" style={{ left: `${x(i)}%`, top: `${(yUp(s) / H) * 100}%` }} />
            <span className="pointer-events-none absolute h-[6px] w-[6px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80" style={{ left: `${x(i)}%`, top: `${(yLo(s) / H) * 100}%` }} />
          </span>
        ))}
        <motion.div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-[#06D8F8] px-2.5 py-1 text-[12px] font-semibold text-[#070B13] shadow-[0_0_20px_rgba(6,216,248,.45)]"
          initial={{ scale: 0 }} animate={{ left: `${x(sel)}%`, top: `${(midY / H) * 100}%`, scale: 1 }} transition={{ duration: 0.6, ease: OUT, scale: { delay: 1, type: 'spring' } }}>
          {cur.count} · {money(cur.total, locale, true)}
        </motion.div>
        <motion.span className="pointer-events-none absolute bottom-0 h-2.5 w-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-[#06D8F8] shadow-[0_0_0_4px_rgba(6,216,248,.2)]"
          animate={{ left: `${x(sel)}%` }} transition={{ duration: 0.6, ease: OUT }} />
      </div>
      <div className="relative mt-3 h-4 text-[10.5px] text-white/55">
        {stages.map((s, i) => (
          <span key={s.value} className={'absolute -translate-x-1/2 whitespace-nowrap transition-colors ' + (i === sel ? 'font-semibold text-[#06D8F8]' : '')} style={{ left: `${x(i)}%` }}>
            {i === sel || n <= 4 ? s.label : s.label.slice(0, 4) + '.'}
          </span>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-white/45">{t('Linea alta: valore stimato · linea bassa: valore ponderato', 'Línea alta: valor estimado · línea baja: valor ponderado')}</p>
    </div>
  );
}

/* ───────────────────────── probability ring ───────────────────────── */
function Ring({ value, label }: { value: number; label: string }) {
  const C = 2 * Math.PI * 45;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    let raf = 0; const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 1400);
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <div className="relative h-[96px] w-[96px] shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r="45" fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="7" />
        <motion.circle cx="50" cy="50" r="45" fill="none" stroke={CYAN} strokeWidth="7" strokeLinecap="round" strokeDasharray={C}
          initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C * (1 - value / 100) }} transition={{ duration: 1.4, ease: 'easeOut' }}
          style={{ filter: 'drop-shadow(0 0 6px rgba(6,216,248,.6))' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[26px] font-semibold leading-none text-white">{shown}<span className="text-[12px] text-white/60">%</span></span>
        <span className="mt-1 text-[9.5px] uppercase tracking-[0.12em] text-white/55">{label}</span>
      </div>
    </div>
  );
}

/* ───────────────────────── dropdown pill ───────────────────────── */
function Pill<T extends string>({ label, options, value, onChange, testId }: {
  label: string; options: { value: T; label: string; count: number }[]; value: T; onChange: (v: T) => void; testId: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const current = options.find((o) => o.value === value);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} data-testid={testId} aria-expanded={open}
        className="flex h-10 items-center gap-2 overflow-hidden rounded-full border border-white/20 px-4 text-[13px] text-white transition-colors hover:border-white/40">
        <span className="text-white/50">{label}:</span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={value} initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ duration: 0.35, ease: OUT }}>{current?.label}</motion.span>
        </AnimatePresence>
        <ChevronDown className={'h-3.5 w-3.5 transition-transform ' + (open ? 'rotate-180' : '')} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul initial={{ clipPath: 'inset(0 0 100% 0 round 16px)' }} animate={{ clipPath: 'inset(0 0 0% 0 round 16px)' }} exit={{ clipPath: 'inset(0 0 100% 0 round 16px)' }}
            transition={{ duration: 0.5, ease: OUT }}
            className="absolute left-0 top-12 z-30 min-w-[220px] rounded-2xl border border-white/10 bg-[rgba(12,17,29,.96)] p-1.5 backdrop-blur-xl">
            {options.map((o) => (
              <li key={o.value}>
                <button type="button" onClick={() => { onChange(o.value); setOpen(false); }}
                  className={'flex w-full items-center justify-between gap-4 rounded-xl px-3 py-2 text-left text-[13px] transition-colors hover:bg-white/5 ' + (o.value === value ? 'text-[#06D8F8]' : 'text-white/85')}>
                  <span className="flex items-center gap-2">{o.value === value && <span className="h-1.5 w-1.5 rounded-full bg-[#06D8F8]" />}{o.label}</span>
                  <span className="font-mono text-[11px] text-white/40">{o.count}</span>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ───────────────────────── page ───────────────────────── */
type Focus = 'opportunities' | 'activities' | 'leads';
type Urgency = 'all' | 'urgent' | 'missing';
type ValueBand = 'all' | 'small' | 'mid' | 'large';

export default function Dashboard() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const updateActivity = useUpdateActivity();
  const live = { refetchInterval: LIVE_MS };
  const q = useGetSummary({ query: { enabled: signedIn, queryKey: getGetSummaryQueryKey(), ...live } });
  const activities = useListActivities({}, { query: { enabled: signedIn, queryKey: getListActivitiesQueryKey(), refetchOnMount: 'always', ...live } });
  const opportunityParams = { kind: 'opportunity' as const };
  const opportunities = useListRecords(opportunityParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(opportunityParams), refetchOnMount: 'always', ...live },
  });
  const inbox = useListLeadInbox({}, { query: { enabled: signedIn, queryKey: getListLeadInboxQueryKey(), ...live } });
  const d = q.data;
  const today = localDateText();

  /* ── derived data (all real) ── */
  const allOpps = useMemo(() => (opportunities.data ?? []).filter((r) => r.kind === 'opportunity'), [opportunities.data]);
  const openOpps = allOpps.filter((r) => r.status !== 'won' && r.status !== 'lost');
  const acts = activities.data ?? [];
  const dueToday = acts.filter((a) => a.status === 'open' && a.dueDate.slice(0, 10) === today);
  const overdue = acts.filter((a) => a.status === 'open' && a.dueDate.slice(0, 10) < today);
  const newLeads = (inbox.data ?? []).filter((l) => l.status === 'new' || l.status === 'to_verify');
  // Incoming messages (Instagram DMs, email requests) still waiting for confirmation count as new leads too.
  const automations = useQuery({ queryKey: ['integration-automations'], queryFn: () => getIntegrationAutomations(), enabled: signedIn, refetchInterval: signedIn ? 60_000 : false });
  const pendingMessages = (automations.data?.runs ?? []).filter((run) =>
    run.status === 'awaiting_confirmation' && (run.provider === 'instagram' || run.provider === 'whatsapp' || (run.provider === 'email' && run.ruleId === 'email_request_to_lead')));
  const newLeadsCount = newLeads.length + pendingMessages.length;
  const isUrgent = (r: WorkRecord) => !r.nextAction?.trim() || !r.nextActionDate || r.nextActionDate.slice(0, 10) <= today;
  const isMissing = (r: WorkRecord) => !r.nextAction?.trim() || !r.nextActionDate;
  const urgentOpps = openOpps.filter(isUrgent);
  const missingAction = openOpps.filter(isMissing);
  const weightedValue = openOpps.reduce((s, r) => s + (r.estimatedValue ?? 0) * ((r.probability ?? 0) / 100), 0);
  const won = allOpps.filter((r) => r.status === 'won').length;
  const lost = allOpps.filter((r) => r.status === 'lost').length;
  const winRate = won + lost ? won / (won + lost) : null;
  const stages: StageStat[] = OPEN_STAGES.map((s) => {
    const rows = openOpps.filter((r) => (r.status ?? 'new') === s.value);
    return {
      value: s.value, label: t(s.label[0], s.label[1]), count: rows.length,
      total: rows.reduce((a, r) => a + (r.estimatedValue ?? 0), 0),
      weighted: rows.reduce((a, r) => a + (r.estimatedValue ?? 0) * ((r.probability ?? 0) / 100), 0),
    };
  });
  // activities per day: 6 days back … today … 6 days ahead
  const days = Array.from({ length: 13 }, (_, i) => {
    const dt = new Date(`${today}T12:00:00`); dt.setDate(dt.getDate() + i - 6);
    const key = localDateText(dt);
    return { key, count: acts.filter((a) => a.dueDate.slice(0, 10) === key).length, label: dt.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' }) };
  });
  const maxDay = Math.max(1, ...days.map((x) => x.count));
  const loading = opportunities.isLoading || activities.isLoading || inbox.isLoading;

  /* ── hero: mouse glow + logo sway ── */
  const heroRef = useRef<HTMLDivElement>(null);
  const gx = useSpring(useMotionValue(0), { stiffness: 40, damping: 20 });
  const gy = useSpring(useMotionValue(0), { stiffness: 40, damping: 20 });
  const [fast, setFast] = useState(false);
  const speed = useRef(1);
  const phase = useRef(0);
  const sway = useMotionValue(0);
  const reduce = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
  const heroVisible = useInView(heroRef, { margin: '80px' });
  useAnimationFrame((_, delta) => {
    if (reduce || !heroVisible) return;
    speed.current += ((fast ? 2.4 : 1) - speed.current) * 0.06;
    phase.current += (delta / 1000) * speed.current * 0.9;
    sway.set(Math.sin(phase.current) * 26);
  });
  const [bounce, setBounce] = useState(0);

  /* ── lower rail ── */
  const [focus, setFocus] = useState<Focus>('opportunities');
  const [stage, setStage] = useState<string>('all');
  const [urgency, setUrgency] = useState<Urgency>('urgent');
  const [band, setBand] = useState<ValueBand>('all');
  const inBand = (r: WorkRecord, b: ValueBand) => {
    const v = r.estimatedValue ?? 0;
    return b === 'all' || (b === 'small' && v < 5000) || (b === 'mid' && v >= 5000 && v <= 20000) || (b === 'large' && v > 20000);
  };
  const inUrgency = (r: WorkRecord, u: Urgency) => u === 'all' || (u === 'urgent' && isUrgent(r)) || (u === 'missing' && isMissing(r));
  const filteredOpps = openOpps
    .filter((r) => (stage === 'all' || (r.status ?? 'new') === stage) && inUrgency(r, urgency) && inBand(r, band))
    .sort((a, b) => (b.probability ?? 0) * (b.estimatedValue ?? 1) - (a.probability ?? 0) * (a.estimatedValue ?? 1));
  const reset = () => { setStage('all'); setUrgency('urgent'); setBand('all'); setFocus('opportunities'); toast({ title: t('Filtri azzerati', 'Filtros restablecidos') }); };
  const announce = (count: number) => toast({ title: t(`${count} opportunità corrispondono · ordinate per valore ponderato`, `${count} oportunidades coinciden · ordenadas por valor ponderado`) });

  const trackRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const railCount = focus === 'opportunities' ? filteredOpps.length : focus === 'activities' ? dueToday.length : newLeadsCount;
  useEffect(() => { setPage(0); trackRef.current?.scrollTo({ left: 0 }); }, [focus, stage, urgency, band]);
  const slide = (dir: 1 | -1) => {
    const el = trackRef.current; if (!el) return;
    const card = el.querySelector<HTMLElement>('[data-rail-card]');
    const step = (card?.offsetWidth ?? 360) + 20;
    const next = Math.max(0, Math.min(railCount - 1, page + dir));
    if (next === page) { el.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-dir * 24}px)` }, { transform: 'translateX(0)' }], { duration: 500, easing: 'cubic-bezier(.34,1.56,.64,1)' }); return; }
    setPage(next); el.scrollTo({ left: next * step, behavior: 'smooth' });
  };

  const completeActivity = (item: ActivityListItem) => updateActivity.mutate({
    activityId: item.id,
    data: { type: item.type, title: item.title, description: item.description, dueDate: item.dueDate.slice(0, 10), status: 'completed', priority: item.priority },
  }, {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getListActivitiesQueryKey({}) });
      void queryClient.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
      toast({ title: t('Attività completata', 'Actividad completada') });
    },
    onError: () => toast({ title: t('Aggiornamento non riuscito', 'No se pudo actualizar'), variant: 'destructive' }),
  });

  const todayStats: { id: Focus; label: string; n: number; testId: string }[] = [
    { id: 'activities', label: t('Da fare oggi', 'Para hoy'), n: dueToday.length, testId: 'dashboard-overdue-count' },
    { id: 'leads', label: t('Lead nuovi', 'Nuevos leads'), n: newLeadsCount, testId: 'dashboard-new-leads-count' },
    { id: 'opportunities', label: t('Opportunità urgenti', 'Oportunidades urgentes'), n: urgentOpps.length, testId: 'dashboard-urgent-opportunities-count' },
  ];
  const todaySum = todayStats.reduce((s, x) => s + x.n, 0);
  const todayTotal = Math.max(1, todaySum);
  const headline = [t('IL TUO', 'TU'), t('BUSINESS OGGI', 'NEGOCIO HOY')];

  const tag = (text: string, hot = false) => (
    <span className={'rounded-full px-2.5 py-1 text-[11.5px] ' + (hot ? 'bg-[#06D8F8]/15 text-[#06D8F8]' : 'bg-white/[.07] text-white/75')}>{text}</span>
  );

  return (
    <div className="-mt-2" data-testid="dashboard-daily-center">
      {q.isError && <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} />}

      {/* ═════════════ HERO ═════════════ */}
      <motion.div
        ref={heroRef}
        initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: OUT }}
        onPointerMove={(e) => {
          const r = heroRef.current?.getBoundingClientRect(); if (!r) return;
          gx.set(((e.clientX - r.left) / r.width - 0.5) * 60); gy.set(((e.clientY - r.top) / r.height - 0.5) * 40);
        }}
        className="relative isolate overflow-hidden rounded-[28px] border border-white/10 p-5 md:p-7"
        style={{ background: 'radial-gradient(60% 85% at 52% 42%, #12305a 0%, #0c1f3d 38%, #091428 70%, #070B13 100%)' }}
      >
        {/* light + shade + grain (grain without blend mode: blending re-composites the whole hero every frame) */}
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(40% 50% at 15% 10%, rgba(255,255,255,.08), transparent 70%), radial-gradient(50% 60% at 90% 100%, rgba(0,0,0,.35), transparent 70%)' }} />
        <div className="pointer-events-none absolute inset-0 opacity-[.05]" style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")" }} />
        <motion.div className="pointer-events-none absolute left-1/2 top-[38%] h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full will-change-transform"
          style={{ x: gx, y: gy, background: 'radial-gradient(closest-side, rgba(6,216,248,.22), transparent)' }} />

        <div className="relative grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,300px)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
          {/* headline */}
          <div className="lg:col-start-1 lg:row-start-1">
            {headline.map((line, li) => (
              <h1 key={li} className="flex flex-wrap items-center gap-x-3 text-[38px] font-medium uppercase leading-[.94] tracking-tight text-white md:text-[46px] 2xl:text-[56px]">
                {line.split(' ').map((word, wi) => (
                  <span key={wi} className="inline-flex overflow-hidden pb-[.06em]">
                    {word.split('').map((ch, i) => (
                      <motion.span key={i} className="inline-block" initial={{ y: '110%', rotate: 6 }} animate={{ y: 0, rotate: 0 }}
                        transition={{ duration: 0.8, ease: OUT, delay: 0.1 + (li * 8 + wi * 4 + i) * 0.025 }}>{ch}</motion.span>
                    ))}
                  </span>
                ))}
                {li === 0 && (
                  <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.5 }}
                    className="relative overflow-hidden rounded-full border border-[#06D8F8] bg-[#06D8F8]/10 px-3 py-1 font-mono text-[12px] normal-case tracking-normal text-[#06D8F8]">
                    AI · Powered
                    <motion.span className="absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-[#06D8F8]/40 to-transparent"
                      initial={{ x: '-120%' }} animate={{ x: '260%' }} transition={{ duration: 1.2, repeat: Infinity, repeatDelay: 2.4, ease: 'easeInOut' }} />
                  </motion.span>
                )}
              </h1>
            ))}
            <p className="mt-3 font-mono text-[11px] uppercase tracking-[0.18em] text-white/50">
              {new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
          </div>

          {/* 3D logo (signature element) */}
          <div className="relative flex flex-col items-center justify-center lg:col-start-2 lg:row-span-2">
            <motion.div initial={{ y: 60, scale: 0.85, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} transition={{ duration: 1, ease: OUT, delay: 0.15 }}
              className="relative">
              <motion.div
                key={bounce}
                animate={bounce ? { y: [0, -22, 0], scale: [1, 1.04, 1] } : {}}
                transition={{ duration: 0.9, ease: [0.34, 1.56, 0.64, 1] }}
                onPointerEnter={() => setFast(true)} onPointerLeave={() => setFast(false)}
                onClick={() => { setBounce((b) => b + 1); toast({ title: t('NEXTFORM AI è operativo', 'NEXTFORM AI está operativo'), description: t(`${openOpps.length} opportunità aperte · ${dueToday.length} attività oggi`, `${openOpps.length} oportunidades abiertas · ${dueToday.length} actividades hoy`) }); }}
                className="cursor-grab"
                style={{ perspective: 900 }}
                data-testid="dashboard-logo-3d"
              >
                <motion.div className="will-change-transform" style={{ rotateY: sway, transformStyle: 'preserve-3d' }}>
                  <Logo3D size={210} depth={8} interactive />
                </motion.div>
              </motion.div>
              <motion.div className="mx-auto mt-2 h-6 w-48 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(0,0,0,.55), transparent)' }}
                animate={{ scaleX: [1, 0.86, 1] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }} />
            </motion.div>
            <p className="mt-3 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-white/75">
              <motion.span className="h-1.5 w-1.5 rounded-full bg-[#06D8F8]" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.4, repeat: Infinity }} />
              {fast ? t('Esplorazione · 2.4×', 'Explorando · 2.4×') : t('Passa sopra per esplorare', 'Pasa por encima para explorar')}
            </p>
          </div>

          {/* pipeline card */}
          <Glass title={t('Pipeline per fase', 'Pipeline por fase')} href="/opportunities" dark className="min-h-[290px] lg:col-start-1 lg:row-start-2" delay={0.25} testId="dashboard-weighted-value">
            {opportunities.isLoading ? <LoadingRows n={3} /> : !openOpps.length
              ? <p className="text-sm text-white/55">{t('Nessuna opportunità aperta. Creane una per vedere la pipeline.', 'Sin oportunidades abiertas. Crea una para ver la pipeline.')}</p>
              : <PipelineChart stages={stages} locale={locale} t={t} />}
          </Glass>

          {/* right column */}
          <div className="flex flex-col gap-5 lg:col-start-3 lg:row-span-2">
            <Glass title={t('Oggi', 'Hoy')} href="/activities" from="right" delay={0.3} testId="dashboard-essential-kpis">
              <div className="grid grid-cols-3 gap-3">
                {todayStats.map((s) => (
                  <button key={s.id} type="button" onClick={() => setFocus(s.id)} data-testid={s.testId} className="text-left">
                    <span className="flex items-start text-[30px] font-normal leading-none text-white">
                      {loading ? '…' : <RollingNumber value={String(s.n)} />}
                      {todaySum > 0 && <sup className="ml-1 mt-1 text-[11px] text-white/55">{Math.round((s.n / todayTotal) * 100)}%</sup>}
                    </span>
                    <span className={'mt-1.5 block text-[12px] transition-colors ' + (focus === s.id ? 'text-[#06D8F8]' : 'text-white/60')}>{s.label}</span>
                  </button>
                ))}
              </div>
              <div className="mt-4 flex h-9 gap-1 rounded-full bg-white p-1">
                {todayStats.map((s, i) => (
                  <motion.button key={s.id} type="button" layout onClick={() => setFocus(s.id)}
                    style={{ flexGrow: Math.max(0.6, s.n) }} transition={{ duration: 0.9, ease: OUT }}
                    className={'min-w-[28px] rounded-full text-[11px] font-semibold transition-colors ' + (focus === s.id ? 'bg-[#06D8F8] text-[#070B13]' : i === 0 ? 'bg-[#070B13] text-white' : 'bg-[#070B13]/10 text-[#070B13]')}>
                    {s.n}
                  </motion.button>
                ))}
              </div>
            </Glass>

            <div className="grid grid-cols-2 gap-5">
              <Glass title={t('Tasso di chiusura', 'Tasa de cierre')} href="/opportunities" from="right" delay={0.38}>
                <div className="flex items-baseline gap-2">
                  <span className="text-[30px] leading-none text-white">{winRate === null ? '—' : <RollingNumber value={String(Math.round(winRate * 100))} />}</span>
                  {winRate !== null && <span className="text-[13px] text-white/55">%</span>}
                </div>
                <div className="mt-3 flex justify-between text-[11px] text-white/55"><span>{t('Vinte', 'Ganadas')} {won}</span><span>{t('Perse', 'Perdidas')} {lost}</span></div>
                <div className="mt-2 h-3 rounded-full bg-white/10 p-0.5">
                  <motion.div className="relative h-full rounded-full bg-white" initial={{ width: 0 }} animate={{ width: `${(winRate ?? 0) * 100}%` }} transition={{ duration: 1.2, ease: OUT }}>
                    <span className="absolute right-0.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[#070B13]" />
                  </motion.div>
                </div>
                <p className="mt-3 text-[11px] text-white/55">{t('Valore ponderato', 'Valor ponderado')}: <span className="text-white">{money(weightedValue, locale, true)}</span></p>
              </Glass>

              <Glass title={t('Agenda', 'Agenda')} href="/activities" from="right" delay={0.46} testId="dashboard-active-opportunities">
                <div className="flex items-baseline gap-2">
                  <span className="text-[30px] leading-none text-white"><RollingNumber value={String(openOpps.length)} /></span>
                  <span className="text-[11px] text-white/55">{t('in pipeline', 'en pipeline')}</span>
                </div>
                <div className="mt-3 flex h-16 items-end justify-between gap-[3px]" aria-label={t('Attività per giorno', 'Actividades por día')}>
                  {days.map((day, i) => (
                    <div key={day.key} className="relative flex flex-1 flex-col items-center" title={`${day.label}: ${day.count}`}>
                      <motion.div initial={{ height: 0 }} animate={{ height: `${12 + (day.count / maxDay) * 88}%` }} transition={{ duration: 0.8, ease: OUT, delay: 0.6 + i * 0.03 }}
                        className={'w-[5px] rounded-full ' + (i === 6 ? 'bg-[#06D8F8] shadow-[0_0_10px_rgba(6,216,248,.7)]' : 'bg-white')} style={{ minHeight: 6, maxHeight: 56 }} />
                      <div className={'mt-0.5 h-3 w-[5px] rounded-full opacity-25 [mask-image:linear-gradient(to_bottom,black,transparent)] ' + (i === 6 ? 'bg-[#06D8F8]' : 'bg-white')} />
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-white/55">{t('Scadute', 'Vencidas')}: <span className={overdue.length ? 'text-amber-300' : 'text-white'}>{overdue.length}</span> · {t('Senza azione', 'Sin acción')}: <span className="text-white" data-testid="dashboard-missing-action-count">{missingAction.length}</span></p>
              </Glass>
            </div>
          </div>
        </div>
      </motion.div>

      {/* ═════════════ LOWER RAIL ═════════════ */}
      <motion.section initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.7, ease: OUT, delay: 0.5 }}
        className="mt-5 rounded-[28px] border border-white/[.06] bg-[#05080F] p-5 md:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Pill<Focus> label={t('Vista', 'Vista')} value={focus} onChange={setFocus} testId="dashboard-filter-focus" options={[
              { value: 'opportunities', label: t('Opportunità', 'Oportunidades'), count: openOpps.length },
              { value: 'activities', label: t('Attività di oggi', 'Actividades de hoy'), count: dueToday.length },
              { value: 'leads', label: t('Lead nuovi', 'Nuevos leads'), count: newLeadsCount },
            ]} />
            {focus === 'opportunities' && <>
              <Pill label={t('Fase', 'Fase')} value={stage} testId="dashboard-filter-stage"
                onChange={(v) => { setStage(v); announce(openOpps.filter((r) => (v === 'all' || (r.status ?? 'new') === v) && inUrgency(r, urgency) && inBand(r, band)).length); }}
                options={[{ value: 'all', label: t('Tutte', 'Todas'), count: openOpps.length }, ...stages.map((s) => ({ value: s.value, label: s.label, count: s.count }))]} />
              <Pill<Urgency> label={t('Priorità', 'Prioridad')} value={urgency} testId="dashboard-filter-urgency"
                onChange={(v) => { setUrgency(v); announce(openOpps.filter((r) => (stage === 'all' || (r.status ?? 'new') === stage) && inUrgency(r, v) && inBand(r, band)).length); }}
                options={[
                  { value: 'urgent', label: t('Urgenti', 'Urgentes'), count: urgentOpps.length },
                  { value: 'missing', label: t('Senza prossima azione', 'Sin siguiente acción'), count: missingAction.length },
                  { value: 'all', label: t('Tutte', 'Todas'), count: openOpps.length },
                ]} />
              <Pill<ValueBand> label={t('Valore', 'Valor')} value={band} testId="dashboard-filter-value"
                onChange={(v) => { setBand(v); announce(openOpps.filter((r) => (stage === 'all' || (r.status ?? 'new') === stage) && inUrgency(r, urgency) && inBand(r, v)).length); }}
                options={[
                  { value: 'all', label: t('Qualsiasi', 'Cualquiera'), count: openOpps.length },
                  { value: 'small', label: '< 5.000 €', count: openOpps.filter((r) => inBand(r, 'small')).length },
                  { value: 'mid', label: '5.000 – 20.000 €', count: openOpps.filter((r) => inBand(r, 'mid')).length },
                  { value: 'large', label: '> 20.000 €', count: openOpps.filter((r) => inBand(r, 'large')).length },
                ]} />
            </>}
            <button type="button" onClick={reset} aria-label={t('Azzera filtri', 'Restablecer filtros')} title={t('Azzera filtri', 'Restablecer filtros')}
              className="relative grid h-10 w-10 place-items-center rounded-full bg-white text-[#070B13] transition-transform duration-500 hover:rotate-90">
              <SlidersHorizontal className="h-4 w-4" /><span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[#06D8F8]" />
            </button>
          </div>
          <div className="flex items-center gap-3 text-white">
            <button type="button" onClick={() => slide(-1)} aria-label={t('Precedente', 'Anterior')} className="grid h-10 w-10 place-items-center rounded-full border border-white/20 transition-colors hover:bg-white hover:text-[#070B13]"><ArrowLeft className="h-4 w-4" /></button>
            <span className="font-mono text-[13px]"><RollingNumber value={String(railCount ? page + 1 : 0).padStart(2, '0')} className="text-white" /> <span className="text-white/40">/ {railCount}</span></span>
            <button type="button" onClick={() => slide(1)} aria-label={t('Successivo', 'Siguiente')} className="grid h-10 w-10 place-items-center rounded-full border border-white/20 transition-colors hover:bg-white hover:text-[#070B13]"><ArrowRight className="h-4 w-4" /></button>
          </div>
        </div>

        <div ref={trackRef} className="flex snap-x snap-mandatory gap-5 overflow-x-auto pb-2 [scrollbar-width:none]">
          {focus === 'opportunities' && (opportunities.isError ? <ErrorBlock message={t('Impossibile caricare le opportunità.', 'No se pudieron cargar las oportunidades.')} onRetry={() => opportunities.refetch()} />
            : opportunities.isLoading ? <LoadingRows n={2} />
            : !filteredOpps.length ? <EmptyBlock title={t('Nessuna opportunità con questi filtri', 'Ninguna oportunidad con estos filtros')} />
            : <AnimatePresence mode="popLayout">
              <div className="contents" data-testid="dashboard-urgent-opportunities">
                {filteredOpps.map((r, i) => {
                  const stageLabel = OPEN_STAGES.find((s) => s.value === (r.status ?? 'new'));
                  return (
                    <motion.article key={r.id} layout data-rail-card
                      initial={{ y: 40, clipPath: 'inset(100% 0 0 0 round 24px)' }} animate={{ y: 0, clipPath: 'inset(0% 0 0 0 round 24px)' }} exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.9, ease: OUT, delay: Math.min(i, 6) * 0.04 }}
                      className="group relative flex w-[min(400px,84vw)] shrink-0 snap-start flex-col overflow-hidden rounded-[24px] border border-transparent bg-[#0C111D] p-5 transition-colors hover:border-[#06D8F8]/35">
                      <div className="pointer-events-none absolute -right-16 -top-16 h-40 w-40 rounded-full bg-[#06D8F8]/0 blur-3xl transition-colors duration-500 group-hover:bg-[#06D8F8]/20" />
                      <div className="flex items-start gap-3">
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/[.06] text-[#06D8F8]"><Target className="h-5 w-5" /></span>
                        <Link href={`/opportunities?open=${encodeURIComponent(r.id)}`} className="min-w-0 flex-1">
                          <h3 className="truncate text-[18px] font-medium text-white">{r.title}</h3>
                          <p className="truncate text-[12.5px] text-white/50">{[r.sector, r.area].filter(Boolean).join(' · ') || t('Opportunità', 'Oportunidad')}</p>
                        </Link>
                        <button type="button" title={t('Nuova attività', 'Nueva actividad')} aria-label={t('Nuova attività', 'Nueva actividad')}
                          onClick={() => openQuickAction('activity', { opportunityId: r.id, title: r.nextAction ?? '' })} data-testid={`dashboard-new-activity-${r.id}`}
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[.07] text-white transition-colors hover:bg-[#06D8F8] hover:text-[#070B13]">
                          <CalendarPlus className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {r.estimatedValue ? tag(money(r.estimatedValue, locale), band !== 'all') : null}
                        {stageLabel && tag(t(stageLabel.label[0], stageLabel.label[1]), stage !== 'all')}
                        {r.interestedService && tag(r.interestedService)}
                        {isMissing(r) ? tag(t('Azione da definire', 'Acción pendiente'), urgency === 'missing') : tag(new Date(`${r.nextActionDate!.slice(0, 10)}T00:00:00`).toLocaleDateString(locale), urgency === 'urgent')}
                      </div>
                      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
                        <p className="line-clamp-2 text-[12.5px] text-white/55">{r.nextAction?.trim() || t('Nessuna prossima azione', 'Sin siguiente acción')}</p>
                        <Ring value={r.probability ?? 0} label={t('Probabilità', 'Probabilidad')} />
                      </div>
                    </motion.article>
                  );
                })}
              </div>
            </AnimatePresence>)}

          {focus === 'activities' && (activities.isError ? <ErrorBlock message={t('Impossibile caricare le attività.', 'No se pudieron cargar las actividades.')} onRetry={() => activities.refetch()} />
            : activities.isLoading ? <LoadingRows n={2} />
            : !dueToday.length ? <EmptyBlock title={t('Nessuna attività oggi', 'Sin actividades hoy')} />
            : <div className="contents" data-testid="dashboard-today-activities">{dueToday.map((item, i) => (
              <motion.article key={item.id} layout data-rail-card initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.8, ease: OUT, delay: Math.min(i, 6) * 0.04 }}
                className="flex w-[min(340px,84vw)] shrink-0 snap-start flex-col rounded-[24px] bg-[#0C111D] p-5">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/[.06] text-[#06D8F8]"><CalendarCheck className="h-5 w-5" /></span>
                  <Link href={`/activities?open=${encodeURIComponent(item.id)}`} className="min-w-0 flex-1">
                    <h3 className="truncate text-[17px] font-medium text-white">{item.title}</h3>
                    <p className="truncate text-[12.5px] text-white/50">{item.opportunityTitle}</p>
                  </Link>
                  <button type="button" onClick={() => completeActivity(item)} disabled={updateActivity.isPending} aria-label={t('Completa attività', 'Completar actividad')} data-testid={`dashboard-complete-activity-${item.id}`}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[.07] text-white transition-colors hover:bg-[#06D8F8] hover:text-[#070B13] disabled:opacity-50">
                    <Check className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">{tag(item.type)}{tag(item.priority, item.priority === 'high')}</div>
              </motion.article>
            ))}</div>)}

          {focus === 'leads' && (inbox.isError ? <ErrorBlock message={t('Impossibile caricare i contatti.', 'No se pudieron cargar los contactos.')} onRetry={() => inbox.refetch()} />
            : inbox.isLoading ? <LoadingRows n={2} />
            : !newLeadsCount ? <EmptyBlock title={t('Inbox in ordine', 'Bandeja al día')} />
            : <div className="contents" data-testid="dashboard-new-leads">{pendingMessages.map((run) => (
              <Link key={run.id} href="/lead-inbox" data-rail-card className="flex w-[min(340px,84vw)] shrink-0 snap-start flex-col rounded-[24px] bg-[#0C111D] p-5" data-testid={`dashboard-pending-message-${run.id}`}>
                <span className="text-[11px] uppercase tracking-wide text-[#22D3EE]">{run.provider === 'instagram' ? 'Instagram' : run.provider === 'whatsapp' ? 'WhatsApp' : 'Email'} · {t('da confermare', 'por confirmar')}</span>
                <span className="mt-2 text-lg font-semibold text-white">{typeof run.preview.name === 'string' && run.preview.name ? run.preview.name : t('Nuovo contatto', 'Nuevo contacto')}</span>
                {typeof run.preview.username === 'string' && run.preview.username.startsWith('@') && <span className="text-sm text-white/60">{run.preview.username}</span>}
                {typeof run.preview.message === 'string' && <span className="mt-3 line-clamp-3 text-sm text-white/80">{run.preview.message}</span>}
              </Link>
            ))}{newLeads.map((lead, i) => (
              <motion.article key={lead.id} layout data-rail-card initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.8, ease: OUT, delay: Math.min(i, 6) * 0.04 }}
                className="flex w-[min(340px,84vw)] shrink-0 snap-start flex-col rounded-[24px] bg-[#0C111D] p-5">
                <div className="flex items-start gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/[.06] text-[#06D8F8]"><Inbox className="h-5 w-5" /></span>
                  <Link href={`/lead-inbox?open=${encodeURIComponent(lead.id)}`} className="min-w-0 flex-1">
                    <h3 className="truncate text-[17px] font-medium text-white">{lead.name}</h3>
                    <p className="truncate text-[12.5px] text-white/50">{lead.companyName || lead.email || lead.source}</p>
                  </Link>
                </div>
                <p className="mt-3 line-clamp-2 text-[12.5px] text-white/55">{lead.lastMessage}</p>
                <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                  {tag(lead.status === 'to_verify' ? t('Da verificare', 'Por verificar') : t('Nuovo', 'Nuevo'), lead.status === 'new')}
                  <button type="button" onClick={() => openQuickAction('opportunity', { lead })} data-testid={`dashboard-convert-lead-${lead.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#070B13] transition-colors hover:bg-[#06D8F8]">
                    {t('Crea opportunità', 'Crear oportunidad')} <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </motion.article>
            ))}</div>)}
        </div>
      </motion.section>

      {/* ═════════════ DETAILS ═════════════ */}
      <details className="mt-5 rounded-[22px] border border-white/[.06] bg-[#0C111D] p-5" data-testid="dashboard-details">
        <summary className="cursor-pointer list-none text-sm font-semibold text-white">{t('Dettagli', 'Detalles')} <span className="ml-2 text-xs font-normal text-white/50">{t('Report e archivio', 'Informes y archivo')}</span></summary>
        <div className="mt-5 space-y-6">
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {([
              ['prompts', d?.prompts, '/prompts', t('Prompt', 'Prompts')],
              ['agents', d?.agents, '/agents', t('Agenti', 'Agentes')],
              ['opportunities', d?.opportunities, '/opportunities', t('Opportunità', 'Oportunidades')],
              ['clients', d?.clients, '/clients', t('Clienti', 'Clientes')],
              ['projects', d?.projects, '/projects', t('Progetti', 'Proyectos')],
              ['drafts', d?.drafts, '/drafts', t('Bozze', 'Borradores')],
            ] as const).map(([k, n, href, label]) => (
              <Link key={k} href={href} data-testid={'link-total-' + k} className="rounded-2xl bg-white/[.04] p-3 transition-colors hover:bg-white/[.08]">
                <div className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-white/50">{label}</div>
                <div className="mt-1 text-2xl text-[#06D8F8]" data-testid={'text-total-' + k}>{q.isLoading ? '…' : <RollingNumber value={String(n ?? 0)} />}</div>
              </Link>
            ))}
          </section>
          <div className="grid gap-5 lg:grid-cols-2">
            {([['list-recent', t('Record recenti', 'Registros recientes'), d?.recent, 'updatedAt'], ['list-deadlines', t('Scadenze', 'Vencimientos'), d?.deadlines, 'dueDate']] as const).map(([id, title, rows, field]) => (
              <section key={id}>
                <h2 className="mb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-white/50">{title}</h2>
                {q.isLoading ? <LoadingRows n={3} /> : !rows?.length ? <EmptyBlock title={id === 'list-recent' ? t('Nessun record', 'Sin registros') : t('Nessuna scadenza', 'Sin vencimientos')} /> : (
                  <ul className="divide-y divide-white/[.06] overflow-hidden rounded-2xl bg-white/[.03]" data-testid={id}>
                    {rows.map((r) => {
                      const label = kindLabel[r.kind]; const raw = r[field];
                      return (
                        <li key={r.id}>
                          <Link href={kindRoute[r.kind] ?? '/dashboard'} data-testid={'link-record-' + r.id} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-white/[.05]">
                            <span className="w-24 shrink-0 font-mono text-[10.5px] uppercase tracking-[0.12em] text-white/45">{label ? t(label[0], label[1]) : r.kind}</span>
                            <span className="min-w-0 flex-1 truncate text-sm text-white">{r.title}</span>
                            <span className="font-mono text-xs text-white/45">{raw ? new Date(raw).toLocaleDateString(locale) : ''}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
