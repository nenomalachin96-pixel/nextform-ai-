import { useState } from 'react';
import { usePromptTestDetail, usePromptTestHistory } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';

export function PromptTestHistory({ promptId, recordVersion }: { promptId: string; recordVersion?: string }) {
  const { t, locale } = useI18n();
  const history = usePromptTestHistory(promptId);
  const [selected, setSelected] = useState<string | null>(null);
  const detail = usePromptTestDetail(promptId, selected);
  const items = [...new Map((history.data?.pages.flatMap(page => page.items) ?? []).map(item => [item.id, item])).values()];
  const status = (value: string) => value === 'success' ? t('Risposta ricevuta', 'Respuesta recibida')
    : value === 'error' ? t('Richiesta non riuscita', 'Solicitud fallida') : t('Esito non disponibile', 'Resultado no disponible');
  return <section className="panel space-y-3 p-4" data-testid="panel-prompt-test-history">
    <h2 className="font-semibold">{t('Prove salvate', 'Pruebas guardadas')}</h2>
    <p className="text-xs text-muted-foreground">{t('Ogni prova conserva le istruzioni utilizzate. Ricevere una risposta non significa che l’agente abbia superato il collaudo. Le prove precedenti a questa funzione non sono recuperabili.', 'Cada prueba conserva las instrucciones utilizadas. Recibir una respuesta no significa que el agente haya superado la evaluación. No se pueden recuperar las pruebas anteriores a esta función.')}</p>
    {history.isPending && <p role="status">{t('Caricamento prove…', 'Cargando pruebas…')}</p>}
    {history.isError && <div role="alert"><p>{t('Non è stato possibile caricare le prove salvate.', 'No se han podido cargar las pruebas guardadas.')}</p><Button variant="outline" onClick={() => history.refetch()}>{t('Ricarica elenco', 'Recargar lista')}</Button></div>}
    {!history.isPending && !history.isError && !items.length && <p className="text-sm text-muted-foreground">{t('Nessuna prova salvata per questo prompt.', 'No hay pruebas guardadas para este prompt.')}</p>}
    <ul className="divide-y divide-border">{items.map(item => <li key={item.id} className="py-2" data-testid={`prompt-test-${item.id}`}>
      <button type="button" className="w-full rounded p-2 text-left hover:bg-muted focus-visible:outline focus-visible:outline-2" onClick={() => setSelected(item.id)} aria-expanded={selected === item.id}>
        <span className="block text-sm font-medium">{new Date(item.createdAt).toLocaleString(locale)} · {status(item.status)}</span>
        <span className="block truncate text-sm">{item.message}</span>
        <span className="block text-xs text-muted-foreground">{item.recordVersion === recordVersion ? t('Versione corrente', 'Versión actual') : t('Versione precedente', 'Versión anterior')} · {item.requestedModel}{item.providerMode === 'development_mock' ? ` · ${t('Simulazione', 'Simulación')}` : ''}</span>
      </button>
    </li>)}</ul>
    {history.hasNextPage && <Button variant="outline" disabled={history.isFetchingNextPage} onClick={() => history.fetchNextPage()}>{t('Carica altre prove', 'Cargar más pruebas')}</Button>}
    {selected && <div className="space-y-3 rounded border border-border p-3" data-testid="prompt-test-detail">
      <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>{t('Chiudi dettaglio', 'Cerrar detalle')}</Button>
      {detail.isPending && <p role="status">{t('Caricamento dettaglio…', 'Cargando detalle…')}</p>}
      {detail.isError && <div role="alert"><p>{t('Dettaglio non disponibile.', 'Detalle no disponible.')}</p><Button variant="outline" onClick={() => detail.refetch()}>{t('Ricarica dettaglio', 'Recargar detalle')}</Button></div>}
      {detail.data && <>
        <p className="text-sm">{status(detail.data.status)} · {detail.data.requestedModel}{detail.data.providerMode === 'development_mock' ? ` · ${t('Simulazione', 'Simulación')}` : ''}</p>
        <p className="text-xs text-muted-foreground">{t('Versione provata:', 'Versión probada:')} {new Date(detail.data.recordVersion).toLocaleString(locale)}</p>
        <details><summary className="cursor-pointer text-sm">{t('Istruzioni utilizzate', 'Instrucciones utilizadas')}</summary><pre className="whitespace-pre-wrap break-words text-xs">{detail.data.promptContent}</pre></details>
        {detail.data.history.length > 0 && <details><summary className="cursor-pointer text-sm">{t('Contesto della conversazione', 'Contexto de la conversación')}</summary>{detail.data.history.map((message, index) => <p className="whitespace-pre-wrap break-words text-sm" key={index}>{message.role}: {message.content}</p>)}</details>}
        <p className="whitespace-pre-wrap break-words text-sm"><strong>{t('Messaggio:', 'Mensaje:')}</strong> {detail.data.message}</p>
        {detail.data.content && <p className="whitespace-pre-wrap break-words text-sm" data-testid="prompt-test-saved-answer">{detail.data.content}</p>}
        {detail.data.status !== 'success' && <p className="text-xs text-muted-foreground">{t('La richiesta non viene ripetuta automaticamente. Un esito mancante può comunque aver consumato token.', 'La solicitud no se repite automáticamente. Un resultado no disponible puede haber consumido tokens.')}</p>}
        {detail.data.inputTokens !== null && <p className="text-xs text-muted-foreground">{t('Token in ingresso / uscita:', 'Tokens de entrada / salida:')} {detail.data.inputTokens} / {detail.data.outputTokens}</p>}
      </>}
    </div>}
  </section>;
}
