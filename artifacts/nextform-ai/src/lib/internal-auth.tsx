import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setActiveTestDataScope } from '@workspace/api-client-react';
import { PROPOSAL_OWNER_KEY, setProposalRecoveryOwner } from '@/lib/proposal-recovery';

type UserSummary = { email: string; role: string };
type AuthState = {
  loaded: boolean;
  setupRequired: boolean;
  authenticated: boolean;
  authReady: boolean;
  user: UserSummary | null;
  error: string | null;
};
type Credentials = { email: string; password: string; confirmPassword?: string };
type AuthContextValue = AuthState & {
  refresh: () => Promise<void>;
  setupOwner: (input: Credentials) => Promise<void>;
  login: (input: Pick<Credentials, 'email' | 'password'>) => Promise<void>;
  logout: () => Promise<void>;
  resetPassword: (input: { token: string; password: string; confirmPassword: string }) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
};

const initialState: AuthState = {
  loaded: false,
  setupRequired: false,
  authenticated: false,
  authReady: false,
  user: null,
  error: null,
};
const AuthContext = createContext<AuthContextValue | null>(null);

async function requestJson<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'AUTH_REQUEST_FAILED');
  return data as T;
}

export function InternalAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>(initialState);
  const refresh = useCallback(async () => {
    setState((current) => ({ ...current, loaded: false, error: null }));
    try {
      const data = await requestJson<{
        setupRequired: boolean;
        authenticated: boolean;
        authReady: boolean;
        user: UserSummary | null;
      }>('/auth/status');
      setProposalRecoveryOwner(data.authenticated ? data.user?.email ?? null : null);
      setState({
        loaded: true,
        setupRequired: data.setupRequired,
        authenticated: data.authenticated,
        authReady: data.authReady,
        user: data.user,
        error: null,
      });
    } catch (error) {
      setState({
        ...initialState,
        loaded: true,
        error: error instanceof Error ? error.message : 'AUTH_SERVER_UNAVAILABLE',
      });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== PROPOSAL_OWNER_KEY) return;
      queryClient.clear();
      setState({ ...initialState });
      void refresh();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [queryClient, refresh]);

  const setupOwner = useCallback(async (input: Credentials) => {
    await requestJson('/auth/setup', input);
    await refresh();
  }, [refresh]);

  const login = useCallback(async (input: Pick<Credentials, 'email' | 'password'>) => {
    await requestJson('/auth/login', input);
    queryClient.clear();
    await refresh();
  }, [queryClient, refresh]);

  const logout = useCallback(async () => {
    await requestJson('/auth/logout', {});
    setProposalRecoveryOwner(null);
    setActiveTestDataScope(null);
    queryClient.clear();
    setState({ ...initialState, loaded: true });
  }, [queryClient]);

  const resetPassword = useCallback(async (input: { token: string; password: string; confirmPassword: string }) => {
    await requestJson('/auth/reset-password', input);
    queryClient.clear();
    await refresh();
  }, [queryClient, refresh]);

  const requestPasswordReset = useCallback(async (email: string) => {
    await requestJson('/auth/forgot-password', { email });
  }, []);

  const value = useMemo(() => ({
    ...state, refresh, setupOwner, login, logout, resetPassword, requestPasswordReset,
  }), [state, refresh, setupOwner, login, logout, resetPassword, requestPasswordReset]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useInternalAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('InternalAuthProvider is missing');
  return value;
}
