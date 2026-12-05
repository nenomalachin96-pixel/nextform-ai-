import { useEffect, useRef, useState } from 'react';
import { Check, FlaskConical, Play, RotateCcw, Trash2, Upload, Download } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  customFetch, exportBackup, getActiveTestDataScope, getGetSettingsQueryKey,
  setActiveTestDataScope, useGetSettings, useRestoreBackup,
  type Backup, type TestDataCleanupAllResult, type TestDataCleanupResult,
  type TestDataSession, type TestDataSessionGrant,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { useLanguageSwitch } from '@/lib/use-language-switch';
import { toast } from '@/hooks/use-toast';

function validate(x: unknown): Backup | string {
  const o = x as Partial<Backup> | null;
  if (!o || typeof o !== 'object') return 'format';
  if (o.schemaVersion !== 1 && o.schemaVersion !== 2) return 'schemaVersion';
  if (!Array.isArray(o.records)) return 'records';
  const bad = o.records.find((r) => !r || typeof r.id !== 'string' || typeof r.title !== 'string' || !r.title.trim() || typeof r.kind !== 'string');
  if (bad !== undefined) return 'records';
  const s = o.settings;
  if (!s || (s.language !== 'it' && s.language !== 'es') || typeof s.model !== 'string' || typeof s.maxTokens !== 'number') return 'settings';
  return o as Backup;
}

const testSessionsKey = ['test-data-sessions'] as const;

