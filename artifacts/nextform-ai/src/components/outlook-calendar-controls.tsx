import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createOutlookCalendarEvent,
  getListOutlookCalendarEventsQueryKey,
  getListOutlookCalendarEventOperationsQueryKey,
  listOutlookCalendarEvents,
  listOutlookCalendarEventOperations,
  retryOutlookCalendarEventOperation,
  type IntegrationProvider,
  type OutlookCalendarEventOperation,
  type OutlookCalendarEventInput,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/hooks/use-toast';

function addDays(date: Date, amount: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function localInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function fromLocalInput(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function safeErrorCode(error: unknown) {
  const code = (error as { data?: { error?: unknown } })?.data?.error;
  return typeof code === 'string' && /^[A-Z0-9_]{2,80}$/.test(code) ? code : 'OUTLOOK_CALENDAR_PROVIDER_ERROR';
}

type Draft = {
  subject: string;
  description: string;
  start: string;
  end: string;
  location: string;
};

function initialDraft(): Draft {
  const now = new Date();
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 1);
  const end = new Date(start);
  end.setHours(end.getHours() + 1);
  return { subject: '', description: '', start: localInput(start), end: localInput(end), location: '' };
}

export type OutlookCalendarPrefill = {
  subject: string;
  description?: string;
};

export function OutlookCalendarControls({
  provider,
  prefill,
  offerOnly = false,
  onEventCreated,
}: {
  provider: IntegrationProvider;
  prefill?: OutlookCalendarPrefill;
  offerOnly?: boolean;
  onEventCreated?: () => void;
}) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const now = useMemo(() => new Date(), []);
  const [range, setRange] = useState({
    startDateTime: now.toISOString(),
    endDateTime: addDays(now, 7).toISOString(),
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [requestId, setRequestId] = useState('');
  const [formError, setFormError] = useState('');
  const [activeOperationId, setActiveOperationId] = useState('');
  const [activeOperationCanRetry, setActiveOperationCanRetry] = useState(false);
  const connected = provider.status === 'connected';
  const queryKey = getListOutlookCalendarEventsQueryKey(range);
  const events = useQuery({
    queryKey,
    queryFn: () => listOutlookCalendarEvents(range),
    enabled: false,
    retry: false,
  });
  const operationQuery = useQuery({
    queryKey: getListOutlookCalendarEventOperationsQueryKey(),
    queryFn: () => listOutlookCalendarEventOperations(),
    retry: false,
  });
  function resetAfterSave() {
    setDialogOpen(false);
    setPreview(false);
    setDraft(initialDraft());
    setRequestId('');
    setFormError('');
    setActiveOperationId('');
    setActiveOperationCanRetry(false);
  }
  function handleOperationResult(operation: OutlookCalendarEventOperation) {
    setActiveOperationId(operation.operationId);
    setActiveOperationCanRetry(operation.canRetry);
    if (operation.status === 'saved') {
      resetAfterSave();
      toast({
        title: t('Evento salvato in Outlook Calendar', 'Evento guardado en Outlook Calendar'),
        description: operation.subject,
      });
      onEventCreated?.();
      return;
    }
    setFormError(operation.status === 'pending'
      ? t('Esito ancora da verificare. Controlla lo stato prima di riprovare: non verrà creato un nuovo evento alla cieca.', 'El resultado aún debe verificarse. Comprueba el estado antes de reintentar: no se creará otro evento a ciegas.')
      : errorMessage(operation.errorCode ?? 'OUTLOOK_CALENDAR_PROVIDER_ERROR'));
    toast({
      title: operation.status === 'pending'
        ? t('Evento in verifica', 'Evento pendiente de verificación')
        : t('Evento non confermato', 'Evento no confirmado'),
      description: operation.subject,
      variant: 'destructive',
    });
  }
  const create = useMutation({
    mutationFn: (data: OutlookCalendarEventInput) => createOutlookCalendarEvent(data),
    onSuccess: async (operation) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListOutlookCalendarEventOperationsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ['/api/integration-hub/outlook-calendar/events'] }),
      ]);
      handleOperationResult(operation);
    },
    onError: (error) => setFormError(errorMessage(safeErrorCode(error))),
  });
  const retry = useMutation({
    mutationFn: (operationId: string) => retryOutlookCalendarEventOperation(operationId),
    onSuccess: async (operation) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListOutlookCalendarEventOperationsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: ['/api/integration-hub/outlook-calendar/events'] }),
      ]);
      handleOperationResult(operation);
    },
    onError: (error) => setFormError(errorMessage(safeErrorCode(error))),
  });

  function errorMessage(code: string) {
    if (code.includes('IDEMPOTENCY_CONFLICT')) {
      return t('Questa richiesta è già collegata a dati diversi. Apri una nuova anteprima invece di ripetere l’operazione.', 'Esta solicitud ya está vinculada a otros datos. Abre una nueva vista previa en lugar de repetirla.');
    }
    if (code.includes('ACCOUNT_CHANGED')) {
      return t('Riconnetti l’account Outlook usato per questa richiesta prima di riprenderla.', 'Vuelve a conectar la cuenta de Outlook usada para esta solicitud antes de continuar.');
    }
    if (code.includes('RECONCILIATION_INCOMPLETE')) {
      return t('La verifica remota non è completa. Nessun nuovo evento è stato inviato; riprova la verifica.', 'La comprobación remota no terminó. No se envió otro evento; vuelve a intentarlo.');
    }
    if (code.includes('OPERATION_NOT_FOUND') || code.includes('OPERATION_UNAVAILABLE')) {
      return t('Non è stato possibile recuperare lo stato salvato. Aggiorna l’elenco e riprova.', 'No se pudo recuperar el estado guardado. Actualiza la lista e inténtalo de nuevo.');
    }
    if (code.includes('REAUTH_REQUIRED') || code.includes('PERMISSION_REQUIRED')) {
      return t('Permessi Calendar insufficienti. Riconnetti Microsoft concedendo Calendars.ReadWrite.', 'Permisos de Calendar insuficientes. Reconecta Microsoft y concede Calendars.ReadWrite.');
    }
    if (code.includes('TOKEN_REJECTED') || code.includes('TOKEN_EXPIRED')) {
      return t('La sessione Microsoft è scaduta. Riconnetti il Calendario e riprova.', 'La sesión de Microsoft caducó. Reconecta Calendar e inténtalo de nuevo.');
    }
    if (code.includes('TIMEOUT')) return t('La risposta non è arrivata. Verifica prima lo stato salvato per evitare duplicati.', 'No llegó la respuesta. Comprueba primero el estado guardado para evitar duplicados.');
    if (code.includes('INVALID_RANGE') || code.includes('INVALID_TIMEZONE')) {
      return t('Controlla date, orari e fuso selezionati.', 'Revisa las fechas, horas y la zona horaria seleccionadas.');
    }
    return t('Operazione Calendar non riuscita. I dati restano disponibili per riprovare.', 'No se pudo completar la operación de Calendar. Los datos siguen disponibles para reintentar.');
  }

  const startDate = new Date(draft.start);
  const endDate = new Date(draft.end);
  const canPreview = !!draft.subject.trim()
    && Number.isFinite(startDate.getTime())
    && Number.isFinite(endDate.getTime())
    && endDate > startDate;

  function openCreateDialog() {
    setDraft(prefill
      ? { subject: prefill.subject, description: prefill.description ?? '', start: '', end: '', location: '' }
      : initialDraft());
    setRequestId(crypto.randomUUID());
    setFormError('');
    setActiveOperationId('');
    setActiveOperationCanRetry(false);
    setPreview(false);
    setDialogOpen(true);
  }

  function confirmCreate() {
    if (!canPreview || !requestId || create.isPending || retry.isPending || activeOperationId) return;
    create.mutate({
      subject: draft.subject.trim(),
      description: draft.description,
      startDateTime: fromLocalInput(draft.start),
      endDateTime: fromLocalInput(draft.end),
      timeZone: 'UTC',
      ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
      confirmed: true,
      idempotencyKey: requestId,
    });
  }

  const showAsText = (showAs: string) => ({
    free: t('Libero', 'Libre'),
    tentative: t('Provvisorio', 'Provisional'),
    busy: t('Occupato', 'Ocupado'),
    oof: t('Fuori sede', 'Fuera de la oficina'),
    workingElsewhere: t('Altrove', 'Trabajando en otro lugar'),
    unknown: t('Stato non disponibile', 'Estado no disponible'),
  } as Record<string, string>)[showAs] ?? t('Stato non disponibile', 'Estado no disponible');

  return <div className="mt-3 rounded-md border border-border p-3 sm:col-span-2" data-testid="outlook-calendar-controls">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-medium">{t('Calendario Outlook', 'Calendario de Outlook')}</h3>
        <p className="text-xs text-muted-foreground">{offerOnly
          ? t('Attività salvata nel CRM. L’evento Outlook è un passaggio facoltativo e richiede un’ulteriore conferma.', 'Actividad guardada en el CRM. El evento de Outlook es opcional y requiere una confirmación adicional.')
          : t('La lettura non modifica eventi. La creazione richiede una conferma separata.', 'La lectura no modifica eventos. Crear requiere una confirmación explícita.')}</p>
      </div>
      {connected && <div className="flex flex-wrap gap-2">
        {!offerOnly && <Button size="sm" variant="outline" onClick={() => void events.refetch()} disabled={events.isFetching}
          data-testid="button-read-outlook-calendar">
          {events.isFetching ? t('Lettura…', 'Leyendo…') : t('Leggi disponibilità', 'Consultar disponibilidad')}
        </Button>}
        <Button size="sm" onClick={openCreateDialog} data-testid={offerOnly ? 'button-offer-outlook-event' : 'button-create-outlook-event'}>
          {offerOnly ? t('Aggiungi a Outlook Calendar', 'Añadir a Outlook Calendar') : t('Prepara evento', 'Preparar evento')}
        </Button>
      </div>}
    </div>
    {!connected && <p className="mt-2 text-xs text-muted-foreground" data-testid="outlook-calendar-not-ready">
      {provider.status === 'reconnect_required'
        ? t('Riconnetti Microsoft per concedere e verificare Calendars.ReadWrite.', 'Reconecta Microsoft para conceder y verificar Calendars.ReadWrite.')
        : provider.status === 'configured'
          ? t('Permesso presente ma non verificato. Usa “Verifica permessi” nell’Integration Hub.', 'Permiso disponible, aún sin verificar. Usa “Verificar permisos” en Integration Hub.')
        : t('Collega Outlook Calendar per leggere la disponibilità e creare eventi con conferma.', 'Conecta Outlook Calendar para consultar disponibilidad y crear eventos con confirmación.')}
    </p>}
    {!offerOnly && events.isFetching && <p className="mt-3 text-xs text-muted-foreground" role="status">{t('Caricamento eventi…', 'Cargando eventos…')}</p>}
    {!offerOnly && events.isError && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-destructive" role="alert">
      <span>{errorMessage(safeErrorCode(events.error))}</span>
      <Button size="sm" variant="outline" onClick={() => void events.refetch()} disabled={events.isFetching}>{t('Riprova', 'Reintentar')}</Button>
    </div>}
    {!offerOnly && events.data && (events.data.events.length === 0
      ? <p className="mt-3 text-xs text-muted-foreground" data-testid="outlook-calendar-empty">{t('Nessun evento nell’intervallo selezionato.', 'No hay eventos en el intervalo seleccionado.')}</p>
      : <ul className="mt-3 divide-y divide-border" data-testid="outlook-calendar-events">
        {events.data.events.map((event) => <li key={event.id} className="flex flex-wrap justify-between gap-2 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate font-medium">{event.subject || t('Senza titolo', 'Sin título')}</span>
          <span className="text-muted-foreground">{new Date(event.startDateTime).toLocaleString(locale)} – {new Date(event.endDateTime).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</span>
          <span className="rounded border border-border px-1.5 py-0.5">{showAsText(event.showAs)}</span>
        </li>)}
      </ul>)}
    {operationQuery.isError && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-destructive" role="alert">
      <span>{t('Non è stato possibile caricare lo stato degli eventi confermati.', 'No se pudo cargar el estado de los eventos confirmados.')}</span>
      <Button size="sm" variant="outline" onClick={() => void operationQuery.refetch()} disabled={operationQuery.isFetching}>
        {t('Riprova', 'Reintentar')}
      </Button>
    </div>}
    {(operationQuery.data?.operations.length ?? 0) > 0 && <section
      className="mt-3 border-t border-border pt-3"
      aria-label={t('Operazioni Calendar', 'Operaciones de Calendar')}
      data-testid="outlook-calendar-operations"
    >
      <h4 className="text-xs font-medium">{t('Stato degli eventi richiesti', 'Estado de los eventos solicitados')}</h4>
      <ul className="mt-2 divide-y divide-border">
        {operationQuery.data?.operations.map((operation) => <li
          key={operation.operationId}
          className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
          data-testid={`calendar-operation-${operation.status}`}
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{operation.subject}</p>
            <p className="text-muted-foreground">
              {new Date(operation.startDateTime).toLocaleString(locale)}
              {' · '}
              {operation.status === 'saved'
                ? t('Salvato', 'Guardado')
                : operation.status === 'pending'
                  ? t('Esito da verificare', 'Resultado pendiente de verificar')
                  : t('Non riuscito', 'No se pudo completar')}
            </p>
            {operation.errorCode && operation.status !== 'saved' && <p className="mt-0.5 text-muted-foreground">
              {errorMessage(operation.errorCode)}
            </p>}
          </div>
          {operation.status !== 'saved' && (operation.canRetry
            ? <Button
              size="sm"
              variant="outline"
              onClick={() => retry.mutate(operation.operationId)}
              disabled={retry.isPending}
              aria-label={t(`Verifica o riprova ${operation.subject}`, `Verificar o reintentar ${operation.subject}`)}
            >
              {retry.isPending && retry.variables === operation.operationId
                ? t('Verifica…', 'Verificando…')
                : t('Verifica / riprova', 'Verificar / reintentar')}
            </Button>
            : <span className="max-w-52 text-right text-muted-foreground">
              {t('Ricollega lo stesso account Outlook per riprendere.', 'Vuelve a conectar la misma cuenta de Outlook para continuar.')}
            </span>)}
        </li>)}
      </ul>
    </section>}

    <Dialog open={dialogOpen} onOpenChange={(open) => {
      if (!create.isPending && !retry.isPending) setDialogOpen(open);
      if (!open) setFormError('');
    }}>
      <DialogContent data-testid="dialog-outlook-calendar-event">
        <DialogHeader>
          <DialogTitle>{preview ? t('Conferma evento Outlook', 'Confirmar evento de Outlook') : t('Prepara evento Outlook', 'Preparar evento de Outlook')}</DialogTitle>
          <DialogDescription>{t('Nessun evento viene creato prima della conferma finale.', 'No se crea ningún evento antes de la confirmación final.')}</DialogDescription>
        </DialogHeader>
        {!preview ? <div className="grid gap-3">
          <label className="grid gap-1 text-sm">{t('Titolo', 'Título')}<Input autoFocus maxLength={255} value={draft.subject} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">{t('Inizio', 'Inicio')}<Input type="datetime-local" value={draft.start} onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
            <label className="grid gap-1 text-sm">{t('Fine', 'Fin')}<Input type="datetime-local" value={draft.end} onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label>
          </div>
          <label className="grid gap-1 text-sm">{t('Luogo (facoltativo)', 'Lugar (opcional)')}<Input maxLength={300} value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} /></label>
          <label className="grid gap-1 text-sm">{t('Descrizione (facoltativa)', 'Descripción (opcional)')}<Textarea maxLength={4000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
        </div> : <div className="rounded-md border border-border p-3 text-sm" data-testid="outlook-event-preview">
          <p className="font-medium">{draft.subject}</p>
          <p className="mt-1 text-muted-foreground">{startDate.toLocaleString(locale)} – {endDate.toLocaleString(locale)}</p>
          {draft.location.trim() && <p className="mt-1 text-muted-foreground">{draft.location}</p>}
          {draft.description.trim() && <p className="mt-2 whitespace-pre-wrap">{draft.description}</p>}
        </div>}
        {formError && <p className="text-sm text-destructive" role="alert" data-testid="outlook-event-error">{formError}</p>}
        <DialogFooter>
          {preview
            ? <><Button type="button" variant="outline" disabled={create.isPending || retry.isPending || !!activeOperationId} onClick={() => setPreview(false)}>{t('Modifica', 'Editar')}</Button>
              {activeOperationId
                ? activeOperationCanRetry
                  ? <Button type="button" disabled={retry.isPending} onClick={() => retry.mutate(activeOperationId)} data-testid="button-reconcile-outlook-event">
                    {retry.isPending ? t('Verifica…', 'Verificando…') : t('Verifica e riprendi', 'Verificar y continuar')}
                  </Button>
                  : <Button type="button" disabled>{t('Riconnetti per riprendere', 'Reconecta para continuar')}</Button>
                : <Button type="button" disabled={create.isPending} onClick={confirmCreate} data-testid="button-confirm-create-outlook-event">
                  {create.isPending ? t('Creazione…', 'Creando…') : t('Conferma e crea evento', 'Confirmar y crear evento')}
                </Button>}</>
            : <><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>{t('Annulla', 'Cancelar')}</Button>
              <Button type="button" disabled={!canPreview} onClick={() => { setFormError(''); setPreview(true); }} data-testid="button-preview-outlook-event">
                {t('Anteprima', 'Vista previa')}
              </Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
