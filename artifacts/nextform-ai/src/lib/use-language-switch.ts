import { useQueryClient } from '@tanstack/react-query';
import { getGetSettingsQueryKey, getSettings, useUpdateSettings, type ConnectionState } from '@workspace/api-client-react';
import { useCallback, useRef } from 'react';
import { useI18n, type Lang } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';
import { useInternalAuth } from '@/lib/internal-auth';

export function useLanguageSwitch() {
  const { setLang, t } = useI18n();
  const { authenticated } = useInternalAuth();
  const qc = useQueryClient();
  const upd = useUpdateSettings();
  const mutateAsyncRef = useRef(upd.mutateAsync);
  mutateAsyncRef.current = upd.mutateAsync;
  const queue = useRef<Promise<void>>(Promise.resolve());
  return useCallback((l: Lang) => {
    setLang(l);
    if (!authenticated) return Promise.resolve();
    const queryKey = getGetSettingsQueryKey();
    const save = queue.current.then(async () => {
      const current = qc.getQueryData<ConnectionState>(queryKey) ??
        await qc.fetchQuery({ queryKey, queryFn: () => getSettings() });
      if (!current) throw new Error('Profile settings are unavailable');
      const saved = await mutateAsyncRef.current({
        data: { language: l, model: current.model, maxTokens: current.maxTokens, maxMonthlyTokens: current.maxMonthlyTokens },
      });
      qc.setQueryData(queryKey, saved);
    }).catch(() => {
      toast({ variant: 'destructive', title: t('Lingua non salvata nel profilo', 'Idioma no guardado en el perfil') });
    });
    queue.current = save;
    return save;
  }, [setLang, authenticated, qc, t]);
}
