import { useAuth } from '@clerk/react';
import { getGetSettingsQueryKey, useGetSettings } from '@workspace/api-client-react';
import { useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';

export function LanguageSync() {
  const { isSignedIn } = useAuth();
  const { setLang } = useI18n();
  const { data } = useGetSettings({ query: { enabled: !!isSignedIn, queryKey: getGetSettingsQueryKey() } });
  const applied = useRef(false);
  useEffect(() => { if (!isSignedIn) applied.current = false; }, [isSignedIn]);
  useEffect(() => {
    if (isSignedIn && data && !applied.current) {
      applied.current = true;
      setLang(data.language);
    }
  }, [isSignedIn, data, setLang]);
  return null;
}
