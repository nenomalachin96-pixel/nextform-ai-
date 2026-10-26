import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleDashed, Plug } from 'lucide-react';
import { getGetSettingsQueryKey, useGetSettings, useTestConnection, useUpdateSettings } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorBlock, Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg, errStatus } from '@/lib/records';
import { useInvalidateSettings, useSignedIn } from '@/lib/use-auth-query';
import { toast } from '@/hooks/use-toast';

export default function Connections() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const refresh = useInvalidateSettings();
  const q = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const upd = useUpdateSettings();
  const test = useTestConnection();
  const [model, setModel] = useState('');
  const [max, setMax] = useState('');
  const [err, setErr] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const init = useRef(false);
  useEffect(() => { if (q.data && !init.current) { init.current = true; setModel(q.data.model); setMax(String(q.data.maxTokens)); } }, [q.data]);
  const s = q.data;

  const save = () => {
    const n = Number(max);
    if (!model.trim()) { setErr(t('Il modello è obbligatorio.', 'El modelo es obligatorio.')); return; }
    if (!Number.isInteger(n) || n < 128 || n > 4096) { setErr(t('maxTokens deve essere un intero tra 128 e 4096.', 'maxTokens debe ser un entero entre 128 y 4096.')); return; }
    if (!s) return;
    setErr('');
    upd.mutate({ data: { language: s.language, model: model.trim(), maxTokens: n } }, {
      onSuccess: (d) => { qc.setQueryData(getGetSettingsQueryKey(), d); toast({ title: t('Configurazione salvata', 'Configuración guardada') }); },
      onError: (e) => setErr(errMsg(e)),
    });
  };
  const runTest = () => {
    if (!s?.configured || test.isPending) return;
    setResult(null);
    test.mutate(undefined, {
      onSuccess: (r) => { setResult({ ok: true, text: r.content }); refresh(); },
      onError: (e) => {
        setResult({ ok: false, text: errStatus(e) === 503 ? t('Non disponibile: OPENAI_API_KEY non è configurata sul server.', 'No disponible: OPENAI_API_KEY no está configurada en el servidor.') : errMsg(e) });
        refresh();
      },
    });
  };

  return (
    <div>
      <PageHeader kicker={t('Provider AI', 'Proveedor de IA')} title={t('Connessioni', 'Conexiones')} desc={t('Stato reale della connessione OpenAI e consumo di token registrato dal server.', 'Estado real de la conexión con OpenAI y consumo de tokens registrado por el servidor.')} />
      {q.isLoading ? <LoadingRows /> : q.isError || !s ? <ErrorBlock onRetry={() => q.refetch()} message={errMsg(q.error)} /> : (
        <div className="grid gap-5 lg:grid-cols-2 rise">
          <section className="panel p-5">
            <div className="mb-4 flex items-center gap-3">
              <Plug className="h-5 w-5 text-primary" />
              <div className="font-semibold">OpenAI</div>
              <span className={'ml-auto flex items-center gap-1.5 font-mono text-xs ' + (s.configured ? 'text-primary' : 'text-muted-foreground')} data-testid="status-openai">
                {s.configured ? <CheckCircle2 className="h-4 w-4" /> : <CircleDashed className="h-4 w-4" />}
                {s.configured ? t('Configurata', 'Configurada') : t('Non configurata', 'No configurada')}
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Modello', 'Modelo')}><Input value={model} onChange={(e) => setModel(e.target.value)} data-testid="input-model" /></Field>
              <Field label="maxTokens (128-4096)"><Input type="number" value={max} onChange={(e) => setMax(e.target.value)} data-testid="input-maxTokens" /></Field>
            </div>
            {err && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="text-form-error">{err}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={save} disabled={upd.isPending} data-testid="button-save-connection">{upd.isPending ? t('Salvataggio...', 'Guardando...') : t('Salva', 'Guardar')}</Button>
              <Button variant="outline" onClick={runTest} disabled={!s.configured || test.isPending} data-testid="button-test-connection">{test.isPending ? t('Test in corso...', 'Probando...') : t('Testa connessione', 'Probar conexión')}</Button>
            </div>
            {!s.configured && <p className="mt-2 text-xs text-muted-foreground">{t('Il test è disattivato finché la chiave non è configurata.', 'La prueba está desactivada hasta que se configure la clave.')}</p>}
            {result && <p className={'mt-3 whitespace-pre-wrap rounded-md border p-3 text-sm ' + (result.ok ? 'border-primary/30' : 'border-destructive/40 text-destructive')} role="status" data-testid="text-test-result">{result.text}</p>}
            <div className="mt-4 font-mono text-xs text-muted-foreground" data-testid="text-last-test">{t('Ultimo test: ', 'Última prueba: ')}{s.lastTest === 'never' ? t('mai', 'nunca') : s.lastTest.startsWith('ok:') || s.lastTest.startsWith('error:') ? `${s.lastTest.startsWith('ok:') ? t('riuscito', 'correcto') : t('non riuscito', 'fallido')} · ${new Date(s.lastTest.slice(s.lastTest.indexOf(':') + 1)).toLocaleString(locale)}` : t('stato non disponibile', 'estado no disponible')}</div>
          </section>
          <section className="space-y-5">
            <div className="panel p-5">
              <div className="kicker mb-3">{t('Utilizzo registrato', 'Uso registrado')}</div>
              <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border">
                {[[t('Richieste', 'Solicitudes'), s.requests, 'requests'], [t('Token input', 'Tokens de entrada'), s.inputTokens, 'input'], [t('Token output', 'Tokens de salida'), s.outputTokens, 'output']].map(([l, v, id]) => (
                  <div key={String(id)} className="bg-card p-3"><dt className="text-[11px] text-muted-foreground">{l}</dt><dd className="font-mono text-2xl text-primary" data-testid={'text-usage-' + id}>{Number(v).toLocaleString(locale)}</dd></div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">{t('Solo conteggi reali. Nessun costo o saldo stimato.', 'Solo recuentos reales. Sin costes ni saldo estimados.')}</p>
            </div>
            <div className="panel p-5 text-sm leading-relaxed text-muted-foreground" data-testid="panel-setup">
              <div className="kicker mb-2">{t('Configurazione opzionale', 'Configuración opcional')}</div>
              <p>{t('L\'AI è facoltativa. Nell\'editor Replit apri Strumenti (Tools) → Secrets → New Secret. Inserisci OPENAI_API_KEY come nome e la tua chiave come valore esclusivamente nel campo protetto di Replit. Non incollarla in questa app, in chat o nei log.', 'La IA es opcional. En el editor de Replit abre Herramientas (Tools) → Secrets → New Secret. Introduce OPENAI_API_KEY como nombre y tu clave como valor únicamente en el campo protegido de Replit. No la pegues en esta app, en el chat ni en los registros.')}</p>
              <p className="mt-2">{t('Dopo il salvataggio, arresta e riavvia il workflow API Server, poi ricarica Connessioni. Lo stato indica se la chiave è presente; solo «Testa connessione» ne verifica il funzionamento con una richiesta reale. Nessun test viene eseguito automaticamente.', 'Tras guardar, detén y reinicia el workflow API Server y recarga Conexiones. El estado indica si la clave está presente; solo «Probar conexión» comprueba su funcionamiento con una solicitud real. No se ejecuta ninguna prueba automáticamente.')}</p>
              <p className="mt-2">{t('Un abbonamento ChatGPT non include l\'accesso API. I test possono generare costi addebitati dal provider.', 'Una suscripción a ChatGPT no incluye acceso a la API. Las pruebas pueden generar cargos del proveedor.')}</p>
              <p className="mt-2">{t('Altri provider sono solo un\'estensione futura: nessuna connessione attiva.', 'Otros proveedores son solo una extensión futura: ninguna conexión activa.')}</p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
