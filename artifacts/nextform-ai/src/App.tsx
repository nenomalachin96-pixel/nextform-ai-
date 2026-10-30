import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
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
import { useI18n } from '@/lib/i18n';

const Dashboard = lazy(() => import('@/pages/dashboard'));
const Prompts = lazy(() => import('@/pages/prompts'));
const Agents = lazy(() => import('@/pages/agents'));
const AgentChat = lazy(() => import('@/pages/agent-chat'));
const Opportunities = lazy(() => import('@/pages/opportunities'));
const Activities = lazy(() => import('@/pages/activities'));
const Clients = lazy(() => import('@/pages/clients'));
const Projects = lazy(() => import('@/pages/projects'));
const Drafts = lazy(() => import('@/pages/drafts'));
const Connections = lazy(() => import('@/pages/connections'));
const ApiWebhooks = lazy(() => import('@/pages/api-webhooks'));
const Social = lazy(() => import('@/pages/social'));
const DocumentsPage = lazy(() =>
  import('@/components/document-archive').then((module) => ({ default: module.DocumentsPage })),
);
const SettingsPage = lazy(() => import('@/pages/settings'));
const LeadInbox = lazy(() => import('@/pages/lead-inbox'));
const AcquisitionStrategy = lazy(() => import('@/pages/acquisition-strategy'));
const BusinessScraper = lazy(() => import('@/pages/business-scraper'));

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

function RouteLoading() {
  const { t } = useI18n();
  return <div className="p-8 text-sm text-muted-foreground" role="status" data-testid="state-route-loading">
    {t('Caricamento sezione…', 'Cargando sección…')}
  </div>;
}

function RoutedApp() {
  const page = (Component: ComponentType) => () => (
    <Protected>
      <Suspense fallback={<RouteLoading />}>
        <Component />
      </Suspense>
    </Protected>
  );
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
        <Route path="/acquisition-strategy" component={page(AcquisitionStrategy)} />
        <Route path="/acquisition-strategy/new" component={page(AcquisitionStrategy)} />
        <Route path="/acquisition-strategy/:strategyId" component={page(AcquisitionStrategy)} />
        <Route path="/business-scraper" component={page(BusinessScraper)} />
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
