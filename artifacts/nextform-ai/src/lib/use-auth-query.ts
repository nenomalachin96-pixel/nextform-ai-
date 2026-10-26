import { useAuth } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { getGetSummaryQueryKey, getGetSettingsQueryKey, getListRecordsQueryKey } from '@workspace/api-client-react';
import { useCallback, useEffect, useState } from 'react';

export function useSignedIn() {
  const { isSignedIn } = useAuth();
  return !!isSignedIn;
}

export function useInvalidate() {
  const qc = useQueryClient();
  return useCallback(() => {
    qc.invalidateQueries({ queryKey: getListRecordsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetSummaryQueryKey() });
  }, [qc]);
}
export function useInvalidateSettings() {
  const qc = useQueryClient();
  return useCallback(() => { qc.invalidateQueries({ queryKey: getGetSettingsQueryKey() }); }, [qc]);
}

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}
