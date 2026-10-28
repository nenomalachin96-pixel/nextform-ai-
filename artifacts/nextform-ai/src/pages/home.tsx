import { Redirect } from 'wouter';
import { useInternalAuth } from '@/lib/internal-auth';

export default function Home() {
  const auth = useInternalAuth();
  if (!auth.loaded) return <p className="p-8 text-sm text-muted-foreground">NEXTFORM AI · Verifica accesso…</p>;
  if (auth.setupRequired) return <Redirect to="/setup" />;
  return <Redirect to={auth.authenticated ? '/dashboard' : '/sign-in'} />;
}
