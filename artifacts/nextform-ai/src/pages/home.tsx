import { Redirect } from 'wouter';
import { useInternalAuth } from '@/lib/internal-auth';
import { useI18n } from '@/lib/i18n';

export default function Home() {
  const auth = useInternalAuth();
  const { t } = useI18n();
  if (!auth.loaded) return <p className="p-8 text-sm text-muted-foreground">{t('NEXTFORM AI · Verifica accesso…', 'NEXTFORM AI · Verificando acceso…')}</p>;
  if (auth.setupRequired) return <Redirect to="/setup" />;
  return <Redirect to={auth.authenticated ? '/dashboard' : '/sign-in'} />;
}
