import { useEffect, useRef, useState } from 'react';
import { customFetch } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';

type SignupConfig = { available: true; appId: string; configId: string; graphVersion: string }
  | { available: false; missing: string[] };

type FacebookSdk = {
  init: (options: Record<string, unknown>) => void;
  login: (callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>) => void;
};

declare global {
  interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void }
}

let sdkPromise: Promise<FacebookSdk> | null = null;

function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(window.FB!);
    };
    const script = document.createElement('script');
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => { sdkPromise = null; reject(new Error('FACEBOOK_SDK_LOAD_FAILED')); };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

function apiErrorCode(error: unknown) {
  const data = (error as { data?: { error?: unknown } })?.data;
  return typeof data?.error === 'string' ? data.error : 'WHATSAPP_EMBEDDED_SIGNUP_FAILED';
}

/**
 * Connects a number that stays in the WhatsApp Business app on the phone (coexistence),
 * through Meta's Embedded Signup popup.
 */
export function WhatsAppEmbeddedSignupButton({ onConnected }: { onConnected: () => void }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<SignupConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const session = useRef<{ wabaId?: string; phoneNumberId?: string; event?: string; detail?: string }>({});

  useEffect(() => {
    customFetch<SignupConfig>('/api/integration-hub/whatsapp/embedded-signup')
      .then(setConfig)
      .catch(() => setConfig({ available: false, missing: [] }));
  }, []);

  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/.test(event.origin)) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
        if (typeof data.event === 'string') session.current.event = data.event;
        const detail = data.data?.error_message ?? data.data?.current_step;
        if (typeof detail === 'string') session.current.detail = detail;
        if (typeof data.data?.waba_id === 'string') session.current.wabaId = data.data.waba_id;
        if (typeof data.data?.phone_number_id === 'string') session.current.phoneNumberId = data.data.phone_number_id;
      } catch {
        // Other Facebook messages are not JSON and are ignored.
      }
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, []);

  if (!config) return null;
  if (!config.available) {
    return config.missing.length
      ? <p className="w-full text-xs text-muted-foreground sm:text-right" data-testid="whatsapp-embedded-signup-missing">
        {t('Per collegare il numero dell’app WhatsApp Business manca:', 'Para conectar el número de la app WhatsApp Business falta:')} {config.missing.join(', ')}
      </p>
      : null;
  }

  const launch = async () => {
    setBusy(true);
    session.current = {};
    try {
      const fb = await loadFacebookSdk(config.appId, config.graphVersion);
      fb.login((response) => {
        const code = response.authResponse?.code;
        // The session message may arrive just after the login callback.
        window.setTimeout(async () => {
          const { wabaId, phoneNumberId, event, detail } = session.current;
          if (!code) {
            setBusy(false);
            toast({
              title: t('Collegamento WhatsApp non completato', 'Conexión de WhatsApp no completada'),
              description: `${t('La finestra di Meta è stata chiusa prima della fine.', 'La ventana de Meta se cerró antes de terminar.')}`
                + ` [${event ?? 'NO_EVENT'}${detail ? `: ${detail}` : ''}]`,
              variant: 'destructive',
            });
            return;
          }
          try {
            const result = await customFetch<{ accountName: string | null }>('/api/integration-hub/whatsapp/embedded-signup', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code, ...(wabaId ? { wabaId } : {}), ...(phoneNumberId ? { phoneNumberId } : {}) }),
            });
            toast({ title: t('WhatsApp collegato', 'WhatsApp conectado'), description: result.accountName ?? '' });
            onConnected();
          } catch (error) {
            toast({
              title: t('Collegamento WhatsApp non riuscito', 'No se pudo conectar WhatsApp'),
              description: apiErrorCode(error),
              variant: 'destructive',
            });
          } finally {
            setBusy(false);
          }
        }, 1500);
      }, {
        config_id: config.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
      });
    } catch {
      setBusy(false);
      toast({ title: t('Impossibile aprire Meta', 'No se pudo abrir Meta'), variant: 'destructive' });
    }
  };

  return <Button size="sm" variant="outline" disabled={busy} onClick={() => void launch()} data-testid="button-whatsapp-embedded-signup">
    {busy ? t('Collegamento in corso…', 'Conectando…') : t('Collega numero dell’app Business', 'Conectar número de la app Business')}
  </Button>;
}
