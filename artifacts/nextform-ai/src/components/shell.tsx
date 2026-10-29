import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Activity, Bot, FileText, Files, FlaskConical, FolderKanban, LayoutDashboard, LogOut, Plug, Settings, Share2, Target, Users, Code2, Inbox } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { LangSwitch } from '@/components/lang-switch';
import { Wordmark } from '@/components/wordmark';
import { useInternalAuth } from '@/lib/internal-auth';
import { toast } from '@/hooks/use-toast';

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [loc, setLocation] = useLocation();
  const { logout, user } = useInternalAuth();
  const nav = [
    { href: '/dashboard', icon: LayoutDashboard, label: t('Panoramica', 'Resumen'), id: 'dashboard' },
    { href: '/prompts', icon: FlaskConical, label: t('Laboratorio prompt', 'Laboratorio de prompts'), id: 'prompts' },
    { href: '/agents', icon: Bot, label: t('Agenti', 'Agentes'), id: 'agents' },
    { href: '/opportunities', icon: Target, label: t('Opportunità', 'Oportunidades'), id: 'opportunities' },
    { href: '/lead-inbox', icon: Inbox, label: t('Inbox contatti', 'Bandeja de contactos'), id: 'lead-inbox' },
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
      <aside className="border-b border-sidebar-border bg-sidebar/90 md:sticky md:top-0 md:h-[100dvh] md:border-b-0 md:border-r">
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between px-5 py-4 md:block md:py-6">
            <Link href="/dashboard" data-testid="link-brand"><Wordmark /></Link>
            <div className="kicker mt-1 hidden !text-muted-foreground md:block">{t('Workspace privato', 'Espacio privado')}</div>
            <div className="md:hidden"><LangSwitch /></div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-visible md:pb-0">
            {nav.map((n) => {
              const active = loc === n.href;
              return (
                <Link key={n.id} href={n.href} data-testid={'link-nav-' + n.id}
                  className={'flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md border-l-2 px-3 py-2 text-sm transition-colors ' + (active ? 'border-primary bg-sidebar-accent text-sidebar-accent-foreground' : 'border-transparent text-sidebar-foreground hover:bg-sidebar-accent/60')}>
                  <n.icon className="h-4 w-4" />{n.label}
                </Link>
              );
            })}
          </nav>
          <div className="hidden space-y-3 border-t border-sidebar-border p-4 md:block">
            <LangSwitch />
            <div className="truncate font-mono text-xs text-muted-foreground" data-testid="text-user-email">{email}</div>
            <button type="button" onClick={() => void signOut()} data-testid="button-signout"
              className="flex items-center gap-2 text-xs text-muted-foreground transition-colors hover:text-primary">
              <LogOut className="h-3.5 w-3.5" />{t('Esci', 'Salir')}
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
        <div className="mt-8 md:hidden">
          <button type="button" onClick={() => void signOut()} className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="button-signout-mobile">
            <LogOut className="h-3.5 w-3.5" />{t('Esci', 'Salir')}
          </button>
        </div>
      </main>
    </div>
  );
}
