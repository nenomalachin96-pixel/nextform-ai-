import { useEffect, useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ClerkProvider, SignIn, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { dark } from '@clerk/themes';
import { esES, itIT } from '@clerk/localizations';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Shell } from '@/components/shell';
import { LanguageSync } from '@/components/language-sync';
import { LangSwitch } from '@/components/lang-switch';
import { LanguageProvider, useI18n } from '@/lib/i18n';
import NotFound from '@/pages/not-found';
import Home from '@/pages/home';
import Dashboard from '@/pages/dashboard';
import Prompts from '@/pages/prompts';
import Agents from '@/pages/agents';
import AgentChat from '@/pages/agent-chat';
import Opportunities from '@/pages/opportunities';
import Clients from '@/pages/clients';
import Projects from '@/pages/projects';
import Drafts from '@/pages/drafts';
import Connections from '@/pages/connections';
import Social from '@/pages/social';
import SettingsPage from '@/pages/settings';

const queryClient = new QueryClient();

const clerkPubKey = publishableKeyFromHost(window.location.hostname, import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || '/' : path;
}

if (!clerkPubKey) throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');

const clerkAppearance = {
  theme: dark,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: window.location.origin + basePath + '/logo.svg',
  },
  variables: {
    colorPrimary: '#22D3EE',
    colorForeground: '#F2F6FA',
    colorMutedForeground: '#9AA8BC',
    colorDanger: '#EF5B5B',
    colorBackground: '#0A1020',
    colorInput: '#0F1830',
    colorInputForeground: '#F2F6FA',
    colorNeutral: '#C7D2E3',
    fontFamily: "'Schibsted Grotesk', system-ui, sans-serif",
    borderRadius: '0.375rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[#0A1020] border border-[#1C2A47] rounded-md w-[440px] max-w-full overflow-hidden',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[#F2F6FA] font-bold',
    headerSubtitle: 'text-[#9AA8BC]',
    socialButtonsBlockButtonText: 'text-[#F2F6FA]',
    formFieldLabel: 'text-[#C7D2E3]',
    footerActionLink: 'text-[#22D3EE]',
    footerActionText: 'text-[#9AA8BC]',
    dividerText: 'text-[#9AA8BC]',
    identityPreviewEditButton: 'text-[#22D3EE]',
    formFieldSuccessText: 'text-[#22D3EE]',
    alertText: 'text-[#F2F6FA]',
    formButtonPrimary: 'bg-[#22D3EE] text-[#050A18] hover:bg-[#67E3F5] font-semibold',
    formFieldInput: 'bg-[#0F1830] text-[#F2F6FA] border-[#25375A]',
    dividerLine: 'bg-[#1C2A47]',
    socialButtonsBlockButton: 'border-[#25375A] bg-transparent',
  },
};

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-background px-4 py-8">
      <LangSwitch />
      {children}
    </div>
  );
}
function SignInPage() {
  return <AuthFrame><SignIn routing="path" path={basePath + '/sign-in'} signUpUrl={basePath + '/sign-up'} /></AuthFrame>;
}
function SignUpPage() {
  return <AuthFrame><SignUp routing="path" path={basePath + '/sign-up'} signInUrl={basePath + '/sign-in'} /></AuthFrame>;
}

function Protected({ children }: { children: ReactNode }) {
  return (
    <>
      <Show when="signed-in"><Shell>{children}</Shell></Show>
      <Show when="signed-out"><Redirect to="/" /></Show>
    </>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prev = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    return addListener(({ user }) => {
      const id = user?.id ?? null;
      if (prev.current !== undefined && prev.current !== id) qc.clear();
      prev.current = id;
    });
  }, [addListener, qc]);
  return null;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  const { lang } = useI18n();
  const page = (C: () => ReactNode) => () => <Protected><C /></Protected>;
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={basePath + '/sign-in'}
      signUpUrl={basePath + '/sign-up'}
       localization={{
         ...(lang === 'es' ? esES : itIT),
         signIn: {
           ...(lang === 'es' ? esES.signIn : itIT.signIn),
           start: {
             ...(lang === 'es' ? esES.signIn?.start : itIT.signIn?.start),
             subtitle: lang === 'es' ? 'Para continuar en NEXTFORM AI' : 'Per continuare su NEXTFORM AI',
           },
         },
         signUp: {
           ...(lang === 'es' ? esES.signUp : itIT.signUp),
           start: {
             ...(lang === 'es' ? esES.signUp?.start : itIT.signUp?.start),
             subtitle: lang === 'es' ? 'Crea tu espacio de trabajo NEXTFORM AI' : 'Crea il tuo spazio di lavoro NEXTFORM AI',
           },
         },
       }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <LanguageSync />
        <RoutedErrorBoundary>
          <Switch>
            <Route path="/" component={Home} />
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route path="/dashboard" component={page(Dashboard)} />
            <Route path="/prompts" component={page(Prompts)} />
            <Route path="/agents" component={page(Agents)} />
            <Route path="/agents/:agentId/chat" component={page(AgentChat)} />
            <Route path="/opportunities" component={page(Opportunities)} />
            <Route path="/clients" component={page(Clients)} />
            <Route path="/projects" component={page(Projects)} />
            <Route path="/drafts" component={page(Drafts)} />
            <Route path="/connections" component={page(Connections)} />
            <Route path="/social" component={page(Social)} />
            <Route path="/settings" component={page(SettingsPage)} />
            <Route component={NotFound} />
          </Switch>
        </RoutedErrorBoundary>
        <Toaster />
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <LanguageProvider>
      <TooltipProvider>
        <WouterRouter base={basePath}>
          <ClerkProviderWithRoutes />
        </WouterRouter>
      </TooltipProvider>
    </LanguageProvider>
  );
}

export default App;
