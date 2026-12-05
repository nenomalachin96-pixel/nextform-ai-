import { useI18n } from '@/lib/i18n';

const REQUIRED_SECRETS = ['MS_CLIENT_ID', 'MS_CLIENT_SECRET', 'MS_REDIRECT_URI'] as const;
const CALLBACK_PATH = '/api/integration-hub/oauth/callback';

export function expectedMicrosoftOAuthCallbackUrl() {
  return typeof window === 'undefined'
    ? CALLBACK_PATH
    : new URL(CALLBACK_PATH, window.location.origin).toString();
}

export function hasExpectedMicrosoftOAuthCallback(authorizationUrl: string) {
  try {
    const authorization = new URL(authorizationUrl);
    return authorization.searchParams.get('redirect_uri') === expectedMicrosoftOAuthCallbackUrl();
  } catch {
    return false;
  }
}

export function MicrosoftOAuthSetupNotice({
  missingSecrets = [],
  testId = 'microsoft-oauth-setup-notice',
}: {
  missingSecrets?: string[];
  testId?: string;
}) {
  const { t } = useI18n();
  const missing = new Set(missingSecrets.filter((name) =>
    (REQUIRED_SECRETS as readonly string[]).includes(name),
  ));
  const callbackUri = expectedMicrosoftOAuthCallbackUrl();

  return <div
    className="mt-3 rounded-md border border-amber-500/35 bg-amber-500/5 p-3 text-xs"
    role="status"
    data-testid={testId}
  >
    <p className="font-medium">
      {t('Configurazione Microsoft OAuth necessaria.', 'Se necesita configurar Microsoft OAuth.')}
    </p>
    <p className="mt-1 text-muted-foreground">
      {t(
        'Aggiungi questi nomi alle variabili d’ambiente del server (.env o pannello dell’hosting); non inserire i valori nel codice o nella chat:',
        'Añade estos nombres a las variables de entorno del servidor (.env o panel del hosting); no pongas los valores en el código ni en el chat:',
      )}
    </p>
    <div className="mt-1 flex flex-wrap gap-1">
      {REQUIRED_SECRETS.map((name) => <code key={name} className="rounded bg-muted px-1.5 py-0.5">{name}</code>)}
    </div>
    {missing.size > 0 && <p className="mt-1 text-destructive">
      {t('Da aggiungere o correggere:', 'Falta añadir o corregir:')} {' '}
      {[...missing].map((name) => <code key={name} className="mr-1">{name}</code>)}
    </p>}
    <p className="mt-2 text-muted-foreground">
      {t(
        'Imposta MS_REDIRECT_URI e registra la stessa URI come reindirizzamento Web nell’app Microsoft:',
        'Configura MS_REDIRECT_URI y registra la misma URI como redirección Web en la aplicación de Microsoft:',
      )}
    </p>
    <code className="mt-1 block break-all rounded bg-muted px-2 py-1" data-testid={`${testId}-callback-uri`}>{callbackUri}</code>
    <p className="mt-2 text-muted-foreground">
      {t(
        'Dopo aver salvato i Secrets, riavvia il workflow API Server e riprova. L’accesso alla posta richiede solo Mail.Read.',
        'Después de guardar los Secrets, reinicia el workflow API Server y vuelve a intentarlo. El acceso al correo requiere solo Mail.Read.',
      )}
    </p>
  </div>;
}
