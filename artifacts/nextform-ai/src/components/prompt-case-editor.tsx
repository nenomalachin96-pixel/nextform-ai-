import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { promptCasesKey, usePromptCases, useSavePromptCases, type SavedPromptCase } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog, Field } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { parsePromptCaseFile, type CaseSeed } from '@/lib/prompt-workbench';

export function PromptCaseEditor({ promptId, recordVersion, blocked, defaults, onDirtyChange, onPrepare }: {
  promptId: string; recordVersion: string; blocked?: string; defaults: CaseSeed[];
  onDirtyChange: (dirty: boolean) => void; onPrepare: (testCase: SavedPromptCase) => void;
}) {
  const { t } = useI18n(), queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const plan = usePromptCases(promptId, open), save = useSavePromptCases(promptId);
  const [base, setBase] = useState<SavedPromptCase[]>([]), [draft, setDraft] = useState<SavedPromptCase[]>([]);
  const [version, setVersion] = useState<string | null>(null), [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null), [error, setError] = useState('');
  const [discard, setDiscard] = useState(false);
  const revision = useRef(0), lock = useRef(false), file = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(base) !== JSON.stringify(draft);
  const active = draft.find(item => item.id === selected);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  useEffect(() => {
    if (!loaded && plan.data) {
      setVersion(plan.data.version); setBase(plan.data.cases); setDraft(plan.data.cases);
      setSelected(plan.data.cases[0]?.id ?? null); setLoaded(true);
    }
  }, [loaded, plan.data]);
  const edit = (next: SavedPromptCase[]) => { revision.current++; setDraft(next); setError(''); };
  const update = (field: keyof SavedPromptCase, value: string | string[]) => {
    if (active) edit(draft.map(item => item.id === active.id ? { ...item, [field]: value } : item));
  };
  const persist = () => {
    if (!loaded || lock.current || blocked) return;
    let cases: SavedPromptCase[];
    try { cases = parsePromptCaseFile({ schemaVersion: 1, cases: draft.map(item => ({ ...item, required: item.required.map(v => v.trim()).filter(Boolean), forbidden: item.forbidden.map(v => v.trim()).filter(Boolean) })) }); }
    catch { setError(t('Controlla nomi univoci, messaggi, risultati attesi e limiti: massimo 16 casi, 10 frasi per elenco e 120 caratteri per frase.', 'Revisa nombres únicos, mensajes, resultados esperados y límites: máximo 16 casos, 10 frases por lista y 120 caracteres por frase.')); return; }
    const atStart = revision.current;
    lock.current = true; setError('');
    save.mutate({ recordVersion, expectedVersion: version, cases }, {
      onSuccess: result => {
        setBase(result.cases); setVersion(result.version);
        if (atStart === revision.current) setDraft(result.cases);
        queryClient.setQueryData(promptCasesKey(promptId), result);
      },
      onError: e => {
        const code = (e as { data?: { error?: string } })?.data?.error;
        setError(code === 'PROMPT_CASE_PLAN_CHANGED' || code === 'AI_RECORD_CHANGED'
          ? t('Il prompt o i casi sono cambiati altrove. Esporta il lavoro se vuoi conservarlo, poi ricarica prima di salvare.', 'El prompt o los casos han cambiado en otra sesión. Exporta el trabajo si quieres conservarlo y recarga antes de guardar.') : errMsg(e));
      },
      onSettled: () => { lock.current = false; },
    });
  };
  const reload = async () => {
    if (lock.current) return;
    const atStart = ++revision.current; setError('');
    const result = await plan.refetch();
    if (result.data && atStart === revision.current) {
      setBase(result.data.cases); setDraft(result.data.cases); setVersion(result.data.version);
      setSelected(result.data.cases[0]?.id ?? null); setLoaded(true);
    }
  };
  const importFile = async (picked?: File) => {
    if (!picked || save.isPending) return;
    const atStart = revision.current;
    try {
      if (picked.size > 200000) throw new Error('LIMIT');
      const imported = parsePromptCaseFile(JSON.parse(await picked.text()));
      if (atStart !== revision.current) { setError(t('L’editor è cambiato durante la lettura del file. Importa di nuovo se vuoi sostituirlo.', 'El editor ha cambiado mientras se leía el archivo. Impórtalo de nuevo si quieres sustituirlo.')); return; }
      if (draft.length && !window.confirm(t('Sostituire i casi nell’editor con quelli del file? Le modifiche restano da salvare.', '¿Sustituir los casos del editor por los del archivo? Los cambios aún deben guardarse.'))) return;
      edit(imported); setSelected(imported[0]?.id ?? null);
    } catch { setError(t('File dei casi non valido o troppo grande.', 'Archivo de casos no válido o demasiado grande.')); }
  };
  const download = () => {
    try {
      const cases = parsePromptCaseFile({ schemaVersion: 1, cases: draft.map(item => ({ ...item, required: item.required.map(v => v.trim()).filter(Boolean), forbidden: item.forbidden.map(v => v.trim()).filter(Boolean) })) });
      const url = URL.createObjectURL(new Blob([JSON.stringify({ schemaVersion: 1, cases }, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `nextform-cases-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url);
    } catch { setError(t('Completa i casi prima di esportarli.', 'Completa los casos antes de exportarlos.')); }
  };
  return <details className="panel p-4" open={open} onToggle={event => setOpen(event.currentTarget.open)} data-testid="panel-prompt-cases">
    <summary className="cursor-pointer font-semibold" data-testid="toggle-prompt-cases">{t('Casi di prova riutilizzabili', 'Casos de prueba reutilizables')}{dirty ? ' *' : ''}</summary>
    {open && <div className="mt-3 space-y-3">
      <p className="text-xs text-muted-foreground">{t('Definisci il messaggio e cosa verificare. Preparare un caso non chiama l’IA: l’invio resta esplicito. I controlli sulle frasi sono letterali e non certificano la qualità della risposta.', 'Define el mensaje y qué comprobar. Preparar un caso no llama a la IA: el envío sigue siendo explícito. Las comprobaciones de frases son literales y no certifican la calidad de la respuesta.')}</p>
      {plan.isPending && !loaded && <p role="status">{t('Caricamento casi…', 'Cargando casos…')}</p>}
      {plan.isError && <p role="alert">{t('Casi non disponibili. Il lavoro locale è conservato.', 'Casos no disponibles. Se conserva el trabajo local.')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={!loaded || draft.length >= 16 || save.isPending} data-testid="button-new-prompt-case" onClick={() => {
          const item: SavedPromptCase = { id: crypto.randomUUID(), name: '', message: '', expectation: '', required: [], forbidden: [] };
          edit([...draft, item]); setSelected(item.id);
        }}>{t('Nuovo caso', 'Nuevo caso')}</Button>
        {defaults.length > 0 && <Button size="sm" variant="outline" disabled={!loaded || draft.length + defaults.length > 16 || save.isPending} data-testid="button-add-role-cases" onClick={() => {
          const items = defaults.filter(seed => !draft.some(item => item.name === seed.name)).map(seed => ({ ...seed, id: crypto.randomUUID() }));
          edit([...draft, ...items]); if (items[0]) setSelected(items[0].id);
        }}>{t('Aggiungi casi del ruolo', 'Añadir casos de la función')}</Button>}
        <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => dirty ? setDiscard(true) : reload()} data-testid="button-reload-prompt-cases">{t('Ricarica', 'Recargar')}</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <ul className="space-y-1">{draft.map((item, index) => <li key={item.id}><button type="button" onClick={() => setSelected(item.id)} aria-pressed={selected === item.id} className="w-full truncate rounded border border-border p-2 text-left text-sm" data-testid={`button-prompt-case-${index}`}>{item.name || t('Caso senza nome', 'Caso sin nombre')}</button></li>)}</ul>
        {active && <div className="space-y-3">
          <Field label={t('Nome del caso', 'Nombre del caso')}><Input maxLength={120} value={active.name} onChange={e => update('name', e.target.value)} data-testid="input-case-name" /></Field>
          <Field label={t('Messaggio di prova', 'Mensaje de prueba')}><Textarea maxLength={8000} rows={3} value={active.message} onChange={e => update('message', e.target.value)} data-testid="input-case-message" /></Field>
          <Field label={t('Risultato atteso da valutare', 'Resultado esperado para evaluar')}><Textarea maxLength={2000} rows={3} value={active.expectation} onChange={e => update('expectation', e.target.value)} data-testid="input-case-expectation" /></Field>
          <Field label={t('Frasi richieste: una per riga (facoltativo)', 'Frases requeridas: una por línea (opcional)')}><Textarea rows={2} value={active.required.join('\n')} onChange={e => update('required', e.target.value.split('\n'))} data-testid="input-case-required" /></Field>
          <Field label={t('Frasi vietate: una per riga (facoltativo)', 'Frases prohibidas: una por línea (opcional)')}><Textarea rows={2} value={active.forbidden.join('\n')} onChange={e => update('forbidden', e.target.value.split('\n'))} data-testid="input-case-forbidden" /></Field>
          <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!!blocked || dirty || save.isPending || !active.message.trim()} onClick={() => onPrepare(active)} data-testid="button-prepare-prompt-case">{t('Prepara prova', 'Preparar prueba')}</Button>
            <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => { edit(draft.filter(item => item.id !== active.id)); setSelected(draft.find(item => item.id !== active.id)?.id ?? null); }}>{t('Rimuovi dall’editor', 'Quitar del editor')}</Button></div>
        </div>}
      </div>
      {blocked && <p className="text-sm" role="status">{blocked}</p>}
      {dirty && <p className="text-xs text-muted-foreground" data-testid="text-cases-unsaved">{t('Casi modificati: salvali prima di preparare una prova o creare l’agente.', 'Casos modificados: guárdalos antes de preparar una prueba o crear el agente.')}</p>}
      {error && <p className="text-sm text-destructive" role="alert" data-testid="text-case-error">{error}</p>}
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={persist} disabled={!loaded || !dirty || !!blocked || save.isPending} data-testid="button-save-prompt-cases">{save.isPending ? t('Salvataggio…', 'Guardando…') : t('Salva casi', 'Guardar casos')}</Button>
        <Button size="sm" variant="outline" disabled={!loaded || !draft.length} onClick={download}>{t('Esporta casi', 'Exportar casos')}</Button>
        <Button size="sm" variant="outline" disabled={!loaded || save.isPending} onClick={() => file.current?.click()}>{t('Importa casi', 'Importar casos')}</Button>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" data-testid="input-case-file" onChange={e => { void importFile(e.target.files?.[0]); e.target.value = ''; }} /></div>
      <p className="text-xs text-muted-foreground">{t('I casi sono privati e salvati nel database. Usa Esporta casi per una copia dedicata: il backup JSON generale è parziale.', 'Los casos son privados y se guardan en la base de datos. Usa Exportar casos para una copia específica: la copia JSON general es parcial.')}</p>
    </div>}
    <ConfirmDialog open={discard} onOpenChange={setDiscard} onConfirm={reload} title={t('Scartare le modifiche ai casi?', '¿Descartar los cambios en los casos?')} desc={t('Puoi esportare prima il lavoro per conservarlo.', 'Puedes exportar antes el trabajo para conservarlo.')} confirmLabel={t('Ricarica', 'Recargar')} />
  </details>;
}
