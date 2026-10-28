import { getGetSettingsQueryKey, useGetSettings } from '@workspace/api-client-react';
import { useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { useInternalAuth } from '@/lib/internal-auth';

export function LanguageSync() {
  const { authenticated } = useInternalAuth();
  const { setLang } = useI18n();
  const { data } = useGetSettings({ query: { enabled: authenticated, queryKey: getGetSettingsQueryKey() } });
  const applied = useRef(false);
  useEffect(() => { if (!authenticated) applied.current = false; }, [authenticated]);
  useEffect(() => {
    if (authenticated && data && !applied.current) {
      applied.current = true;
      setLang(data.language);
    }
  }, [authenticated, data, setLang]);
  return null;
}
