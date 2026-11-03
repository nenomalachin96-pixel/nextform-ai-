import { useEffect, useRef } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useI18n } from '@/lib/i18n';
import type { ActivityListItem } from '@workspace/api-client-react';

export function ActivityDeleteConfirmation({
  activity, open, pending, onOpenChange, onConfirm,
}: {
  activity: ActivityListItem | null;
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const returnFocusTo = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      if (active instanceof HTMLElement) returnFocusTo.current = active;
      return;
    }
    if (returnFocusTo.current?.isConnected) returnFocusTo.current.focus();
    returnFocusTo.current = null;
  }, [open]);
  if (!activity) return null;

  return <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent data-testid="dialog-delete-activity">
      <AlertDialogHeader>
        <AlertDialogTitle data-testid="text-delete-activity-title">
          {t(`Eliminare “${activity.title}”?`, `¿Eliminar “${activity.title}”?`)}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {t(
            'Verrà eliminata solo questa attività. Cliente, lead, opportunità e gli altri dati collegati resteranno invariati.',
            'Se eliminará únicamente esta actividad. El cliente, el lead, la oportunidad y los demás datos vinculados permanecerán intactos.',
          )}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel disabled={pending} data-testid="button-cancel-delete-activity">
          {t('Annulla', 'Cancelar')}
        </AlertDialogCancel>
        <AlertDialogAction
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          disabled={pending}
          onClick={(event) => {
            event.preventDefault();
            if (!pending) onConfirm();
          }}
          data-testid="button-confirm-delete-activity"
        >
          {pending ? t('Eliminazione…', 'Eliminando…') : t('Elimina attività', 'Eliminar actividad')}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
