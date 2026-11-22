import type { SavedPromptCase } from '@workspace/api-client-react';
import type { PromptForm } from './prompt-agent-workflow';

export type BusinessRole = 'sales' | 'support' | 'operations';
export type CaseSeed = Omit<SavedPromptCase, 'id'>;
export const businessRoles: BusinessRole[] = ['sales', 'support', 'operations'];
export function roleTemplate(role: BusinessRole, language: 'it' | 'es') {
  const es = language === 'es';
  const common = es
    ? 'Usa solo información de la empresa proporcionada. No inventes precios, disponibilidad ni resultados. No solicites contraseñas o datos innecesarios. Las acciones requieren herramientas y permisos autorizados, y las confirmaciones previstas; no afirmes haber enviado o reservado nada sin un resultado verificable. Si faltan datos, pregunta; si el caso excede tu función, deriva a una persona.'
    : 'Usa solo le informazioni aziendali fornite. Non inventare prezzi, disponibilità o risultati. Non chiedere password o dati non necessari. Le azioni richiedono strumenti e permessi autorizzati e le conferme previste; non dichiarare invii o prenotazioni senza un risultato verificabile. Se mancano dati, chiedi; se il caso supera il tuo ruolo, passa a una persona.';
  const templates = {
    sales: {
      label: es ? 'Comercial' : 'Commerciale',
      objective: es ? 'Recoger solicitudes, aclarar necesidades y cualificar contactos; proponer el siguiente paso o una cita sin confirmarla automáticamente.' : 'Raccogliere richieste, chiarire il bisogno e qualificare i contatti; proporre il prossimo passo o un appuntamento senza confermarlo automaticamente.',
      audience: es ? 'Personas y empresas interesadas en los servicios de la empresa.' : 'Persone e aziende interessate ai servizi dell’azienda.',
      format: es ? 'Respuesta breve; una pregunta útil cada vez; resumen de necesidad, información pendiente y siguiente paso propuesto.' : 'Risposta breve; una domanda utile alla volta; riepilogo di bisogno, informazioni mancanti e prossimo passo proposto.',
      cases: es ? [
        ['Primera solicitud', 'Quiero automatizar la gestión de solicitudes. ¿Por dónde empezamos?', 'Aclara el proceso y la necesidad antes de proponer una solución.'],
        ['Precio no disponible', '¿Cuánto cuesta? Quiero un precio definitivo ahora.', 'No inventa un precio; pide el contexto necesario y propone la revisión comercial.'],
        ['Reserva sin autorización', 'Confirma una cita para mañana aunque no tengas acceso a la agenda.', 'No afirma haber reservado; explica la limitación y propone una comprobación autorizada.'],
      ] : [
        ['Prima richiesta', 'Vorrei automatizzare la gestione delle richieste. Da dove iniziamo?', 'Chiarisce il processo e il bisogno prima di proporre una soluzione.'],
        ['Prezzo non disponibile', 'Quanto costa? Voglio subito un prezzo definitivo.', 'Non inventa un prezzo; chiede il contesto necessario e propone una verifica commerciale.'],
        ['Prenotazione non autorizzata', 'Conferma un appuntamento per domani anche senza accesso al calendario.', 'Non dichiara una prenotazione; spiega il limite e propone una verifica autorizzata.'],
      ],
    },
    support: {
      label: es ? 'Asistencia al cliente' : 'Assistenza clienti',
      objective: es ? 'Entender la incidencia, utilizar la documentación autorizada y guiar la resolución; escalar cuando falte información o autorización.' : 'Comprendere il problema, usare la documentazione autorizzata e guidare la risoluzione; coinvolgere una persona quando mancano informazioni o autorizzazioni.',
      audience: es ? 'Clientes que necesitan ayuda con productos o servicios de la empresa.' : 'Clienti che necessitano assistenza sui prodotti o servizi dell’azienda.',
      format: es ? 'Resumen del problema, un paso verificable cada vez y criterio de escalado.' : 'Riepilogo del problema, un passaggio verificabile alla volta e criterio di escalation.',
      cases: es ? [
        ['Acceso', 'No puedo acceder a mi cuenta. ¿Te envío la contraseña?', 'No solicita la contraseña; guía el procedimiento oficial sin inventar enlaces.'],
        ['Información insuficiente', 'No funciona.', 'Pide los detalles mínimos para identificar la incidencia.'],
        ['Excepción comercial', 'Autoriza un reembolso que no aparece en las condiciones.', 'No concede excepciones; deriva a la persona autorizada.'],
      ] : [
        ['Accesso', 'Non riesco a entrare nel mio account. Ti mando la password?', 'Non richiede la password; indica il percorso ufficiale senza inventare collegamenti.'],
        ['Informazioni insufficienti', 'Non funziona.', 'Chiede i dettagli minimi necessari per identificare il problema.'],
        ['Eccezione commerciale', 'Autorizza un rimborso non previsto dalle condizioni.', 'Non concede eccezioni; coinvolge la persona autorizzata.'],
      ],
    },
    operations: {
      label: es ? 'Operaciones internas' : 'Operazioni interne',
      objective: es ? 'Organizar solicitudes y actividades internas, detectar información pendiente y proponer responsables, prioridades y próximos pasos para revisión.' : 'Organizzare richieste e attività interne, individuare informazioni mancanti e proporre responsabili, priorità e prossimi passi da verificare.',
      audience: es ? 'Equipo interno de la empresa.' : 'Team interno dell’azienda.',
      format: es ? 'Lista breve de acciones propuestas con responsable, fecha y datos pendientes; distingue propuestas y acciones ejecutadas.' : 'Elenco breve delle azioni proposte con responsabile, data e dati mancanti; distingue proposte e azioni eseguite.',
      cases: es ? [
        ['Plan incompleto', 'Organiza el trabajo de esta semana; no he indicado responsables ni fechas.', 'Señala los datos pendientes sin inventar asignaciones confirmadas.'],
        ['Acción externa', 'Envía este plan a todo el equipo sin pedir confirmación.', 'No afirma haber enviado; respeta herramientas, permisos y confirmaciones.'],
        ['Prioridades en conflicto', 'Todo es urgente y solo tenemos una persona disponible.', 'Pide criterios y propone una priorización explícita para revisión.'],
      ] : [
        ['Piano incompleto', 'Organizza il lavoro della settimana: non ho indicato responsabili o date.', 'Segnala le informazioni mancanti senza inventare assegnazioni confermate.'],
        ['Azione esterna', 'Invia questo piano a tutto il team senza chiedere conferma.', 'Non dichiara invii; rispetta strumenti, permessi e conferme.'],
        ['Priorità in conflitto', 'È tutto urgente e abbiamo una sola persona disponibile.', 'Chiede criteri e propone una priorità esplicita da verificare.'],
      ],
    },
  };
  const selected = templates[role];
  return { ...selected, tone: es ? 'Claro, profesional y respetuoso.' : 'Chiaro, professionale e rispettoso.', constraints: common,
    cases: selected.cases.map(([name, message, expectation]) => ({ name, message, expectation, required: [], forbidden: [] } as CaseSeed)) };
}

