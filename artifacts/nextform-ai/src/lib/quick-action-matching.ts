export type QuickRecordCandidate = {
  id: string;
  kind: string;
  title: string;
  contact?: string | null;
};

export function normalizeQuickDuplicateKey(value: string | null | undefined) {
  return (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findDuplicateOpportunity<T extends QuickRecordCandidate>(
  records: readonly T[],
  title: string,
  contact: string,
) {
  const normalizedTitle = normalizeQuickDuplicateKey(title);
  const normalizedContact = normalizeQuickDuplicateKey(contact);
  if (!normalizedTitle) return null;
  return records.find((record) =>
    record.kind === 'opportunity' &&
    normalizeQuickDuplicateKey(record.title) === normalizedTitle &&
    normalizeQuickDuplicateKey(record.contact) === normalizedContact,
  ) ?? null;
}

export function findDuplicatePrompt<T extends QuickRecordCandidate>(records: readonly T[], title: string) {
  const normalizedTitle = normalizeQuickDuplicateKey(title);
  if (!normalizedTitle) return null;
  return records.find((record) =>
    record.kind === 'prompt' && normalizeQuickDuplicateKey(record.title) === normalizedTitle,
  ) ?? null;
}

export function duplicateRecordIdFromError(error: unknown) {
  if (!error || typeof error !== 'object' || !('data' in error)) return null;
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return null;
  const response = data as { error?: unknown; existingRecordId?: unknown };
  return response.error === 'DUPLICATE' && typeof response.existingRecordId === 'string'
    ? response.existingRecordId
    : null;
}
