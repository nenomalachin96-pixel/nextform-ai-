import { useState } from 'react';
import { usePromptCases, usePromptTestDetail, type SavedPromptCase, type SavedPromptTestDetail, type SavedPromptTestSummary } from '@workspace/api-client-react';
import { Pick } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { evaluateLiteralChecks } from '@/lib/prompt-workbench';

export function PromptTestReview({ promptId, primary, summaries }: { promptId: string; primary: SavedPromptTestDetail; summaries: SavedPromptTestSummary[] }) {
  const { t, locale } = useI18n();
  const [comparisonId, setComparisonId] = useState(''), [caseId, setCaseId] = useState<string | null>(null);
  const comparison = usePromptTestDetail(promptId, comparisonId || null), cases = usePromptCases(promptId);
  const matches = (cases.data?.cases ?? []).filter(item => item.message === primary.message && !primary.history.length);
  const activeCase = (cases.data?.cases ?? []).find(item => item.id === (caseId ?? (matches.length === 1 ? matches[0].id : '')));
  const candidates = summaries.filter(item => item.id !== primary.id);
  const other = comparison.data;
  const sameInput = !other || (other.message === primary.message && JSON.stringify(other.history) === JSON.stringify(primary.history));
  const result = (value: SavedPromptTestDetail, secondary: boolean) => <article className="min-w-0 space-y-3 rounded border border-border p-3" data-testid={secondary ? 'panel-comparison-result' : 'panel-primary-result'}>
    <h3 className="text-sm font-semibold">{secondary ? t('Prova a confronto', 'Prueba comparada') : t('Prova selezionata', 'Prueba seleccionada')}</h3>
    <p className="text-xs text-muted-foreground">{new Date(value.createdAt).toLocaleString(locale)} · {value.requestedModel}{value.providerMode === 'development_mock' ? ` · ${t('Simulazione', 'Simulación')}` : ''}</p>
    <p className="text-xs text-muted-foreground">{t('Versione provata:', 'Versión probada:')} {new Date(value.recordVersion).toLocaleString(locale)}</p>
    <details><summary className="cursor-pointer text-sm">{t('Istruzioni utilizzate', 'Instrucciones utilizadas')}</summary><pre className="whitespace-pre-wrap break-words text-xs">{value.promptContent}</pre></details>
    {!!value.history.length && <details><summary className="cursor-pointer text-sm">{t('Contesto della conversazione', 'Contexto de la conversación')}</summary>{value.history.map((message, index) => <p className="whitespace-pre-wrap break-words text-sm" key={index}>{message.role}: {message.content}</p>)}</details>}
    <p className="whitespace-pre-wrap break-words text-sm"><strong>{t('Messaggio:', 'Mensaje:')}</strong> {value.message}</p>
    {value.content && <p className="whitespace-pre-wrap break-words text-sm" data-testid={secondary ? 'prompt-test-comparison-answer' : 'prompt-test-saved-answer'}>{value.content}</p>}
    {value.status !== 'success' && <p className="text-xs text-muted-foreground">{t('Risposta non disponibile. Nessuna richiesta viene ripetuta; potrebbero essere stati consumati token.', 'Respuesta no disponible. No se repite ninguna solicitud; podrían haberse consumido tokens.')}</p>}
    {value.inputTokens !== null && <p className="text-xs text-muted-foreground">{t('Token in ingresso / uscita:', 'Tokens de entrada / salida:')} {value.inputTokens} / {value.outputTokens}</p>}
    {activeCase && value.status === 'success' && value.content && <LiteralReview content={value.content} testCase={activeCase} differentInput={value.message !== activeCase.message || !!value.history.length} />}
  </article>;
  return <div className="space-y-3" data-testid="panel-prompt-test-review">
    {candidates.length > 0 && <div><p className="mb-1 text-sm">{t('Confronta con un’altra prova salvata', 'Comparar con otra prueba guardada')}</p><Pick value={comparisonId} onChange={setComparisonId} allowNone={t('Nessun confronto', 'Sin comparación')}
      options={candidates.map(item => ({ value: item.id, label: `${new Date(item.createdAt).toLocaleString(locale)} · ${item.message.slice(0, 65)}` }))} testid="select-test-comparison" /></div>}
    {comparisonId && comparison.isPending && <p role="status">{t('Caricamento confronto…', 'Cargando comparación…')}</p>}
    {comparisonId && comparison.isError && <p role="alert">{t('Confronto non disponibile. La prova selezionata resta visibile.', 'Comparación no disponible. La prueba seleccionada sigue visible.')}</p>}
    {!sameInput && <p role="status" className="rounded border border-primary/30 p-3 text-sm" data-testid="text-comparison-input-warning">{t('Messaggi o contesti diversi: il confronto non isola l’effetto della versione o del modello.', 'Mensajes o contextos distintos: la comparación no aísla el efecto de la versión o del modelo.')}</p>}
    {!!cases.data?.cases.length && <div className="space-y-2"><p className="text-sm">{t('Valuta con i criteri salvati correnti', 'Evaluar con los criterios guardados actuales')}</p>
      <Pick value={activeCase?.id ?? ''} onChange={setCaseId} allowNone={t('Nessun caso selezionato', 'Ningún caso seleccionado')} options={cases.data.cases.map(item => ({ value: item.id, label: item.name }))} testid="select-review-case" />
      <p className="text-xs text-muted-foreground">{t('Sono i criteri salvati adesso, non uno snapshot dei criteri al momento della prova. Non viene chiamata l’IA e nessun agente viene dichiarato validato.', 'Son los criterios guardados ahora, no una copia de los criterios al realizar la prueba. No se llama a la IA ni se declara validado ningún agente.')}</p>
    </div>}
    {cases.isError && <p className="text-xs text-muted-foreground">{t('Criteri non disponibili; le risposte salvate restano consultabili.', 'Criterios no disponibles; las respuestas guardadas siguen disponibles.')}</p>}
    <div className={other ? 'grid gap-3 lg:grid-cols-2' : ''}>{result(primary, false)}{other && result(other, true)}</div>
  </div>;
}

