import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export default function NotFound() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <AlertCircle className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-gray-900">
              {t('Pagina non trovata (404)', 'Página no encontrada (404)')}
            </h1>
          </div>

          <p className="mt-4 text-sm text-gray-600">
            {t('La pagina richiesta non esiste o è stata spostata.', 'La página solicitada no existe o se ha movido.')}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
