export type QuickRecordCandidate = {
  id: string;
  kind: string;
  title: string;
  contact?: string | null;
};

export function normalizeQuickDuplicateKey(value: string | null | undefined) {
  return (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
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
