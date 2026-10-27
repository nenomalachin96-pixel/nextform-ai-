import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Clock3, Send, Trash2 } from 'lucide-react';
import {
  getListRecordsQueryKey, getListSocialConnectionsQueryKey, getListSocialQueueQueryKey,
  useCreateSocialQueueItem, useDeleteSocialQueueItem, useListRecords,
  useListSocialConnections, useListSocialQueue, usePublishSocialQueueItem,
  useUpdateSocialQueueItem, type SocialPlatform, type SocialQueueItem, type WorkRecord,
} from '@workspace/api-client-react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyBlock, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { SocialConnectionsPanel } from '@/components/social-connections-panel';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { useInvalidate, useSignedIn } from '@/lib/use-auth-query';

const PLATFORM_OPTIONS: { value: SocialPlatform; labels: [string, string] }[] = [
  { value: 'instagram', labels: ['Instagram', 'Instagram'] },
  { value: 'tiktok', labels: ['TikTok', 'TikTok'] },
];

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function localDateTimeValue(value?: string | null) {
  if (!value) return '';
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

export default function Social() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const connectionsQuery = useListSocialConnections({
    query: { enabled: signedIn, queryKey: getListSocialConnectionsQueryKey() },
  });
  const queueQuery = useListSocialQueue({
    query: { enabled: signedIn, queryKey: getListSocialQueueQueryKey() },
  });
  const draftParams = { kind: 'draft' as const };
  const draftsQuery = useListRecords(draftParams, {
    query: { enabled: signedIn, queryKey: getListRecordsQueryKey(draftParams) },
  });
  const create = useCreateSocialQueueItem();
  const update = useUpdateSocialQueueItem();
  const remove = useDeleteSocialQueueItem();
  const publish = usePublishSocialQueueItem();

  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(dayKey(today));
  const [draftId, setDraftId] = useState('');
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [accountId, setAccountId] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [publishId, setPublishId] = useState<string | null>(null);
  const [publishError, setPublishError] = useState('');

  const items = queueQuery.data ?? [];
  const drafts = draftsQuery.data ?? [];
  const activeConnection = connectionsQuery.data?.find((connection) => connection.platform === platform);
  const connectedAccounts = activeConnection?.status === 'connected' ? activeConnection.accounts : [];
  const selectedPublishItem = items.find((item) => item.id === publishId);
  const selectedDraft = drafts.find((draft) => draft.id === draftId);
  const busy = create.isPending || update.isPending;

  const clearForm = () => {
    setDraftId('');
    setPlatform('instagram');
    setAccountId('');
    setScheduledAt('');
    setEditingId(null);
    setFormError('');
  };

  const saveQueueItem = () => {
    if (!draftId || !selectedDraft || !selectedDraft.content?.trim()) {
      setFormError(t('Scegli una bozza salvata con contenuto.', 'Elige un borrador guardado con contenido.'));
      return;
    }
    setFormError('');
    const time = scheduledAt ? new Date(scheduledAt).toISOString() : null;
    const onSuccess = () => {
      clearForm();
      queryClient.invalidateQueries({ queryKey: getListSocialQueueQueryKey() });
    };
    const onError = (error: unknown) => setFormError(errMsg(error));
    if (editingId) {
      update.mutate({ itemId: editingId, data: { scheduledAt: time, accountId: accountId || null } }, { onSuccess, onError });
    } else {
      create.mutate({ data: { draftId, platform, accountId: accountId || null, scheduledAt: time } }, { onSuccess, onError });
    }
  };

  const editItem = (item: SocialQueueItem) => {
    const draft = drafts.find((candidate) => candidate.id === item.draftId);
    setDraftId(item.draftId);
    setPlatform(item.platform);
    setAccountId(item.accountId ?? '');
    setScheduledAt(localDateTimeValue(item.scheduledAt));
    setEditingId(item.id);
    setFormError(draft ? '' : t('La bozza collegata non è disponibile.', 'El borrador vinculado no está disponible.'));
  };

  const deleteItem = (item: SocialQueueItem) => {
    remove.mutate({ itemId: item.id }, {
      onSuccess: () => invalidate(),
    });
  };

  const confirmPublish = () => {
    if (!publishId) return;
    publish.mutate({ itemId: publishId, data: { confirmed: true } }, {
      onSuccess: () => {
        setPublishId(null);
        setPublishError('');
        invalidate();
      },
      onError: (error) => setPublishError(errMsg(error)),
    });
  };

  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const mondayOffset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
  const calendarCells: (Date | null)[] = [
    ...Array.from({ length: mondayOffset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => new Date(month.getFullYear(), month.getMonth(), index + 1)),
  ];
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2024, 0, 1 + index)));
  const countForDay = (day: Date) => items.filter((item) => item.scheduledAt && dayKey(new Date(item.scheduledAt)) === dayKey(day)).length;
  const agendaItems = items.filter((item) => item.scheduledAt && dayKey(new Date(item.scheduledAt)) === selectedDay);
  const monthTitle = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' });

  const itemTitle = (item: SocialQueueItem) =>
    drafts.find((draft) => draft.id === item.draftId)?.title ?? t('Bozza non disponibile', 'Borrador no disponible');
  const statusLabel = (item: SocialQueueItem) => {
    if (item.status === 'published') return t('Pubblicato', 'Publicado');
    if (item.status === 'error') return t('Errore', 'Error');
    if (item.status === 'scheduled') return t('Programmato', 'Programado');
    return t('Bozza in coda', 'Borrador en cola');
  };

  return (
    <div>
      <PageHeader
        kicker={t('Pianificazione editoriale', 'Planificación editorial')}
        title={t('Social', 'Social')}
        desc={t('Calendario e coda collegati alle bozze salvate. Nessun post viene pubblicato automaticamente.', 'Calendario y cola vinculados a borradores guardados. Ninguna publicación se envía automáticamente.')}
        actions={<Link href="/drafts"><Button variant="outline" data-testid="link-social-drafts">{t('Apri Bozze', 'Abrir borradores')}</Button></Link>}
      />

      <div className="space-y-5">
        <SocialConnectionsPanel />

        <section className="panel p-5" data-testid="panel-social-compose">
          <div className="mb-4">
            <div className="kicker">{t('Coda di pubblicazione', 'Cola de publicación')}</div>
            <h2 className="mt-1 text-lg font-semibold">{editingId ? t('Modifica programmazione', 'Editar programación') : t('Aggiungi una bozza alla coda', 'Añadir un borrador a la cola')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('Il contenuto resta nella sezione Bozze; qui vengono salvati solo riferimenti e metadati di programmazione.', 'El contenido permanece en Borradores; aquí solo se guardan referencias y metadatos de programación.')}</p>
          </div>
          {draftsQuery.isLoading ? <LoadingRows /> : draftsQuery.isError ? (
            <ErrorBlock onRetry={() => draftsQuery.refetch()} message={errMsg(draftsQuery.error)} />
          ) : !drafts.length ? (
            <EmptyBlock title={t('Nessuna bozza disponibile', 'No hay borradores disponibles')} desc={t('Crea prima una bozza di contenuto.', 'Crea primero un borrador de contenido.')} />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block text-xs text-muted-foreground">
                {t('Bozza salvata', 'Borrador guardado')}
                <select value={draftId} onChange={(event) => setDraftId(event.target.value)} disabled={!!editingId}
                  className="mt-1.5 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-social-draft">
                  <option value="">{t('Seleziona una bozza', 'Selecciona un borrador')}</option>
                  {drafts.map((draft) => <option key={draft.id} value={draft.id}>{draft.title}</option>)}
                </select>
              </label>
              <label className="block text-xs text-muted-foreground">
                {t('Canale', 'Canal')}
                <select value={platform} onChange={(event) => { setPlatform(event.target.value as SocialPlatform); setAccountId(''); }} disabled={!!editingId}
                  className="mt-1.5 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-social-platform">
                  {PLATFORM_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(...option.labels)}</option>)}
                </select>
              </label>
              <label className="block text-xs text-muted-foreground">
                {t('Account collegato', 'Cuenta conectada')}
                <select value={accountId} onChange={(event) => setAccountId(event.target.value)}
                  className="mt-1.5 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid="select-social-account">
                  <option value="">{t('Nessun account selezionato', 'Ninguna cuenta seleccionada')}</option>
                  {connectedAccounts.map((account) => <option key={account.id} value={account.id}>{account.accountName} · {account.externalAccountId}</option>)}
                </select>
              </label>
              <label className="block text-xs text-muted-foreground">
                {t('Data e ora (facoltative)', 'Fecha y hora (opcional)')}
                <Input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} data-testid="input-social-scheduled-at" />
              </label>
            </div>
          )}
          {formError && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-social-form-error">{formError}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={saveQueueItem} disabled={busy || draftsQuery.isLoading || !drafts.length} data-testid="button-save-social-queue">
              {busy ? t('Salvataggio...', 'Guardando...') : editingId ? t('Aggiorna programmazione', 'Actualizar programación') : t('Aggiungi alla coda', 'Añadir a la cola')}
            </Button>
            {editingId && <Button variant="ghost" onClick={clearForm}>{t('Annulla', 'Cancelar')}</Button>}
          </div>
        </section>

        <section className="panel p-5" data-testid="panel-social-calendar">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <div className="kicker">{t('Calendario contenuti', 'Calendario de contenido')}</div>
              <h2 className="mt-1 text-lg font-semibold capitalize">{monthTitle}</h2>
            </div>
            <div className="flex gap-1">
              <Button variant="outline" size="icon" aria-label={t('Mese precedente', 'Mes anterior')} onClick={() => {
                const next = new Date(month.getFullYear(), month.getMonth() - 1, 1);
                setMonth(next); setSelectedDay(dayKey(next));
              }}><ChevronLeft className="h-4 w-4" /></Button>
              <Button variant="outline" size="icon" aria-label={t('Mese successivo', 'Mes siguiente')} onClick={() => {
                const next = new Date(month.getFullYear(), month.getMonth() + 1, 1);
                setMonth(next); setSelectedDay(dayKey(next));
              }}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
          {queueQuery.isLoading ? <LoadingRows /> : queueQuery.isError ? (
            <ErrorBlock onRetry={() => queueQuery.refetch()} message={errMsg(queueQuery.error)} />
          ) : (
            <>
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-mono uppercase text-muted-foreground">
                {weekdays.map((weekday, index) => <div key={index} className="py-2">{weekday}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {calendarCells.map((day, index) => day ? (
                  <button key={dayKey(day)} type="button" onClick={() => setSelectedDay(dayKey(day))}
                    aria-pressed={selectedDay === dayKey(day)}
                    className={'min-h-14 rounded-md border p-2 text-left text-sm transition-colors ' + (selectedDay === dayKey(day) ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-card hover:bg-muted/50')}
                    data-testid={'social-calendar-day-' + dayKey(day)}>
                    <span>{day.getDate()}</span>
                    {countForDay(day) > 0 && <span className="mt-1 block font-mono text-[10px]">{countForDay(day)} {t('in coda', 'en cola')}</span>}
                  </button>
                ) : <div key={'blank-' + index} className="min-h-14" />)}
              </div>
              <div className="mt-5 border-t border-border pt-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-medium">
                  <Clock3 className="h-4 w-4 text-primary" />
                  {new Date(selectedDay + 'T12:00:00').toLocaleDateString(locale, { dateStyle: 'full' })}
                </div>
                {!agendaItems.length ? <p className="text-xs text-muted-foreground">{t('Nessun contenuto programmato per questo giorno.', 'No hay contenido programado para este día.')}</p> :
                  <div className="space-y-2">
                    {agendaItems.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3">
                      <div><div className="text-sm font-medium">{itemTitle(item)}</div><div className="text-xs text-muted-foreground">{item.platform} · {new Date(item.scheduledAt!).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</div></div>
                      <span className="font-mono text-[10px] text-muted-foreground">{statusLabel(item)}</span>
                    </div>)}
                  </div>}
              </div>
            </>
          )}
        </section>

        <section className="panel p-5" data-testid="panel-social-queue">
          <div className="mb-4 flex items-center gap-2"><Send className="h-4 w-4 text-primary" /><h2 className="text-lg font-semibold">{t('Coda', 'Cola')}</h2></div>
          {queueQuery.isLoading ? <LoadingRows /> : queueQuery.isError ? <ErrorBlock onRetry={() => queueQuery.refetch()} message={errMsg(queueQuery.error)} /> :
            !items.length ? <EmptyBlock title={t('Coda vuota', 'Cola vacía')} desc={t('Aggiungi una bozza salvata per iniziare la pianificazione.', 'Añade un borrador guardado para comenzar la planificación.')} /> :
              <div className="space-y-2">
                {items.map((item) => {
                  const itemConnection = connectionsQuery.data?.find((connection) => connection.platform === item.platform);
                  const itemAccount = itemConnection?.accounts.find((account) => account.id === item.accountId);
                  const canPublish = item.status !== 'published' && itemAccount?.status === 'connected' && itemConnection?.status === 'connected';
                  const published = item.status === 'published';
                  return (
                    <article key={item.id} className="flex flex-col gap-3 rounded-md border border-border bg-card/60 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid={'social-queue-item-' + item.id}>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{itemTitle(item)}</div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{item.platform}</span><span>{statusLabel(item)}</span>
                          {item.scheduledAt && <time dateTime={item.scheduledAt}>{new Date(item.scheduledAt).toLocaleString(locale)}</time>}
                          {itemAccount && <span>{itemAccount.accountName}</span>}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {!published && <Button size="sm" variant="outline" onClick={() => editItem(item)} data-testid={'button-edit-social-queue-' + item.id}>{t('Programma', 'Programar')}</Button>}
                        {!published && <Button size="sm" variant="outline" onClick={() => deleteItem(item)} disabled={remove.isPending} aria-label={t('Rimuovi dalla coda', 'Quitar de la cola')} data-testid={'button-delete-social-queue-' + item.id}><Trash2 className="h-3.5 w-3.5" /></Button>}
                        <Button size="sm" disabled={!canPublish || publish.isPending} onClick={() => { setPublishId(item.id); setPublishError(''); }}
                          title={!canPublish ? t('Collega un account social prima di pubblicare.', 'Conecta una cuenta social antes de publicar.') : undefined}
                          data-testid={'button-publish-social-' + item.id}>
                          <Send className="mr-1 h-3.5 w-3.5" />{published ? t('Pubblicato', 'Publicado') : t('Pubblica…', 'Publicar…')}
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>}
          {remove.isError && <p className="mt-3 text-xs text-destructive" role="alert">{errMsg(remove.error)}</p>}
          <p className="mt-4 text-xs text-muted-foreground">{t('La pubblicazione richiede sempre conferma manuale e un provider realmente collegato.', 'La publicación siempre requiere confirmación manual y un proveedor conectado de verdad.')}</p>
        </section>
      </div>

      <Dialog open={!!publishId} onOpenChange={(open) => { if (!open && !publish.isPending) setPublishId(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Conferma pubblicazione', 'Confirmar publicación')}</DialogTitle>
            <DialogDescription>{t('Il contenuto verrà inviato solo dopo questa conferma esplicita. Controlla bozza, canale e account prima di continuare.', 'El contenido solo se enviará tras esta confirmación explícita. Revisa el borrador, el canal y la cuenta antes de continuar.')}</DialogDescription>
          </DialogHeader>
          {selectedPublishItem && <div className="rounded-md border border-border p-3 text-sm">
            <div className="font-medium">{itemTitle(selectedPublishItem)}</div>
            <div className="mt-1 text-xs text-muted-foreground">{selectedPublishItem.platform} · {selectedPublishItem.scheduledAt ? new Date(selectedPublishItem.scheduledAt).toLocaleString(locale) : t('Senza orario', 'Sin hora')}</div>
          </div>}
          {publishError && <p className="text-sm text-destructive" role="alert">{publishError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPublishId(null)} disabled={publish.isPending}>{t('Annulla', 'Cancelar')}</Button>
            <Button onClick={confirmPublish} disabled={!selectedPublishItem || publish.isPending} data-testid="button-confirm-social-publish">
              {publish.isPending ? t('Verifica provider...', 'Verificando proveedor...') : t('Conferma e pubblica', 'Confirmar y publicar')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
