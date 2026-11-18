import { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { useRunAi } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n';
import { errMsg, errStatus } from '@/lib/records';
import { useInvalidateSettings } from '@/lib/use-auth-query';

type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean };

export function ChatTest({ recordId, recordVersion, configured, providerMode, blocked }: {
  recordId?: string;
  recordVersion?: string;
  configured?: boolean;
  providerMode?: 'openai' | 'development_mock' | 'unavailable';
  blocked?: string;
}) {
  const { t } = useI18n();
  const run = useRunAi({ request: recordVersion ? { headers: { 'x-nextform-record-version': recordVersion } } : undefined });
  const sending = useRef(false);
  const refreshSettings = useInvalidateSettings();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [usage, setUsage] = useState<{ i: number; o: number } | null>(null);
  const canRun = configured === true || providerMode === 'development_mock';
  const reason = blocked ?? (!recordId ? t('Salva prima il record per poterlo testare.', 'Guarda primero el registro para poder probarlo.')
    : configured === undefined ? t('Verifica connessione in corso...', 'Comprobando la conexión...')
    : !canRun ? t('Chiave OpenAI non configurata: vedi Connessioni.', 'Clave de OpenAI no configurada: revisa Conexiones.') : undefined);

  const send = () => {
    const message = text.trim();
    if (!message || !recordId || reason || sending.current || run.isPending) return;
    sending.current = true;
    const history = msgs.filter((m) => !m.error).slice(-20).map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: 'user', content: message }]);
    setText('');
    run.mutate({ data: { recordId, message, history } }, {
      onSuccess: (r) => {
        setMsgs((m) => [...m, { role: 'assistant', content: r.content }]);
        setUsage({ i: r.inputTokens, o: r.outputTokens });
        refreshSettings();
      },
      onError: (e) => {
        const s = errStatus(e);
        const code = (e as { data?: { error?: string } })?.data?.error;
        const m = code === 'AI_RECORD_CHANGED'
          ? t('La versione salvata è cambiata. Ricarica il record prima di iniziare una nuova prova; questa richiesta non è stata inviata al modello.', 'La versión guardada ha cambiado. Recarga el registro antes de iniciar una nueva prueba; esta solicitud no se ha enviado al modelo.')
          : s === 503 ? t('AI non disponibile: la chiave OPENAI_API_KEY non è configurata sul server.', 'IA no disponible: la clave OPENAI_API_KEY no está configurada en el servidor.') : errMsg(e);
        setMsgs((x) => [...x, { role: 'assistant', content: m, error: true }]);
      },
      onSettled: () => { sending.current = false; },
    });
  };
  return (
    <div className="panel p-4" data-testid="panel-chat-test">
      <div className="kicker mb-3">{t('Test con AI', 'Prueba con IA')}</div>
      {recordVersion && <p className="mb-3 text-xs text-muted-foreground" data-testid="text-test-version">{t('Versione salvata:', 'Versión guardada:')} {new Date(recordVersion).toLocaleString()}</p>}
      {providerMode === 'development_mock' && <p className="mb-3 rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground" role="status" data-testid="text-chat-test-mock">{t('Fallback simulato di sviluppo attivo; questa risposta non proviene da OpenAI.', 'Respaldo simulado de desarrollo activo; esta respuesta no proviene de OpenAI.')}</p>}
      {reason && <p className="mb-3 rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="text-test-blocked">{reason}</p>}
      <div className="mb-3 max-h-80 space-y-2 overflow-y-auto" data-testid="list-chat">
        {msgs.length === 0 && <p className="text-xs text-muted-foreground">{t('Nessun messaggio di prova.', 'Sin mensajes de prueba.')}</p>}
        {msgs.map((m, i) => (
          <div key={i} className={'whitespace-pre-wrap rounded-md border p-3 text-sm ' + (m.role === 'user' ? 'border-primary/30 bg-primary/5' : m.error ? 'border-destructive/40 text-destructive' : 'border-border bg-muted/40')}>
            <div className="kicker mb-1 !text-muted-foreground">{m.role === 'user' ? t('Tu', 'Tú') : 'AI'}</div>{m.content}
          </div>
        ))}
        {run.isPending && <div className="text-xs text-muted-foreground">{t('Richiesta in corso...', 'Solicitud en curso...')}</div>}
      </div>
      {usage && <p className="mb-2 font-mono text-[11px] text-muted-foreground" data-testid="text-usage">{t('Token in ingresso', 'Tokens de entrada')} {usage.i} / {t('in uscita', 'de salida')} {usage.o}</p>}
      <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={!!reason} placeholder={t('Messaggio di prova', 'Mensaje de prueba')} data-testid="input-chat" />
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">{t('Le richieste possono comportare costi presso il provider.', 'Las solicitudes pueden generar costes en el proveedor.')}</p>
        <Button size="sm" onClick={send} disabled={!!reason || run.isPending || !text.trim()} data-testid="button-send-chat"><Send className="mr-1.5 h-3.5 w-3.5" />{t('Invia', 'Enviar')}</Button>
      </div>
    </div>
  );
}
