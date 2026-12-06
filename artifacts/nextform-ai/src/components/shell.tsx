import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Activity, Bot, BriefcaseBusiness, FileText, FileUp, Files, FlaskConical, FolderKanban, LayoutDashboard, LogOut, Plug, Settings, Share2, Target, Users, Code2, Inbox, Search, Plus, Menu, X, UserPlus, Wand2, Compass, Radar, Sparkles } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { LangSwitch } from '@/components/lang-switch';
import { Wordmark } from '@/components/wordmark';
import { useInternalAuth } from '@/lib/internal-auth';
import { toast } from '@/hooks/use-toast';
import { QuickActionCenter } from '@/components/quick-action-center';
import { getActiveTestDataScope, setActiveTestDataScope } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [loc, setLocation] = useLocation();
  const { logout, user } = useInternalAuth();
  const queryClient = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [testScope, setTestScope] = useState(getActiveTestDataScope);
  useEffect(() => {
    const refreshTestScope = () => setTestScope(getActiveTestDataScope());
    window.addEventListener('nextform:test-scope-change', refreshTestScope);
    return () => window.removeEventListener('nextform:test-scope-change', refreshTestScope);
  }, []);
  const stopTestScope = () => {
    setActiveTestDataScope(null);
    setTestScope(null);
    void queryClient.invalidateQueries();
  };
  const nav = [
    { href: '/dashboard', icon: LayoutDashboard, label: t('Panoramica', 'Resumen'), id: 'dashboard' },
    { href: '/platform', icon: Sparkles, label: t('Piattaforma', 'Plataforma'), id: 'platform' },
    { href: '/prompts', icon: FlaskConical, label: t('Laboratorio prompt', 'Laboratorio de prompts'), id: 'prompts' },
    { href: '/acquisition-strategy', icon: Compass, label: t('Strategia acquisizione', 'Estrategia de adquisición'), id: 'acquisition-strategy' },
    { href: '/agents', icon: Bot, label: t('Agenti', 'Agentes'), id: 'agents' },
    { href: '/opportunities', icon: Target, label: t('Opportunità', 'Oportunidades'), id: 'opportunities' },
    { href: '/lead-inbox', icon: Inbox, label: t('Inbox contatti', 'Bandeja de contactos'), id: 'lead-inbox' },
    { href: '/business-scraper', icon: Radar, label: t('Business Scraper', 'Business Scraper'), id: 'business-scraper' },
    { href: '/activities', icon: Activity, label: t('Attività', 'Actividades'), id: 'activities' },
    { href: '/clients', icon: Users, label: t('Clienti', 'Clientes'), id: 'clients' },
    { href: '/projects', icon: FolderKanban, label: t('Progetti', 'Proyectos'), id: 'projects' },
    { href: '/documents', icon: Files, label: t('Documenti', 'Documentos'), id: 'documents' },
    { href: '/drafts', icon: FileText, label: t('Bozze', 'Borradores'), id: 'drafts' },
    { href: '/social', icon: Share2, label: t('Social', 'Social'), id: 'social' },
    { href: '/connections', icon: Plug, label: t('Connessioni', 'Conexiones'), id: 'connections' },
    { href: '/api-webhooks', icon: Code2, label: t('API e webhook', 'API y webhooks'), id: 'api-webhooks' },
    { href: '/settings', icon: Settings, label: t('Impostazioni', 'Ajustes'), id: 'settings' },
  ];
  const email = user?.email ?? '';
  const signOut = async () => {
    try {
      await logout();
      setLocation('/sign-in');
    } catch {
      toast({ variant: 'destructive', title: t('Disconnessione non riuscita', 'No se pudo cerrar la sesión') });
    }
  };
  return (
    <div className="min-h-[100dvh] md:grid md:grid-cols-[248px_1fr]">
      <aside className="hidden border-b border-sidebar-border bg-sidebar/90 md:sticky md:top-0 md:flex md:h-[100dvh] md:flex-col md:border-b-0 md:border-r">
        <div className="flex h-full flex-col">
          <div className="shrink-0 border-b border-sidebar-border/70 px-5 py-5">
            <Link href="/dashboard" data-testid="link-brand"><Wordmark /></Link>
            <div className="kicker mt-2 !text-muted-foreground">{t('Workspace privato', 'Espacio privado')}</div>
          </div>
          <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-3 py-4">
            {nav.map((n) => {
              const active = loc === n.href || (n.href === '/agents' && loc.startsWith('/agents/')) || (n.href === '/acquisition-strategy' && loc.startsWith('/acquisition-strategy/'));
              return (
                <Link key={n.id} href={n.href} aria-current={active ? 'page' : undefined} data-testid={'link-nav-' + n.id}
                  className={'flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md border-l-2 px-3 py-2 text-sm transition-colors ' + (active ? 'border-primary bg-sidebar-accent text-sidebar-accent-foreground' : 'border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60')}>
                  <n.icon className="h-4 w-4" />{n.label}
                </Link>
              );
            })}
          </nav>
          <div className="shrink-0 space-y-3 border-t border-sidebar-border p-4">
            <LangSwitch />
            <div className="truncate font-mono text-xs text-muted-foreground" data-testid="text-user-email">{email}</div>
            <button type="button" onClick={() => void signOut()} data-testid="button-signout"
              className="flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-primary">
              <LogOut className="h-3.5 w-3.5" />{t('Esci', 'Salir')}
            </button>
          </div>
        </div>
      </aside>
      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-sidebar-border bg-sidebar/95 px-4 py-3 backdrop-blur md:hidden">
        <Link href="/dashboard" data-testid="mobile-link-brand"><Wordmark /></Link>
        <div className="flex items-center gap-2"><LangSwitch /><button type="button" onClick={() => setMobileOpen((open) => !open)} className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border text-foreground" aria-label={mobileOpen ? t('Chiudi navigazione', 'Cerrar navegación') : t('Apri navigazione', 'Abrir navegación')} aria-expanded={mobileOpen} aria-controls="mobile-navigation-drawer" data-testid="button-mobile-menu">{mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button></div>
      </header>
      {mobileOpen && <div className="fixed inset-0 z-50 bg-background/70 backdrop-blur-sm md:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />}
      <section id="mobile-navigation-drawer" className={'fixed inset-x-0 top-[65px] bottom-[68px] z-[51] flex flex-col border-b border-sidebar-border bg-sidebar shadow-2xl transition-transform md:hidden ' + (mobileOpen ? 'translate-y-0' : 'pointer-events-none -translate-y-[130%]')} aria-label={t('Navigazione principale', 'Navegación principal')} aria-hidden={!mobileOpen} inert={!mobileOpen}>
        <div className="flex shrink-0 items-center justify-between border-b border-sidebar-border px-4 py-3">
          <span className="text-sm font-semibold">{t('Tutte le sezioni', 'Todas las secciones')}</span>
          <button type="button" onClick={() => setMobileOpen(false)} aria-label={t('Chiudi navigazione', 'Cerrar navegación')} className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border text-foreground hover:bg-sidebar-accent" data-testid="button-mobile-menu-close"><X className="h-4 w-4" /></button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3" aria-label={t('Tutte le sezioni', 'Todas las secciones')}>
          <div className="grid gap-1 sm:grid-cols-2">
            {nav.map((n) => {
              const active = loc === n.href || (n.href === '/agents' && loc.startsWith('/agents/')) || (n.href === '/acquisition-strategy' && loc.startsWith('/acquisition-strategy/'));
              return <Link key={n.id} href={n.href} onClick={() => setMobileOpen(false)} aria-current={active ? 'page' : undefined} data-testid={'drawer-link-nav-' + n.id}
                className={'flex min-h-11 items-center gap-3 rounded-md border-l-2 px-3 py-2 text-sm transition-colors ' + (active ? 'border-primary bg-sidebar-accent text-sidebar-accent-foreground' : 'border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60')}>
                <n.icon className="h-4 w-4 shrink-0" />{n.label}
              </Link>;
            })}
          </div>
        </nav>
        <div className="shrink-0 border-t border-sidebar-border p-3">
          <div className="mb-2 truncate font-mono text-xs text-muted-foreground" data-testid="text-user-email-mobile">{email}</div>
          <button type="button" onClick={() => void signOut()} data-testid="button-signout-mobile-drawer" className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-primary"><LogOut className="h-4 w-4" />{t('Esci', 'Salir')}</button>
        </div>
      </section>
      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">
        {testScope && <div className="mx-auto mb-4 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2" role="status" data-testid="banner-active-test-scope">
          <span className="text-xs font-medium text-amber-200">{t('Modalità test attiva · dati isolati · scade ', 'Modo de prueba activo · datos aislados · caduca ')}{new Date(testScope.expiresAt).toLocaleString()}</span>
          <button type="button" className="text-xs font-semibold underline underline-offset-2" onClick={stopTestScope} data-testid="button-exit-test-scope">{t('Esci dalla modalità test', 'Salir del modo de prueba')}</button>
        </div>}
        <div className="mx-auto mb-5 flex max-w-6xl items-center justify-between gap-3">
          <button type="button" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))} className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-card/70 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-primary/40 sm:max-w-sm" data-testid="button-shell-search">
            <Search className="h-3.5 w-3.5" /><span className="flex-1 truncate">{t('Cerca nel workspace', 'Buscar en el espacio')}</span><kbd className="hidden rounded border border-border px-1.5 py-0.5 font-mono text-[10px] sm:inline">Ctrl/⌘ K</kbd>
          </button>
          <button type="button" title={t('Nuovo lead', 'Nuevo lead')} aria-label={t('Nuovo lead', 'Nuevo lead')} onClick={() => window.dispatchEvent(new CustomEvent('nextform:quick-action', { detail: 'lead' }))} className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" data-testid="button-shell-quick-create"><Plus className="h-4 w-4" /><span className="hidden sm:inline">{t('Nuovo lead', 'Nuevo lead')}</span><kbd className="hidden rounded border border-primary-foreground/30 px-1 font-mono text-[10px] sm:inline">⌘ J</kbd></button>
        </div>
        <section className="mx-auto mb-4 max-w-6xl rounded-md border border-border bg-card/60 p-2" aria-label={t('Crea rapidamente', 'Crear rápidamente')} data-testid="global-quick-create">
          <div className="flex min-w-0 items-center gap-2 overflow-x-auto">
            <span className="hidden shrink-0 px-2 text-xs font-semibold text-muted-foreground lg:block">{t('Crea rapidamente', 'Crear rápidamente')}</span>
            {[
              { id: 'lead', icon: UserPlus, label: t('Nuovo lead', 'Nuevo lead') },
              { id: 'opportunity', icon: BriefcaseBusiness, label: t('Nuova opportunità', 'Nueva oportunidad') },
              { id: 'activity', icon: Activity, label: t('Nuova attività', 'Nueva actividad') },
              { id: 'document', icon: FileUp, label: t('Carica documento', 'Subir documento') },
              { id: 'prompt', icon: Wand2, label: t('Nuovo prompt', 'Nuevo prompt') },
            ].map(({ id, icon: Icon, label }) => <button key={id} type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('nextform:quick-action', { detail: id }))}
              className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-md border border-transparent px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label={label} title={label} data-testid={`global-quick-action-${id}`}><Icon className="h-4 w-4 text-primary" />{label}</button>)}
          </div>
        </section>
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-sidebar-border bg-sidebar/95 px-1 py-2 backdrop-blur md:hidden" aria-label={t('Navigazione rapida', 'Navegación rápida')} data-testid="mobile-navigation">
        {[nav[0], nav[4], nav[3], nav[5]].map((n) => {
          const active = loc === n.href || (n.href === '/agents' && loc.startsWith('/agents/')) || (n.href === '/acquisition-strategy' && loc.startsWith('/acquisition-strategy/'));
          return <Link key={n.id} href={n.href} data-testid={'mobile-link-nav-' + n.id} aria-current={active ? 'page' : undefined}
            className={'flex min-w-0 flex-col items-center gap-1 rounded px-1 py-1 text-[10px] ' + (active ? 'text-primary' : 'text-sidebar-foreground')}>
            <n.icon className="h-4 w-4" /><span className="max-w-[68px] truncate">{n.label}</span>
          </Link>;
        })}
        <button type="button" onClick={() => setMobileOpen(true)} aria-expanded={mobileOpen} aria-controls="mobile-navigation-drawer" data-testid="mobile-link-nav-menu" className="flex min-w-0 flex-col items-center gap-1 rounded px-1 py-1 text-[10px] text-sidebar-foreground"><Menu className="h-4 w-4" /><span>{t('Sezioni', 'Secciones')}</span></button>
      </nav>
      <div className="md:hidden"><div className="h-14" /></div>
      <QuickActionCenter />
    </div>
  );
}
