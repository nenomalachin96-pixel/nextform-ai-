import { getGetSettingsQueryKey, useGetSettings } from '@workspace/api-client-react';
import { useEffect, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { useInternalAuth } from '@/lib/internal-auth';

export function LanguageSync() {
  const { authenticated } = useInternalAuth();
  const { setProfileLang, manualChoiceVersion } = useI18n();
  const { data } = useGetSettings({ query: { enabled: authenticated, queryKey: getGetSettingsQueryKey() } });
  const applied = useRef(false);
  const wasAuthenticated = useRef(false);
  const versionAtLogin = useRef(0);
  useEffect(() => {
    if (!authenticated) {
      applied.current = false;
      wasAuthenticated.current = false;
      return;
    }
    if (!wasAuthenticated.current) {
      wasAuthenticated.current = true;
      versionAtLogin.current = manualChoiceVersion;
    }
  }, [authenticated, manualChoiceVersion]);
  useEffect(() => {
    if (authenticated && data && !applied.current) {
      applied.current = true;
      if (manualChoiceVersion === versionAtLogin.current) setProfileLang(data.language);
    }
  }, [authenticated, data, manualChoiceVersion, setProfileLang]);
  return null;
}