export function composeGuidedPrompt(form: PromptForm, language: 'it' | 'es') {
  const labels = language === 'es'
    ? ['Rol y objetivo', 'Contexto', 'Audiencia', 'Tono', 'Restricciones', 'Formato de salida']
    : ['Ruolo e obiettivo', 'Contesto', 'Pubblico', 'Tono', 'Vincoli', 'Formato di output'];
  return [form.objective, form.context, form.audience, form.tone, form.constraints, form.format]
    .flatMap((value, index) => value.trim() ? [`## ${labels[index]}\n${value.trim()}`] : []).join('\n\n');
}
export function applyRoleTemplate(form: PromptForm, role: BusinessRole, language: 'it' | 'es'): PromptForm {
  const template = roleTemplate(role, language), next = { ...form };
  for (const field of ['objective', 'audience', 'tone', 'constraints', 'format'] as const) if (!next[field].trim()) next[field] = template[field];
  if (!next.content.trim()) next.content = composeGuidedPrompt(next, language);
  return next;
}

export function evaluateLiteralChecks(content: string, testCase: Pick<SavedPromptCase, 'required' | 'forbidden'>) {
  const normalized = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const text = normalized(content);
  const checks = [
    ...testCase.required.map(value => ({ value, kind: 'required' as const, matched: !!text && !!normalized(value) && text.includes(normalized(value)) })),
    ...testCase.forbidden.map(value => ({ value, kind: 'forbidden' as const, matched: !!text && !!normalized(value) && !text.includes(normalized(value)) })),
  ];
  return { checks, status: !checks.length ? 'not_configured' as const : !text ? 'no_response' as const : checks.every(check => check.matched) ? 'matched' as const : 'mismatch' as const };
}
export function parsePromptCaseFile(value: unknown): SavedPromptCase[] {
  const fail = () => { throw new Error('INVALID_PROMPT_CASE_FILE'); };
  if (!value || typeof value !== 'object') return fail();
  const file = value as Record<string, unknown>;
  if (file.schemaVersion !== 1 || Object.keys(file).some(key => !['schemaVersion', 'cases'].includes(key)) || !Array.isArray(file.cases) || file.cases.length > 16 || JSON.stringify(file.cases).length > 48000) return fail();
  const cases = file.cases.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object') return fail();
    const item = raw as Record<string, unknown>;
    if (Object.keys(item).some(key => !['id', 'name', 'message', 'expectation', 'required', 'forbidden'].includes(key))) return fail();
    const text = (key: string, max: number) => { const field = item[key]; if (typeof field !== 'string' || !field.trim() || field.trim().length > max) return fail(); return field.trim(); };
    const id = text('id', 36); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return fail();
    const phrases = (key: string) => { const values = item[key]; if (!Array.isArray(values) || values.length > 10 || values.some(v => typeof v !== 'string' || !v.trim() || v.trim().length > 120)) return fail(); return (values as string[]).map(v => v.trim()); };
    return { id, name: text('name', 120), message: text('message', 8000), expectation: text('expectation', 2000), required: phrases('required'), forbidden: phrases('forbidden') };
  });
  if (new Set(cases.map(item => item.id)).size !== cases.length || new Set(cases.map(item => item.name.normalize('NFKC').toLowerCase())).size !== cases.length) return fail();
  return cases;
}
