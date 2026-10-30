import { Activity, ArrowRight, Bot, BriefcaseBusiness, FileUp, Inbox, LayoutDashboard, Plus, Search, Settings, Target, UserPlus, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const actions = [
  { icon: UserPlus, label: 'Nuovo contatto', key: '01' },
  { icon: BriefcaseBusiness, label: 'Opportunità', key: '02' },
  { icon: Activity, label: 'Attività', key: '03' },
  { icon: FileUp, label: 'Documento', key: '04' },
  { icon: Bot, label: 'Apri agente', key: '05' },
];
const navigation: { label: string; icon: LucideIcon; active?: boolean }[] = [
  { label: 'Panoramica', icon: LayoutDashboard, active: true },
  { label: 'Laboratorio prompt', icon: Search },
  { label: 'Agenti', icon: Bot },
  { label: 'Opportunità', icon: Target },
  { label: 'Inbox contatti', icon: Inbox },
  { label: 'Attività', icon: Activity },
  { label: 'Clienti', icon: Users },
  { label: 'Impostazioni', icon: Settings },
];
const quickNav: { label: string; icon: LucideIcon }[] = [
  { label: 'Home', icon: LayoutDashboard }, { label: 'Inbox', icon: Inbox },
  { label: 'Opportunità', icon: Target }, { label: 'Attività', icon: Activity },
  { label: 'Clienti', icon: Users },
];

function EmptyPanel({ icon: Icon, title, link }: { icon: typeof Inbox; title: string; link: string }) {
  return <section className="flex min-h-56 flex-col rounded-xl border border-[#1f3446] bg-[#0c1926] p-5">
    <div className="flex items-center justify-between"><h2 className="text-sm font-semibold tracking-wide text-[#f0f5f8]">{title}</h2><span className="text-[11px] text-[#48d9ef]">{link}<ArrowRight className="ml-1 inline h-3 w-3" /></span></div>
    <div className="flex flex-1 flex-col items-center justify-center py-8 text-center"><span className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-[#224052] bg-[#102331] text-[#54d9ed]"><Icon className="h-4 w-4" /></span><p className="text-sm text-[#90a3b2]">Nessun elemento da seguire</p><p className="mt-1 text-xs text-[#607687]">I record reali compariranno qui.</p></div>
  </section>;
}

export function FastWork() {
  return <div className="min-h-screen bg-[#07111b] font-['Schibsted_Grotesk'] text-[#eaf1f5]">
    <div className="mx-auto flex min-h-screen max-w-[1440px]">
      <aside className="hidden w-[228px] shrink-0 flex-col border-r border-[#172b3b] bg-[#08131e] px-4 py-5 md:flex">
        <div className="border-b border-[#1a2d3d] px-2 pb-5"><div className="text-[19px] font-extrabold tracking-[-.07em]">NEXTFORM<span className="text-[#4ad7ec]"> AI</span></div><div className="mt-2 font-mono text-[9px] uppercase tracking-[.2em] text-[#6f8595]">Workspace privato</div></div>
        <nav className="mt-5 flex-1 space-y-1 text-[13px]">
          {navigation.map(({ label, icon: Icon, active }) => <div key={label} className={`flex items-center gap-3 rounded-lg px-3 py-2.5 ${active ? 'border border-[#1f5966] bg-[#102834] text-[#5de1f1]' : 'text-[#8da0ae]'}`}><Icon className="h-4 w-4" />{label}</div>)}
        </nav>
        <div className="border-t border-[#1a2d3d] pt-4 font-mono text-[10px] text-[#8193a1]">STEFANO · IT</div>
      </aside>
      <main className="min-w-0 flex-1 px-4 pb-24 pt-4 sm:px-7 sm:pt-6 lg:px-10">
        <header className="mb-8 flex items-center justify-between gap-4">
          <div className="min-w-0"><p className="font-mono text-[10px] uppercase tracking-[.19em] text-[#48d9ef]">NEXTFORM AI / OGGI</p><h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Lavoro rapido<span className="text-[#4ad7ec]">.</span></h1></div>
          <div className="flex items-center gap-2"><button className="hidden h-10 items-center gap-2 rounded-lg border border-[#203444] px-3 text-xs text-[#8397a6] sm:flex"><Search className="h-3.5 w-3.5" />Cerca<span className="font-mono text-[10px]">⌘K</span></button><button className="flex h-10 items-center gap-2 rounded-lg bg-[#51d7e9] px-3 text-xs font-semibold text-[#06121b]"><Plus className="h-4 w-4" />Nuovo</button></div>
        </header>
        <section className="mb-6 overflow-hidden rounded-xl border border-[#1c3847] bg-[linear-gradient(115deg,#102633,#0d1b29_60%,#0b1723)] p-4 sm:p-5">
          <div className="mb-4 flex items-end justify-between gap-3"><div><p className="font-mono text-[9px] uppercase tracking-[.18em] text-[#50d7e9]">AZIONI RAPIDE</p><h2 className="mt-1 text-base font-semibold">Vai al lavoro</h2></div><span className="font-mono text-[10px] text-[#7b91a0]">OGGI · WORKSPACE</span></div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{actions.map(({ icon: Icon, label, key }) => <button key={key} className="group flex min-h-[68px] items-center gap-3 rounded-lg border border-[#28414e] bg-[#0c1b27]/80 px-3 text-left transition-colors hover:border-[#43cfe1]"><span className="font-mono text-[9px] text-[#4b7382]">{key}</span><Icon className="h-4 w-4 shrink-0 text-[#55d9eb]" /><span className="text-xs font-medium text-[#dbe6ec]">{label}</span></button>)}</div>
        </section>
        <section className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[['OGGI', '0', 'Attività'], ['INBOX', '0', 'Nuovi contatti'], ['PIPELINE', '0', 'Urgenti'], ['CLIENTI', '0', 'Totale']].map(([label, value, caption]) => <div key={label} className="rounded-xl border border-[#1c3040] bg-[#0b1824] p-4"><p className="font-mono text-[9px] tracking-[.16em] text-[#768c9b]">{label}</p><div className="mt-1 flex items-baseline justify-between gap-1"><span className="font-mono text-2xl text-[#51d8e9]">{value}</span><span className="text-[11px] text-[#a1b0ba]">{caption}</span></div></div>)}
        </section>
        <div className="grid gap-4 xl:grid-cols-3"><EmptyPanel icon={Activity} title="Attività di oggi" link="Apri agenda" /><EmptyPanel icon={Inbox} title="Nuovi contatti" link="Apri inbox" /><EmptyPanel icon={Target} title="Opportunità urgenti" link="Apri pipeline" /></div>
        <details className="mt-5 rounded-xl border border-[#1c3040] bg-[#0b1824] p-4"><summary className="cursor-pointer text-sm font-semibold">Dettagli <span className="ml-2 text-xs font-normal text-[#8193a1]">Report e archivio</span></summary><div className="mt-4 grid gap-2 sm:grid-cols-3">{['Prompt', 'Agenti', 'Progetti', 'Bozze', 'Valore ponderato', 'Scadenze'].map((item) => <div key={item} className="rounded-lg border border-[#1c3040] p-3 text-xs text-[#9aabb6]">{item}<span className="float-right font-mono text-[#4ed6e9]">0</span></div>)}</div></details>
        <footer className="mt-8 border-t border-[#172b3b] pt-4 text-[10px] text-[#647989]">Solo dati del workspace · Nessun dato dimostrativo</footer>
      </main>
    </div>
    <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-[#1b3040] bg-[#091520]/95 px-1 py-2 backdrop-blur md:hidden">{quickNav.map(({ label, icon: Icon }) => <div key={label} className="flex flex-col items-center gap-1 text-[9px] text-[#91a3b0]"><Icon className="h-4 w-4" />{label}</div>)}</nav>
  </div>;
}
