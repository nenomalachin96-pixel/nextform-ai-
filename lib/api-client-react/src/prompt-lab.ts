import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { customFetch } from './custom-fetch';

export type PromptSuggestionInput = {
  objective: string; title?: string; context?: string; audience?: string; tone?: string;
  constraints?: string; format?: string; clientId?: string; language: 'it' | 'es';
};
export type PromptSuggestion = {
  content: string; inputTokens: number; outputTokens: number; requestedModel: string;
  providerMode: 'openai' | 'development_mock' | 'unavailable';
};
export function useSuggestPrompt() {
  return useMutation<PromptSuggestion, unknown, PromptSuggestionInput>({
    mutationKey: ['suggest-prompt'],
    retry: false,
    mutationFn: (input) => customFetch<PromptSuggestion>('/api/prompts/suggest', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    }),
  });
}

export type SavedPromptTestResult = {
  id: string; content: string; inputTokens: number; outputTokens: number; requestedModel: string;
  providerMode: string; historySaved: boolean; replayed: boolean;
};
export type SavedPromptTestSummary = {
  id: string; recordVersion: string; createdAt: string; status: 'pending' | 'success' | 'error';
  requestedModel: string; providerMode: string; inputTokens: number | null; outputTokens: number | null; message: string;
};
export type SavedPromptTestDetail = SavedPromptTestSummary & {
  promptTitle: string; promptContent: string; history: Array<{ role: 'user' | 'assistant'; content: string }>;
  content: string | null; maxTokens: number; errorCode: string | null; completedAt: string | null;
};
export const promptTestHistoryKey = (id?: string) => ['prompt-test-history', id] as const;
export function useRunPromptTest() {
  return useMutation<SavedPromptTestResult, unknown, {
    promptId: string; requestId: string; recordVersion: string; message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
  }>({
    mutationKey: ['run-prompt-test'], retry: false,
    mutationFn: ({ promptId, ...data }) => customFetch(`/api/prompts/${encodeURIComponent(promptId)}/tests`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }),
  });
}
export function usePromptTestHistory(promptId?: string) {
  return useInfiniteQuery({
    queryKey: promptTestHistoryKey(promptId), enabled: !!promptId, initialPageParam: 0, retry: false,
    queryFn: ({ pageParam }) => customFetch<{ items: SavedPromptTestSummary[]; nextOffset: number | null }>(`/api/prompts/${encodeURIComponent(promptId!)}/tests?offset=${pageParam}`),
    getNextPageParam: page => page.nextOffset ?? undefined,
  });
}
export function usePromptTestDetail(promptId: string, testId: string | null) {
  return useQuery({
    queryKey: ['prompt-test-detail', promptId, testId], enabled: !!testId, retry: false,
    queryFn: () => customFetch<SavedPromptTestDetail>(`/api/prompts/${encodeURIComponent(promptId)}/tests/${encodeURIComponent(testId!)}`),
  });
}
