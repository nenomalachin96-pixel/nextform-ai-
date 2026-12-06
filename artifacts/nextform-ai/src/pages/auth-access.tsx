import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Redirect, useLocation } from 'wouter';
import { ArrowLeft, KeyRound, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/kit';
import { LangSwitch } from '@/components/lang-switch';
import { Wordmark } from '@/components/wordmark';
import { useI18n } from '@/lib/i18n';
import { useInternalAuth } from '@/lib/internal-auth';

type AuthMode = 'login' | 'setup' | 'reset' | 'forgot';
const INITIAL_EMAIL = 'nextformai@outlook.es';

function messageFor(error: string, t: (it: string, es: string) => string) {
  const messages: Record<string, [string, string]> = {
    INVALID_CREDENTIALS: ['Email o password non corretti.', 'Correo o contraseña incorrectos.'],
    LOGIN_RATE_LIMITED: ['Troppi tentativi. Riprova tra 15 minuti.', 'Demasiados intentos. Vuelve a probar en 15 minutos.'],
    INVALID_SETUP_INPUT: ['Controlla email e requisiti della password.', 'Comprueba el correo y los requisitos de la contraseña.'],
    PASSWORD_WEAK: ['Usa almeno 12 caratteri con maiuscola, minuscola, numero e simbolo.', 'Usa al menos 12 caracteres con mayúscula, minúscula, número y símbolo.'],
    OWNER_ALREADY_CREATED: ['Il proprietario è già stato creato. Accedi.', 'El propietario ya está creado. Inicia sesión.'],
    LEGACY_USERS_AMBIGUOUS: ['Setup bloccato: i dati precedenti appartengono a più identità. Contatta l’amministratore del server prima di proseguire.', 'Configuración bloqueada: los datos anteriores pertenecen a varias identidades. Contacta con el administrador del servidor antes de continuar.'],
    INVALID_RESET_INPUT: ['Controlla il token e i requisiti della password.', 'Comprueba el token y los requisitos de la contraseña.'],
    RESET_TOKEN_INVALID_OR_EXPIRED: ['Link o token non valido o scaduto. Richiedine uno nuovo.', 'Enlace o token no válido o caducado. Solicita uno nuevo.'],
    RESET_RATE_LIMITED: ['Troppe richieste. Riprova tra 15 minuti.', 'Demasiadas solicitudes. Vuelve a probar en 15 minutos.'],
    INVALID_EMAIL: ['Email non valida.', 'Correo no válido.'],
    EMAIL_NOT_CONFIGURED: ['Per il recupero via email serve Outlook collegato (Connessioni) con il permesso di invio. In alternativa genera un token dal terminale del server: pnpm auth:reset-token -- <email>', 'Para recuperar por correo hace falta Outlook conectado (Conexiones) con permiso de envío. Como alternativa, genera un token desde la terminal del servidor: pnpm auth:reset-token -- <email>'],
    AUTH_NOT_CONFIGURED: ['Configurazione server incompleta: SESSION_SECRET manca o è troppo corta.', 'Configuración del servidor incompleta: falta SESSION_SECRET o es demasiado corta.'],
    FORBIDDEN_ORIGIN: ['Richiesta rifiutata per origine non valida.', 'Solicitud rechazada por un origen no válido.'],
    AUTH_SERVER_UNAVAILABLE: ['Server di autenticazione non raggiungibile.', 'No se puede conectar con el servidor de autenticación.'],
  };
  const entry = messages[error];
  return entry ? t(...entry) : t('Operazione non riuscita. Riprova.', 'La operación ha fallado. Inténtalo de nuevo.');
}

export function AuthAccessPage({ mode }: { mode: AuthMode }) {
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const auth = useInternalAuth();
  const [email, setEmail] = useState(INITIAL_EMAIL);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const isSetup = mode === 'setup';
  const isReset = mode === 'reset';
  const isForgot = mode === 'forgot';
  const tokenFromLink = isReset && new URLSearchParams(window.location.search).has('token');

  if (!auth.loaded) {
    return <AuthFrame><p className="text-sm text-muted-foreground">{t('Verifica accesso…', 'Verificando acceso…')}</p></AuthFrame>;
  }
  if (auth.authenticated) return <Redirect to="/dashboard" />;
  if (isSetup && !auth.setupRequired) return <AuthFrame>
    <section className="panel w-full max-w-md p-6 sm:p-8">
      <Wordmark />
      <h1 className="mt-5 text-2xl font-bold">{t('Account già creato', 'La cuenta ya está creada')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('Accedi con le credenziali del proprietario.', 'Inicia sesión con las credenciales del propietario.')}</p>
      <Button className="mt-5 w-full" onClick={() => setLocation('/sign-in')}>{t('Vai all’accesso', 'Ir al acceso')}</Button>
    </section>
  </AuthFrame>;
  if (!isSetup && auth.setupRequired) return <Redirect to="/setup" />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if ((isSetup || isReset) && password !== confirmPassword) {
      setError(t('Le password non coincidono.', 'Las contraseñas no coinciden.'));
      return;
    }
    setBusy(true);
    try {
      if (isForgot) {
        await auth.requestPasswordReset(email);
        setRequested(true);
      } else if (isSetup) {
        await auth.setupOwner({ email, password, confirmPassword });
        setLocation('/sign-in?setup=done');
      } else if (isReset) {
        await auth.resetPassword({ token, password, confirmPassword });
        setLocation('/sign-in?reset=done');
      } else {
        await auth.login({ email, password });
        setLocation('/dashboard');
      }
    } catch (reason) {
      setError(messageFor(reason instanceof Error ? reason.message : 'AUTH_REQUEST_FAILED', t));
    } finally {
      setBusy(false);
    }
  };

  const setupDone = new URLSearchParams(window.location.search).get('setup') === 'done';
  const resetDone = new URLSearchParams(window.location.search).get('reset') === 'done';
  const title = isSetup
    ? t('Crea account proprietario', 'Crear cuenta de propietario')
    : isReset ? t('Imposta una nuova password', 'Establecer una nueva contraseña')
      : isForgot ? t('Recupera password', 'Recuperar contraseña')
        : t('Accedi a NEXTFORM AI', 'Accede a NEXTFORM AI');
  const subtitle = isSetup
    ? t('Questo passaggio crea l’unico account proprietario. Non verrà effettuato l’accesso automatico.', 'Este paso crea la única cuenta de propietario. No se iniciará sesión automáticamente.')
    : isReset
      ? (tokenFromLink
        ? t('Scegli la nuova password. Il link è monouso.', 'Elige la nueva contraseña. El enlace es de un solo uso.')
        : t('Inserisci il token monouso ricevuto via email o creato dal terminale del server.', 'Introduce el token de un solo uso recibido por correo o creado desde la terminal del servidor.'))
      : isForgot
        ? t('Ti invieremo un link per reimpostare la password (valido 15 minuti).', 'Te enviaremos un enlace para restablecer la contraseña (válido 15 minutos).')
        : t('Software operativo privato dell’agenzia.', 'Software operativo privado de la agencia.');

  return <AuthFrame>
    <section className="panel w-full max-w-md p-6 sm:p-8">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div><Wordmark /><h1 className="mt-5 text-2xl font-bold">{title}</h1><p className="mt-2 text-sm text-muted-foreground">{subtitle}</p></div>
        {isSetup ? <ShieldCheck className="mt-1 h-5 w-5 shrink-0 text-primary" /> : isReset ? <KeyRound className="mt-1 h-5 w-5 shrink-0 text-primary" /> : <LockKeyhole className="mt-1 h-5 w-5 shrink-0 text-primary" />}
      </div>
      {setupDone && <p role="status" className="mb-4 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">{t('Account creato. Ora accedi con le credenziali scelte.', 'Cuenta creada. Ahora inicia sesión con las credenciales elegidas.')}</p>}
      {resetDone && <p role="status" className="mb-4 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">{t('Password aggiornata. Accedi con quella nuova.', 'Contraseña actualizada. Inicia sesión con la nueva.')}</p>}
      {auth.error && <p role="alert" className="mb-4 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{messageFor(auth.error, t)}</p>}
      {requested ? <p role="status" className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">{t('Se l’email corrisponde a un account, riceverai a breve un link. Controlla anche lo spam.', 'Si el correo corresponde a una cuenta, recibirás un enlace en breve. Revisa también la carpeta de spam.')}</p> : <form onSubmit={submit} className="space-y-4">
        {isReset ? <>
          {!tokenFromLink && <Field label={t('Token di recupero', 'Token de recuperación')}>
            <Input aria-label={t('Token di recupero', 'Token de recuperación')} autoComplete="one-time-code" required value={token} onChange={(event) => setToken(event.target.value)} />
          </Field>}
        </> : <>
          <Field label={t('Email', 'Correo electrónico')}>
            <Input aria-label={t('Email', 'Correo electrónico')} type="email" autoComplete="username" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
        </>}
        {!isForgot && <Field label={t('Password', 'Contraseña')} hint={(isSetup || isReset) ? t('Minimo 12 caratteri: maiuscola, minuscola, numero e simbolo.', 'Mínimo 12 caracteres: mayúscula, minúscula, número y símbolo.') : undefined}>
          <Input aria-label={t('Password', 'Contraseña')} type="password" autoComplete={isSetup || isReset ? 'new-password' : 'current-password'} required minLength={isSetup || isReset ? 12 : undefined} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>}
        {(isSetup || isReset) && <Field label={t('Conferma password', 'Confirmar contraseña')}>
          <Input aria-label={t('Conferma password', 'Confirmar contraseña')} type="password" autoComplete="new-password" required minLength={12} maxLength={72} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
        </Field>}
        {!auth.authReady && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{messageFor('AUTH_NOT_CONFIGURED', t)}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy || !auth.authReady} type="submit">
          {busy && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
          {busy
            ? t('Attendi…', 'Espera…')
            : isSetup ? t('Crea account', 'Crear cuenta')
              : isReset ? t('Aggiorna password', 'Actualizar contraseña')
                : isForgot ? t('Invia link', 'Enviar enlace')
                  : t('Accedi', 'Acceder')}
        </Button>
      </form>}
      {mode === 'login' && <div className="mt-5 border-t border-border pt-4 text-sm">
        <Link href="/forgot-password" className="text-primary hover:underline">{t('Hai dimenticato la password?', '¿Has olvidado la contraseña?')}</Link>
        <p className="mt-2 text-xs text-muted-foreground">{t('Hai già un token dal terminale del server?', '¿Ya tienes un token de la terminal del servidor?')} <Link href="/reset-password" className="text-primary hover:underline">{t('Inseriscilo', 'Introdúcelo')}</Link></p>
      </div>}
      {mode !== 'login' && <div className="mt-5 border-t border-border pt-4">
        <Link href="/sign-in" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" />{t('Torna all’accesso', 'Volver al acceso')}</Link>
      </div>}
      {isSetup && <p className="mt-5 text-xs text-muted-foreground">{t('Email iniziale suggerita, modificabile prima del salvataggio.', 'Correo inicial sugerido, editable antes de guardar.')}</p>}
    </section>
  </AuthFrame>;
}

function AuthFrame({ children }: { children: ReactNode }) {
  return <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 bg-background px-4 py-8">
    <div className="absolute right-4 top-4"><LangSwitch /></div>
    {children}
  </main>;
}
