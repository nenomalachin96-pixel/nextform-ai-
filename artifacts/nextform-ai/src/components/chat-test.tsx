import { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { promptTestHistoryKey, useRunAi, useRunPromptTest, usePromptTestHistory } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { errMsg, errStatus } from '@/lib/records';
import { useInvalidateSettings } from '@/lib/use-auth-query';
import { ConfirmDialog } from '@/components/kit';

type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean };

export function ChatTest({ recordId, recordVersion, configured, providerMode, blocked, persistTests, preparedCase }: {
  recordId?: string;
  recordVersion?: string;
  configured?: boolean;
  providerMode?: 'openai' | 'development_mock' | 'unavailable';
  blocked?: string;
  persistTests?: boolean;
  preparedCase?: { key: number; name: string; message: string };
}) {
  const { t } = useI18n();
  const run = useRunAi({ request: recordVersion ? { headers: { 'x-nextform-record-version': recordVersion } } : undefined });
  const promptRun = useRunPromptTest();
  const savedTests = usePromptTestHistory(persistTests ? recordId : undefined);
  const queryClient = useQueryClient();
  const pending = run.isPending || promptRun.isPending;
  const [historyWarning, setHistoryWarning] = useState(false);
  const sending = useRef(false);
  const refreshSettings = useInvalidateSettings();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [usage, setUsage] = useState<{ i: number; o: number } | null>(null);
  const [pendingCase, setPendingCase] = useState<typeof preparedCase>();
  const [caseLabel, setCaseLabel] = useState('');
  const editor = useRef({ text, msgs }); editor.current = { text, msgs };
  const applyCase = (value: NonNullable<typeof preparedCase>) => {
    setText(value.message); setMsgs([]); setUsage(null); setHistoryWarning(false); setCaseLabel(value.name); setPendingCase(undefined);
  };
  useEffect(() => {
    if (!preparedCase) return;
    if (sending.current || editor.current.text.trim() || editor.current.msgs.length) setPendingCase(preparedCase);
    else applyCase(preparedCase);
  }, [preparedCase]);
  const canRun = configured === true || providerMode === 'development_mock';
  const reason = blocked ?? (!recordId ? t('Salva prima il record per poterlo testare.', 'Guarda primero el registro para poder probarlo.')
    : persistTests && savedTests.isPending ? t('Verifica dello storico in corso…', 'Comprobando el historial…')
    : persistTests && savedTests.isError ? t('Storico non disponibile: ricarica l’elenco delle prove o completa l’aggiornamento prima di inviare una richiesta.', 'Historial no disponible: recarga la lista de pruebas o completa la actualización antes de enviar una solicitud.')
    : configured === undefined ? t('Verifica connessione in corso...', 'Comprobando la conexión...')
    : !canRun ? t('Chiave OpenAI non configurata: vedi Connessioni.', 'Clave de OpenAI no configurada: revisa Conexiones.') : undefined);

  const send = async () => {
    const message = text.trim();
    if (!message || !recordId || reason || sending.current || pending || (persistTests && !recordVersion)) return;
    sending.current = true;
    const history = msgs.filter((m) => !m.error).slice(-20).map((m) => ({ role: m.role, content: m.content }));
    const sentIndex = msgs.length;
    setMsgs((m) => [...m, { role: 'user', content: message }]);
    setText('');
    try {
        const r = persistTests
          ? await promptRun.mutateAsync({ promptId: recordId, requestId: crypto.randomUUID(), recordVersion: recordVersion!, message, history })
          : await run.mutateAsync({ data: { recordId, message, history } });
        setMsgs((m) => [...m, { role: 'assistant', content: r.content }]);
        setUsage({ i: r.inputTokens, o: r.outputTokens });
        setHistoryWarning('historySaved' in r && r.historySaved === false);
    } catch (e) {
        const s = errStatus(e);
        const code = (e as { data?: { error?: string } })?.data?.error;
        const m = code === 'AI_RECORD_CHANGED'
          ? t('La versione salvata è cambiata. Ricarica il record prima di iniziare una nuova prova; questa richiesta non è stata inviata al modello.', 'La versión guardada ha cambiado. Recarga el registro antes de iniciar una nueva prueba; esta solicitud no se ha enviado al modelo.')
          : code?.startsWith('PROMPT_TEST_') ? t('Questa prova non può essere ripetuta con lo stesso identificativo. Controlla le prove salvate prima di avviarne un’altra.', 'Esta prueba no se puede repetir con el mismo identificador. Revisa las pruebas guardadas antes de iniciar otra.')
          : s === 503 ? t('AI non disponibile: la chiave OPENAI_API_KEY non è configurata sul server.', 'IA no disponible: la clave OPENAI_API_KEY no está configurada en el servidor.') : errMsg(e);
        setMsgs((x) => [...x.map((entry, index) => index === sentIndex ? { ...entry, error: true } : entry), { role: 'assistant', content: m, error: true }]);
    } finally {
      sending.current = false;
      refreshSettings();
      if (persistTests) queryClient.invalidateQueries({ queryKey: promptTestHistoryKey(recordId) });
    }
  };
  return (
    <>
    <div className="panel p-4" data-testid="panel-chat-test">
      <div className="kicker mb-3">{t('Test con AI', 'Prueba con IA')}</div>
      {recordVersion && <p className="mb-3 text-xs text-muted-foreground" data-testid="text-test-version">{t('Versione salvata:', 'Versión guardada:')} {new Date(recordVersion).toLocaleString()}</p>}
        {caseLabel && <p className="mb-3 text-sm" data-testid="text-prepared-case">{t('Caso preparato:', 'Caso preparado:')} {caseLabel} · {t('Nessuna chiamata finché non premi Invia.', 'No se llama a la IA hasta pulsar Enviar.')}</p>}
      {providerMode === 'development_mock' && <p className="mb-3 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" role="status" data-testid="text-chat-test-mock">{t('Fallback simulato di sviluppo attivo; questa risposta non proviene da OpenAI.', 'Respaldo simulado de desarrollo activo; esta respuesta no proviene de OpenAI.')}</p>}
      {reason && <p className="mb-3 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="text-test-blocked">{reason}</p>}
      <div className="mb-3 max-h-80 space-y-2 overflow-y-auto" data-testid="list-chat">
        {msgs.length === 0 && <p className="text-xs text-muted-foreground">{t('Nessun messaggio di prova.', 'Sin mensajes de prueba.')}</p>}
        {msgs.map((m, i) => (
          <div key={i} className={'whitespace-pre-wrap rounded-md border p-3 text-sm ' + (m.role === 'user' ? 'border-primary/30 bg-primary/5' : m.error ? 'border-destructive/40 text-destructive' : 'border-border bg-muted/40')}>
            <div className="kicker mb-1 !text-muted-foreground">{m.role === 'user' ? t('Tu', 'Tú') : 'AI'}</div>{m.content}
          </div>
        ))}
        {pending && <div className="text-xs text-muted-foreground">{t('Richiesta in corso...', 'Solicitud en curso...')}</div>}
      </div>
      {usage && <p className="mb-2 font-mono text-[11px] text-muted-foreground" data-testid="text-usage">{t('Token in ingresso', 'Tokens de entrada')} {usage.i} / {t('in uscita', 'de salida')} {usage.o}</p>}
      {historyWarning && <p role="alert" className="mb-2 text-sm text-destructive" data-testid="text-test-history-warning">{t('Risposta ricevuta, ma non conservata nello storico. Copiala prima di uscire; non ripetere la chiamata per salvarla.', 'Respuesta recibida, pero no guardada en el historial. Cópiala antes de salir; no repitas la llamada para guardarla.')}</p>}
      <Textarea rows={3} value={text} onChange={(e) => { setText(e.target.value); setCaseLabel(''); }} disabled={!!reason} placeholder={t('Messaggio di prova', 'Mensaje de prueba')} data-testid="input-chat" />
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{t('Le richieste possono comportare costi presso il provider.', 'Las solicitudes pueden generar costes en el proveedor.')}</p>
        <Button size="sm" onClick={send} disabled={!!reason || pending || !text.trim()} data-testid="button-send-chat"><Send className="mr-1.5 h-3.5 w-3.5" />{t('Invia', 'Enviar')}</Button>
      </div>
    </div>
      <ConfirmDialog open={!!pendingCase} onOpenChange={open => { if (!open) setPendingCase(undefined); }}
        onConfirm={() => { if (pendingCase && !pending) applyCase(pendingCase); }} confirmDisabled={pending}
        title={t('Preparare una prova separata?', '¿Preparar una prueba independiente?')}
        desc={pending ? t('Attendi la risposta in corso. La richiesta non verrà ripetuta.', 'Espera la respuesta en curso. No se repetirá la solicitud.') : t('Il messaggio e la conversazione locali saranno sostituiti. Le prove già salvate restano nello storico; non viene inviata alcuna richiesta.', 'Se sustituirán el mensaje y la conversación locales. Las pruebas guardadas permanecen en el historial; no se envía ninguna solicitud.')}
        confirmLabel={t('Prepara caso', 'Preparar caso')} />
    </>
  );
}