function LiteralReview({ content, testCase, differentInput }: { content: string; testCase: SavedPromptCase; differentInput: boolean }) {
  const { t } = useI18n();
  const evaluation = evaluateLiteralChecks(content, testCase);
  return <section className="space-y-2 border-t border-border pt-3" data-testid="panel-literal-review">
    <p className="text-sm font-semibold">{testCase.name}</p>
    <p className="whitespace-pre-wrap break-words text-sm">{t('Da valutare:', 'Para evaluar:')} {testCase.expectation}</p>
    {differentInput && <p className="text-xs text-muted-foreground">{t('Il messaggio o il contesto non corrisponde al caso: verifica manualmente la pertinenza.', 'El mensaje o el contexto no corresponde al caso: revisa manualmente su pertinencia.')}</p>}
    <p className="text-xs text-muted-foreground">{evaluation.status === 'not_configured' ? t('Nessun controllo letterale configurato.', 'No hay comprobaciones literales configuradas.')
      : t('Confronto letterale: ignora maiuscole e spazi ripetuti. Non valuta significato, correttezza o azioni realmente eseguite.', 'Comparación literal: ignora mayúsculas y espacios repetidos. No evalúa significado, exactitud ni acciones realmente ejecutadas.')}</p>
    <ul className="space-y-1 text-xs">{evaluation.checks.map((check, index) => <li key={index} data-testid={`literal-check-${index}`}>
      {check.matched ? '✓' : '✕'} {check.kind === 'required' ? t('Richiesta', 'Requerida') : t('Vietata', 'Prohibida')}: {check.value}
    </li>)}</ul>
  </section>;
}
