import { useQueryClient } from '@tanstack/react-query';
import { getGetSettingsQueryKey, useUpdateSettings, type ConnectionState } from '@workspace/api-client-react';
import { useCallback, useRef } from 'react';
import { useI18n, type Lang } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import { useInternalAuth } from '@/lib/internal-auth';

export function useLanguageSwitch() {
  const { setLang, t } = useI18n();
  const { authenticated } = useInternalAuth();
  const qc = useQueryClient();
  const upd = useUpdateSettings();
  const mutateRef = useRef(upd.mutate);
  mutateRef.current = upd.mutate;
  return useCallback((l: Lang) => {
    setLang(l);
    if (!authenticated) return;
    const cur = qc.getQueryData<ConnectionState>(getGetSettingsQueryKey());
    if (!cur) return;
    mutateRef.current({ data: { language: l, model: cur.model, maxTokens: cur.maxTokens } }, {
      onSuccess: (data) => qc.setQueryData(getGetSettingsQueryKey(), data),
      onError: () => toast({ variant: 'destructive', title: t('Lingua non salvata nel profilo', 'Idioma no guardado en el perfil') }),
    });
  }, [setLang, authenticated, qc, t]);
}
