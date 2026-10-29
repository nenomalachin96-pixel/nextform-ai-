import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Shell } from '@/components/shell';
import { LanguageSync } from '@/components/language-sync';
import { LanguageProvider } from '@/lib/i18n';
import { InternalAuthProvider, useInternalAuth } from '@/lib/internal-auth';
import { AuthAccessPage } from '@/pages/auth-access';
import NotFound from '@/pages/not-found';
import Dashboard from '@/pages/dashboard';
import Prompts from '@/pages/prompts';
import Agents from '@/pages/agents';
import AgentChat from '@/pages/agent-chat';
import Opportunities from '@/pages/opportunities';
import Activities from '@/pages/activities';
import Clients from '@/pages/clients';
import Projects from '@/pages/projects';
import Drafts from '@/pages/drafts';
import Connections from '@/pages/connections';
import ApiWebhooks from '@/pages/api-webhooks';
import Social from '@/pages/social';
import { DocumentsPage } from '@/components/document-archive';
import SettingsPage from '@/pages/settings';
import { useI18n } from '@/lib/i18n';
import LeadInbox from '@/pages/lead-inbox';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function Home() {
  const auth = useInternalAuth();
  const { t } = useI18n();
  if (!auth.loaded) return <div className="p-8 text-sm text-muted-foreground">{t('NEXTFORM AI · Verifica accesso…', 'NEXTFORM AI · Verificando acceso…')}</div>;
  if (auth.setupRequired) return <Redirect to="/setup" />;
  return <Redirect to={auth.authenticated ? "/dashboard" : "/sign-in"} />;
}

function Protected({ children }: { children: ReactNode }) {
  const auth = useInternalAuth();
  const { t } = useI18n();
  if (!auth.loaded) return <div className="p-8 text-sm text-muted-foreground">{t('NEXTFORM AI · Verifica accesso…', 'NEXTFORM AI · Verificando acceso…')}</div>;
  if (!auth.authenticated) return <Redirect to={auth.setupRequired ? "/setup" : "/sign-in"} />;
  return <Shell>{children}</Shell>;
}

function RoutedApp() {
  const page = (Component: () => ReactNode) => () => <Protected><Component /></Protected>;
  return <>
    <LanguageSync />
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/setup" component={() => <AuthAccessPage mode="setup" />} />
        <Route path="/sign-in" component={() => <AuthAccessPage mode="login" />} />
        <Route path="/reset-password" component={() => <AuthAccessPage mode="reset" />} />
        <Route path="/dashboard" component={page(Dashboard)} />
        <Route path="/prompts" component={page(Prompts)} />
        <Route path="/agents" component={page(Agents)} />
        <Route path="/agents/:agentId/chat" component={page(AgentChat)} />
        <Route path="/opportunities" component={page(Opportunities)} />
        <Route path="/activities" component={page(Activities)} />
        <Route path="/clients" component={page(Clients)} />
        <Route path="/projects" component={page(Projects)} />
        <Route path="/documents" component={page(DocumentsPage)} />
        <Route path="/drafts" component={page(Drafts)} />
        <Route path="/connections" component={page(Connections)} />
        <Route path="/lead-inbox" component={page(LeadInbox)} />
        <Route path="/api-webhooks" component={page(ApiWebhooks)} />
        <Route path="/social" component={page(Social)} />
        <Route path="/settings" component={page(SettingsPage)} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
    <Toaster />
  </>;
}

function App() {
  return <LanguageProvider>
    <TooltipProvider>
      <QueryClientProvider client={queryClient}>
        <InternalAuthProvider>
          <WouterRouter base={basePath}>
            <RoutedApp />
          </WouterRouter>
        </InternalAuthProvider>
      </QueryClientProvider>
    </TooltipProvider>
  </LanguageProvider>;
}

export default App;