function TestDataPanel() {
  const { t, lang } = useI18n();
  const qc = useQueryClient();
  const [activeScope, setActiveScope] = useState(getActiveTestDataScope);
  const [busy, setBusy] = useState(false);
  const [preparingDelete, setPreparingDelete] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | 'all' | null>(null);
  const [deleteSnapshot, setDeleteSnapshot] = useState<{ target: string | 'all'; recordCount: number; sessionCount: number } | null>(null);
  const cleanupInFlight = useRef(false);
  const sessions = useQuery({
    queryKey: testSessionsKey,
    queryFn: () => customFetch<TestDataSession[]>('/api/test-data/sessions', { skipTestScope: true }),
    staleTime: 5_000,
  });
  useEffect(() => {
    const sync = () => setActiveScope(getActiveTestDataScope());
    window.addEventListener('nextform:test-scope-change', sync);
    return () => window.removeEventListener('nextform:test-scope-change', sync);
  }, []);
  const setScope = (scope: typeof activeScope) => {
    setActiveTestDataScope(scope);
    setActiveScope(scope);
    void qc.invalidateQueries();
  };
  const managementHeaders = (scope: 'test:manage' | 'test:cleanup') => ({
    'content-type': 'application/json',
    'x-nextform-test-scope': scope,
  });
  const cleanupSummary = (partial: boolean, deleted: number, remaining: number, files: number) => {
    const fileNote = files > 0
      ? t(` File di test rimossi: ${files}.`, ` Archivos de prueba eliminados: ${files}.`)
      : '';
    if (partial) {
      return t(
        `Pulizia parziale: eliminati ${deleted} record, rimasti ${remaining}. Riprova la pulizia.`,
        `Limpieza parcial: ${deleted} registros eliminados; ${remaining} pendientes. Reintenta la limpieza.`,
      ) + fileNote;
    }
    return t(`Pulizia completata: ${deleted} record eliminati.`, `Limpieza completada: ${deleted} registros eliminados.`) + fileNote;
  };
  const cleanupSafetyMessage = (code?: string | null) => {
    if (code === 'TEST_NAMESPACE_INVALID') {
      return t(
        'Pulizia bloccata: namespace non valido. Nessun dato è stato eliminato.',
        'Limpieza bloqueada: espacio de pruebas no válido. No se eliminó ningún dato.',
      );
    }
    if (code === 'TEST_FILE_SCOPE_VIOLATION') {
      return t(
        'Pulizia sospesa: un allegato non appartiene alla sessione. I record restano isolati; correggi il collegamento e riprova.',
        'Limpieza pausada: un archivo no pertenece a la sesión. Los registros siguen aislados; corrige el vínculo e inténtalo de nuevo.',
      );
    }
    return null;
  };
  const startSession = async () => {
    setBusy(true); setMessage(null);
    try {
      const grant = await customFetch<TestDataSessionGrant>('/api/test-data/sessions', {
        method: 'POST', skipTestScope: true, headers: managementHeaders('test:manage'),
        body: JSON.stringify({ scope: 'test' }),
      });
      setScope({ sessionId: grant.session.id, scopeToken: grant.scopeToken, expiresAt: grant.session.expiresAt });
      setMessage({ ok: true, text: t('Area di test attiva. I dati sono isolati.', 'Área de pruebas activa. Los datos están aislados.') });
      await qc.invalidateQueries({ queryKey: testSessionsKey });
    } catch {
      setMessage({ ok: false, text: t('Non è stato possibile avviare l’area di test.', 'No se pudo iniciar el área de pruebas.') });
    } finally { setBusy(false); }
  };
  const activateSession = async (id: string) => {
    setBusy(true); setMessage(null);
    try {
      const grant = await customFetch<TestDataSessionGrant>(`/api/test-data/sessions/${id}/activate`, {
        method: 'POST', skipTestScope: true, headers: managementHeaders('test:manage'),
        body: JSON.stringify({ scope: 'test' }),
      });
      setScope({ sessionId: grant.session.id, scopeToken: grant.scopeToken, expiresAt: grant.session.expiresAt });
      setMessage({ ok: true, text: t('Sessione test attivata.', 'Sesión de prueba activada.') });
      await qc.invalidateQueries({ queryKey: testSessionsKey });
    } catch {
      setMessage({ ok: false, text: t('Sessione non attivabile. Aggiorna l’elenco e riprova.', 'No se pudo activar. Actualiza la lista e inténtalo de nuevo.') });
    } finally { setBusy(false); }
  };
  const openDeleteConfirmation = async (target: string | 'all') => {
    if (busy || preparingDelete) return;
    setPreparingDelete(true);
    setMessage(null);
    try {
      const refreshed = await sessions.refetch();
      if (refreshed.isError || !refreshed.data) {
        setMessage({ ok: false, text: t('Conteggio non disponibile. Aggiorna l’elenco e riprova.', 'No se pudo obtener el recuento. Actualiza la lista e inténtalo de nuevo.') });
        return;
      }
      if (target === 'all') {
        const active = refreshed.data.filter((session) => session.status !== 'cleaned');
        if (!active.length) {
          setMessage({ ok: false, text: t('Non ci sono test da eliminare.', 'No hay pruebas para eliminar.') });
          return;
        }
        setDeleteSnapshot({
          target,
          recordCount: active.reduce((sum, session) => sum + session.recordCount, 0),
          sessionCount: active.length,
        });
      } else {
        const session = refreshed.data.find((item) => item.id === target && item.status !== 'cleaned');
        if (!session) {
          setMessage({ ok: false, text: t('Test già eliminato o non disponibile. Elenco aggiornato.', 'Prueba ya eliminada o no disponible. Lista actualizada.') });
          return;
        }
        setDeleteSnapshot({ target, recordCount: session.recordCount, sessionCount: 1 });
      }
      setPendingDelete(target);
    } catch {
      setMessage({ ok: false, text: t('Conteggio non disponibile. Aggiorna l’elenco e riprova.', 'No se pudo obtener el recuento. Actualiza la lista e inténtalo de nuevo.') });
    } finally {
      setPreparingDelete(false);
    }
  };
  const cleanup = async () => {
    if (!pendingDelete || cleanupInFlight.current) return;
    cleanupInFlight.current = true;
    const target = pendingDelete;
    setBusy(true); setMessage(null);
    try {
      if (target === 'all') {
        const result = await customFetch<TestDataCleanupAllResult>('/api/test-data/sessions', {
          method: 'DELETE', skipTestScope: true, headers: managementHeaders('test:cleanup'),
          body: JSON.stringify({ scope: 'test', confirm: true }),
        });
        setScope(null);
        const filesRemoved = result.sessions.reduce((sum, session) => sum + (session.deletedCounts?.test_files ?? 0), 0);
        const safetyMessage = result.sessions
          .map((session) => cleanupSafetyMessage(session.errorCode))
          .find((text) => text !== null);
        setMessage({
          ok: !result.warning,
          text: safetyMessage ?? cleanupSummary(result.warning, result.deletedTotal, result.remainingTotal, filesRemoved),
        });
      } else {
        const result = await customFetch<TestDataCleanupResult>(`/api/test-data/sessions/${target}`, {
          method: 'DELETE', skipTestScope: true, headers: managementHeaders('test:cleanup'),
          body: JSON.stringify({ scope: 'test', confirm: true }),
        });
        if (activeScope?.sessionId === target) setScope(null);
        const safetyMessage = cleanupSafetyMessage(result.errorCode);
        setMessage({
          ok: result.status === 'cleaned',
          text: safetyMessage ?? cleanupSummary(result.status !== 'cleaned', result.deletedTotal, result.remainingTotal, result.deletedCounts?.test_files ?? 0),
        });
      }
      await qc.invalidateQueries({ queryKey: testSessionsKey });
      await qc.invalidateQueries();
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? Number((error as { status?: unknown }).status)
        : 0;
      if (status === 409) {
        if (target === 'all' || activeScope?.sessionId === target) setScope(null);
        setMessage({
          ok: false,
          text: t(
            'Pulizia già in corso o sessione ancora in uso. Ho aggiornato lo stato; riprova quando possibile.',
            'La limpieza ya está en curso o la sesión sigue activa. Actualicé el estado; inténtalo de nuevo cuando sea posible.',
          ),
        });
      } else {
        setMessage({ ok: false, text: t('Pulizia non completata. I dati rimasti sono ancora isolati; riprova.', 'Limpieza incompleta. Los datos restantes siguen aislados; inténtalo de nuevo.') });
      }
      await qc.invalidateQueries({ queryKey: testSessionsKey });
      await qc.invalidateQueries();
    } finally {
      cleanupInFlight.current = false;
      setBusy(false);
      setPendingDelete(null);
      setDeleteSnapshot(null);
    }
  };
  const stopSession = () => {
    setScope(null);
    setMessage({ ok: true, text: t('Area di test chiusa. I dati reali sono di nuovo visibili.', 'Área de pruebas cerrada. Los datos reales vuelven a mostrarse.') });
  };
  const statusText = (status: string) => status === 'active'
    ? t('Attiva', 'Activa')
    : status === 'cleaning' ? t('Pulizia in corso', 'Limpieza en curso')
    : status === 'cleanup_failed' ? t('Pulizia da riprovare', 'Limpieza pendiente')
    : t('Pulita', 'Limpia');

  const activeSessions = sessions.data?.filter((session) => session.status !== 'cleaned') ?? [];
  const pendingSession = pendingDelete && pendingDelete !== 'all'
    ? sessions.data?.find((session) => session.id === pendingDelete)
    : undefined;
  const confirmationCount = pendingDelete && deleteSnapshot?.target === pendingDelete
    ? deleteSnapshot.recordCount
    : pendingDelete === 'all' ? activeSessions.reduce((sum, session) => sum + session.recordCount, 0) : pendingSession?.recordCount ?? 0;
  const confirmationSessionCount = pendingDelete && deleteSnapshot?.target === pendingDelete
    ? deleteSnapshot.sessionCount
    : pendingDelete === 'all' ? activeSessions.length : pendingSession ? 1 : 0;
  const recordCountLabel = confirmationCount === 1
    ? t('1 record', '1 registro')
    : t(`${confirmationCount} record`, `${confirmationCount} registros`);
  const confirmationDescription = pendingDelete === 'all'
    ? t(
      `Verranno eliminati ${recordCountLabel} e i relativi allegati da ${confirmationSessionCount} sessioni. Sono inclusi solo dati del namespace test; i dati reali restano intatti.`,
      `Se eliminarán ${recordCountLabel} y sus archivos adjuntos de ${confirmationSessionCount} sesiones. Solo se incluyen datos del espacio de pruebas; los datos reales quedan intactos.`,
    )
    : t(
      `Verranno eliminati ${recordCountLabel} e i relativi allegati. Sono inclusi solo dati del namespace test; i dati reali restano intatti.`,
      `Se eliminarán ${recordCountLabel} y sus archivos adjuntos. Solo se incluyen datos del espacio de pruebas; los datos reales quedan intactos.`,
    );

  return <section className="panel p-5" data-testid="section-test-data">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div className="kicker mb-2">{t('Amministrazione', 'Administración')}</div>
        <h2 className="text-base font-semibold">{t('Test e dati di prova', 'Pruebas y datos de prueba')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('Le sessioni usano un namespace separato e non compaiono nel CRM o negli export normali.', 'Las sesiones usan un espacio aislado y no aparecen en el CRM ni en las exportaciones normales.')}</p>
      </div>
      <Button onClick={() => void startSession()} disabled={busy || preparingDelete} data-testid="button-start-test-session">
        <Play className="mr-1.5 h-4 w-4" />{busy ? t('Attendi…', 'Espera…') : t('Avvia area di test', 'Iniciar área de pruebas')}
      </Button>
    </div>
    {activeScope && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/5 p-3" role="status" data-testid="banner-test-mode">
      <div><div className="flex items-center gap-2 text-sm font-medium"><FlaskConical className="h-4 w-4" />{t('Modalità test attiva', 'Modo de prueba activo')}</div>
        <p className="mt-1 text-xs text-muted-foreground">{t('Ogni modifica resta isolata da clienti e dati reali.', 'Todos los cambios quedan aislados de clientes y datos reales.')}</p></div>
      <Button size="sm" variant="outline" onClick={stopSession} disabled={busy}>{t('Esci dall’area test', 'Salir del área de pruebas')}</Button>
    </div>}
    {message && <p className={'mt-3 text-sm ' + (message.ok ? 'text-primary' : 'text-destructive')} role="status" data-testid="text-test-data-result">{message.text}</p>}
    {sessions.isError ? <div className="mt-4"><ErrorBlock message={t('Sessioni non disponibili.', 'Sesiones no disponibles.')} onRetry={() => void sessions.refetch()} /></div>
      : sessions.isLoading ? <div className="mt-4"><LoadingRows n={2} /></div>
      : (sessions.data?.length ?? 0) === 0 ? <p className="mt-4 rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">{t('Nessuna sessione di test.', 'No hay sesiones de prueba.')}</p>
      : <div className="mt-4 divide-y divide-border" data-testid="list-test-sessions">
        {sessions.data?.map((session) => <div key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid={'test-session-' + session.id}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              <span data-testid={'test-session-status-' + session.id}>{statusText(session.status)}</span>
              <span className="text-muted-foreground">·</span>
              <span data-testid={'test-session-type-' + session.id}>{session.sessionType === 'manual' ? t('Sessione manuale', 'Sesión manual') : t('Sessione test', 'Sesión de prueba')}</span>
              <span className="text-muted-foreground">·</span><span>{session.userEmail}</span>
              <span className="rounded border border-border px-1.5 py-0.5 text-xs" data-testid={'test-session-count-' + session.id}>
                {session.generatedRecordCount === 1
                  ? t('1 record generato', '1 registro generado')
                  : t(`${session.generatedRecordCount} record generati`, `${session.generatedRecordCount} registros generados`)}
              </span>
              {session.recordCount > 0 && <span className="text-xs text-muted-foreground" data-testid={'test-session-pending-count-' + session.id}>
                {session.recordCount === 1
                  ? t('1 record da eliminare', '1 registro por eliminar')
                  : t(`${session.recordCount} record da eliminare`, `${session.recordCount} registros por eliminar`)}
              </span>}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('Creata', 'Creada')} {new Date(session.createdAt).toLocaleString(lang === 'it' ? 'it-IT' : 'es-ES')} · {t('Scade', 'Caduca')} {new Date(session.expiresAt).toLocaleString(lang === 'it' ? 'it-IT' : 'es-ES')}</p>
            {session.cleanupErrorCode && <p className="mt-1 text-xs text-destructive">{t('La pulizia richiede un nuovo tentativo.', 'La limpieza necesita otro intento.')}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {session.status === 'active' && activeScope?.sessionId !== session.id && <Button size="sm" variant="outline" onClick={() => void activateSession(session.id)} disabled={busy}><Check className="mr-1 h-3.5 w-3.5" />{t('Attiva', 'Activar')}</Button>}
            {(session.status === 'cleanup_failed' || session.status === 'cleaning') && <Button size="sm" variant="outline" onClick={() => void openDeleteConfirmation(session.id)} disabled={busy || preparingDelete}><RotateCcw className="mr-1 h-3.5 w-3.5" />{t('Riprova pulizia', 'Reintentar limpieza')}</Button>}
            {session.status !== 'cleaned' && <Button size="sm" variant="destructive" onClick={() => void openDeleteConfirmation(session.id)} disabled={busy || preparingDelete}><Trash2 className="mr-1 h-3.5 w-3.5" />{t('Elimina test', 'Eliminar prueba')}</Button>}
          </div>
        </div>)}
      </div>}
    <Button className="mt-3" size="sm" variant="destructive" onClick={() => void openDeleteConfirmation('all')}
      disabled={busy || preparingDelete || activeSessions.length === 0} data-testid="button-delete-all-test-data">
      <Trash2 className="mr-1.5 h-4 w-4" />{t('Elimina tutti i test', 'Eliminar todas las pruebas')}
    </Button>
    <ConfirmDialog open={!!pendingDelete} onOpenChange={(open) => {
      if (!open && !busy) { setPendingDelete(null); setDeleteSnapshot(null); }
    }} onConfirm={() => void cleanup()}
      title={pendingDelete === 'all' ? t('Eliminare tutti i test?', '¿Eliminar todas las pruebas?') : t('Eliminare questo test?', '¿Eliminar esta prueba?')}
      desc={confirmationDescription}
      confirmLabel={busy ? t('Pulizia…', 'Limpiando…') : t('Conferma eliminazione', 'Confirmar eliminación')}
      confirmDisabled={busy} cancelDisabled={busy} preventCloseOnConfirm />
  </section>;
}

