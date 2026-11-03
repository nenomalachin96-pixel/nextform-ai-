import { useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormProvider, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Trash2 } from 'lucide-react';
import type { ActivityInput, ActivityListItem, ActivityUpdate } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';

const schema = z.object({
  type: z.enum(['call', 'email', 'meeting', 'message', 'note', 'follow_up']),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(10000),
  dueDate: z.string().min(1),
  status: z.enum(['open', 'completed']),
  priority: z.enum(['low', 'normal', 'high']),
});
type Values = z.infer<typeof schema>;
const blank = (): Values => ({ type: 'follow_up', title: '', description: '', dueDate: new Date().toISOString().slice(0, 10), status: 'open', priority: 'normal' });

export function ActivityEditor({ open, onOpenChange, activity, initialDraft, externalError, onSave, onDelete, pending, opportunityName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activity?: ActivityListItem | null;
  initialDraft?: ActivityInput;
  externalError?: string;
  onSave: (values: ActivityInput | ActivityUpdate) => void;
  onDelete?: () => void;
  pending: boolean;
  opportunityName?: string;
}) {
  const { t } = useI18n();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: blank(),
  });
  useEffect(() => {
    if (!open) return;
    form.reset(activity ? {
      type: activity.type, title: activity.title, description: activity.description ?? '',
      dueDate: activity.dueDate.slice(0, 10), status: activity.status, priority: activity.priority,
    } : { ...blank(), ...initialDraft });
  }, [open, activity, initialDraft, form.reset]);
  const submit = form.handleSubmit((values) => onSave(values));
  const typeLabels: Record<Values['type'], string> = {
    call: t('Chiamata', 'Llamada'), email: 'Email', meeting: t('Riunione', 'Reunión'),
    message: t('Messaggio', 'Mensaje'), note: t('Nota', 'Nota'), follow_up: t('Promemoria', 'Seguimiento'),
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl" data-testid="dialog-activity-editor">
      <DialogHeader>
        <DialogTitle>{activity ? t('Modifica attività', 'Editar actividad') : t('Nuova attività', 'Nueva actividad')}</DialogTitle>
        <DialogDescription>{opportunityName ?? t('Organizza il prossimo contatto commerciale.', 'Organiza el próximo contacto comercial.')}</DialogDescription>
      </DialogHeader>
      <FormProvider {...form}>
        <form onSubmit={submit} className="space-y-4" data-testid="form-activity">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Tipo', 'Tipo')}>
              <Select value={form.watch('type')} onValueChange={(v) => form.setValue('type', v as Values['type'])}>
                <SelectTrigger data-testid="select-activity-type"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(typeLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field label={t('Priorità', 'Prioridad')}>
              <Select value={form.watch('priority')} onValueChange={(v) => form.setValue('priority', v as Values['priority'])}>
                <SelectTrigger data-testid="select-activity-priority"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{t('Bassa', 'Baja')}</SelectItem><SelectItem value="normal">{t('Normale', 'Normal')}</SelectItem><SelectItem value="high">{t('Alta', 'Alta')}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('Titolo', 'Título')}>
                <Input maxLength={200} {...form.register('title')} data-testid="input-activity-title" aria-invalid={!!form.formState.errors.title} />
              </Field>
            </div>
            <Field label={t('Data di scadenza', 'Fecha de vencimiento')}>
              <Input type="date" {...form.register('dueDate')} data-testid="input-activity-due-date" />
            </Field>
            <Field label={t('Stato', 'Estado')}>
              <Select value={form.watch('status')} onValueChange={(v) => form.setValue('status', v as Values['status'])}>
                <SelectTrigger data-testid="select-activity-status"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="open">{t('Aperta', 'Abierta')}</SelectItem><SelectItem value="completed">{t('Completata', 'Completada')}</SelectItem></SelectContent>
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label={t('Descrizione', 'Descripción')}><Textarea rows={4} maxLength={10000} {...form.register('description')} data-testid="input-activity-description" /></Field>
            </div>
          </div>
          {form.formState.errors.title && <p className="text-sm text-destructive" role="alert" data-testid="text-activity-validation">{t('Inserisci un titolo valido.', 'Introduce un título válido.')}</p>}
          {form.formState.errors.dueDate && <p className="text-sm text-destructive" role="alert">{t('La data è obbligatoria.', 'La fecha es obligatoria.')}</p>}
          {externalError && <p className="text-sm text-destructive" role="alert" data-testid="text-activity-save-error">{externalError}</p>}
          <DialogFooter>
            {activity && onDelete && <Button type="button" variant="destructive" onClick={onDelete} disabled={pending} data-testid="button-delete-activity-from-editor">
              <Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina attività', 'Eliminar actividad')}
            </Button>}
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} data-testid="button-cancel-activity">{t('Annulla', 'Cancelar')}</Button>
            <Button type="submit" disabled={pending} data-testid="button-save-activity">{pending ? t('Salvataggio…', 'Guardando…') : t('Salva attività', 'Guardar actividad')}</Button>
          </DialogFooter>
        </form>
      </FormProvider>
    </DialogContent>
  </Dialog>;
}
