import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';

type Props = {
  page: number;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  testid: string;
};

export function PaginationControls({ page, hasNext, onPrevious, onNext, testid }: Props) {
  const { t } = useI18n();
  return (
    <nav className="flex items-center justify-end gap-2 py-3" aria-label={t('Paginazione', 'Paginación')} data-testid={testid}>
      <span className="mr-2 text-xs text-muted-foreground" aria-live="polite">
        {t(`Pagina ${page + 1}`, `Página ${page + 1}`)}
      </span>
      <Button type="button" size="sm" variant="outline" onClick={onPrevious} disabled={page === 0} data-testid={`${testid}-previous`}>
        <ChevronLeft className="mr-1 h-4 w-4" />{t('Indietro', 'Anterior')}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={onNext} disabled={!hasNext} data-testid={`${testid}-next`}>
        {t('Avanti', 'Siguiente')}<ChevronRight className="ml-1 h-4 w-4" />
      </Button>
    </nav>
  );
}