export default function SettingsPage() {
  const { t, lang } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const switchLang = useLanguageSwitch();
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const restore = useRestoreBackup();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Backup | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const download = async () => {
    setBusy(true); setMsg(null);
    try {
      const b = await exportBackup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'nextform-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); URL.revokeObjectURL(url);
      toast({ title: t('Backup scaricato', 'Copia descargada') });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(false); }
  };
  const pick = async (f?: File) => {
    if (!f) return;
    setMsg(null);
    try {
      const v = validate(JSON.parse(await f.text()));
      if (typeof v === 'string') setMsg({ ok: false, text: t('File di backup non valido (' + v + ').', 'Archivo de copia no válido (' + v + ').') });
      else setPending(v);
    } catch { setMsg({ ok: false, text: t('Il file non è un JSON leggibile.', 'El archivo no es un JSON legible.') }); }
  };
  const doRestore = () => {
    if (!pending) return;
    restore.mutate({ data: pending }, {
      onSuccess: (r) => {
        invalidate(); qc.invalidateQueries({ queryKey: getGetSettingsQueryKey() });
        setMsg({ ok: true, text: t('Unione completata. Importati: ' + r.imported + ' / Saltati: ' + r.skipped, 'Fusión completada. Importados: ' + r.imported + ' / Omitidos: ' + r.skipped) });
      },
      onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
    });
    setPending(null);
  };

  return (
    <div>
      <PageHeader kicker={t('Sistema', 'Sistema')} title={t('Impostazioni', 'Ajustes')} />
      <div className="grid max-w-3xl gap-5 rise">
        <section className="panel p-5">
          <div className="kicker mb-3">{t('Lingua dell\'interfaccia', 'Idioma de la interfaz')}</div>
          <div className="flex gap-2">
            {([['it', 'Italiano'], ['es', 'Español']] as const).map(([l, n]) => (
              <Button key={l} variant={lang === l ? 'default' : 'outline'} onClick={() => switchLang(l)} data-testid={'button-setlang-' + l}>{n}</Button>
            ))}
          </div>
          {settings.isError && <div className="mt-3"><ErrorBlock onRetry={() => settings.refetch()} message={errMsg(settings.error)} /></div>}
          {settings.isLoading && <div className="mt-3"><LoadingRows n={1} /></div>}
          <p className="mt-3 text-xs text-muted-foreground">{t('Salvata nel tuo profilo dopo l\'accesso.', 'Se guarda en tu perfil tras iniciar sesión.')}</p>
        </section>
        <TestDataPanel />
        <section className="panel p-5">
          <details>
          <summary className="cursor-pointer font-semibold">{t('Backup', 'Copia de seguridad')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Esporta o unisci dati', 'Exporta o fusiona datos')}</span></summary>
          <div className="mt-4">
          <p className="mb-4 text-sm text-muted-foreground">{t('Il ripristino unisce i dati: non elimina nulla.', 'La restauración fusiona los datos: no elimina nada.')}</p>
          <p className="mb-4 text-sm text-muted-foreground" data-testid="text-backup-scope">{t('Il JSON include record CRM, agenti, preferenze, attività e cronologia delle opportunità. Non include chat, file allegati, connessioni, versioni delle istruzioni, casi e risultati del Laboratorio. Esporta i casi dal Laboratorio per una copia dedicata. Per recuperare tutta l’app servono anche copie separate del database e dei file.', 'El JSON incluye registros CRM, agentes, preferencias, actividades e historial de oportunidades. No incluye chats, archivos adjuntos, conexiones, versiones de instrucciones ni casos y resultados del laboratorio. Exporta los casos desde el laboratorio para una copia específica. Para recuperar toda la aplicación también hacen falta copias separadas de la base de datos y de los archivos.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={download} disabled={busy} data-testid="button-export"><Download className="mr-1.5 h-4 w-4" />{busy ? t('Preparazione...', 'Preparando...') : t('Scarica backup JSON', 'Descargar copia JSON')}</Button>
            <Button variant="outline" onClick={() => file.current?.click()} disabled={restore.isPending} data-testid="button-restore"><Upload className="mr-1.5 h-4 w-4" />{restore.isPending ? t('Ripristino...', 'Restaurando...') : t('Ripristina da file', 'Restaurar desde archivo')}</Button>
            <input ref={file} type="file" accept="application/json,.json" className="hidden" data-testid="input-backup-file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {msg && <p className={'mt-3 text-sm ' + (msg.ok ? 'text-primary' : 'text-destructive')} role="status" data-testid="text-backup-result">{msg.text}</p>}
          </div>
          </details>
        </section>
      </div>
      <ConfirmDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} onConfirm={doRestore}
        title={t('Unire il backup ai dati attuali?', '¿Fusionar la copia con los datos actuales?')}
        desc={t('Il file contiene ' + (pending?.records.length ?? 0) + ' record. I dati esistenti non verranno eliminati; i duplicati saranno saltati.', 'El archivo contiene ' + (pending?.records.length ?? 0) + ' registros. Los datos existentes no se eliminarán; los duplicados se omitirán.')}
        confirmLabel={t('Unisci', 'Fusionar')} />
    </div>
  );
}
