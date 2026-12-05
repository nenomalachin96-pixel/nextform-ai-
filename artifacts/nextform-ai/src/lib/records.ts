import type { RecordInput, WorkRecord } from '@workspace/api-client-react';
import { translate, type Lang } from '@/lib/i18n';

export function toInput(rec: WorkRecord): RecordInput {
  const { id, createdAt, updatedAt, versions, ...rest } = rec;
  void id; void createdAt; void updatedAt; void versions;
  return rest as RecordInput;
}

export function clean<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    out[k] = v;
  }
  return out as T;
}

export function errMsg(e: unknown): string {
  const lang: Lang = typeof document !== 'undefined' && document.documentElement.lang === 'es' ? 'es' : 'it';
  if (e && typeof e === 'object') {
    const anyE = e as { data?: { error?: string; message?: string }; message?: string; status?: number };
    const code = anyE.data?.error;
    const messages: Record<string, [string, string]> = {
      UNAUTHORIZED: ['Accesso richiesto. Accedi nuovamente.', 'Se requiere acceso. Inicia sesión de nuevo.'],
      FORBIDDEN_ORIGIN: ['Richiesta bloccata per sicurezza.', 'Solicitud bloqueada por seguridad.'],
      INVALID_INPUT: ['Controlla i dati inseriti.', 'Revisa los datos introducidos.'],
      FILE_TOO_LARGE: ['File troppo grande.', 'Archivo demasiado grande.'],
      SERVER_ERROR: ['Errore del server. Riprova.', 'Error del servidor. Inténtalo de nuevo.'],
      NOT_FOUND: ['Record non trovato.', 'Registro no encontrado.'],
      TITLE_REQUIRED: ['Il titolo è obbligatorio.', 'El título es obligatorio.'],
      SOURCE_REQUIRED: ['La fonte è obbligatoria per ogni opportunità.', 'La fuente es obligatoria para cada oportunidad.'],
      NEXT_ACTION_REQUIRED: ['Indica la prossima azione per questa fase.', 'Indica la siguiente acción para esta fase.'],
      NEXT_ACTION_DATE_REQUIRED: ['Indica la data della prossima azione.', 'Indica la fecha de la siguiente acción.'],
      INVALID_OPPORTUNITY_STAGE: ['Fase commerciale non valida.', 'Fase comercial no válida.'],
      OPPORTUNITY_NOT_WON: ['Converti in cliente solo un’opportunità vinta.', 'Convierte en cliente solo una oportunidad ganada.'],
      CONVERSION_LINK_INVALID: ['Il collegamento con il cliente convertito non è valido.', 'El vínculo con el cliente convertido no es válido.'],
      INVALID_WEBSITE: ['Usa un sito con indirizzo https:// o http:// valido.', 'Usa un sitio con dirección https:// o http:// válida.'],
      INVALID_DATE: ['Data non valida.', 'Fecha no válida.'],
      INVALID_REFERENCE: ['Il cliente o il progetto collegato non esiste.', 'El cliente o proyecto vinculado no existe.'],
      PROJECT_REQUIRED: ['Collega un progetto prima di salvare la strategia.', 'Vincula un proyecto antes de guardar la estrategia.'],
      PROMPT_REQUIRED: ['Salva e collega le istruzioni per la pagina prima di salvare la strategia.', 'Guarda y vincula las instrucciones de la página antes de guardar la estrategia.'],
      STRATEGY_FINALIZATION_REQUIRED: ['Per completare la strategia collega un progetto e le istruzioni salvate.', 'Para completar la estrategia, vincula un proyecto y las instrucciones guardadas.'],
      AUDIENCE_SOURCE_REQUIRED: ['Aggiungi una fonte alla stima del pubblico o rimuovi il valore inserito.', 'Añade una fuente a la estimación de audiencia o elimina el valor introducido.'],
      INVALID_PROJECT_REFERENCE: ['Il progetto selezionato non è disponibile per questo account.', 'El proyecto seleccionado no está disponible para esta cuenta.'],
      INVALID_PROMPT_REFERENCE: ['Il prompt collegato non è disponibile per questo account.', 'El prompt vinculado no está disponible para esta cuenta.'],
      DUPLICATE: ['Opportunità duplicata: stesso sito o nome e zona.', 'Oportunidad duplicada: mismo sitio o nombre y zona.'],
      RECORD_IN_USE: ['Record collegato ad altri elementi o documenti: scollegali o elimina i documenti prima di eliminarlo.', 'Registro vinculado a otros elementos o documentos: desvincúlalos o elimina los documentos antes de eliminarlo.'],
      KIND_IMMUTABLE: ['Il tipo di record non può essere modificato.', 'No se puede cambiar el tipo de registro.'],
      VERSION_LIMIT: ['Limite di versioni raggiunto.', 'Se alcanzó el límite de versiones.'],
      CSV_HEADERS: ['Il CSV deve contenere almeno le colonne title e source.', 'El CSV debe incluir al menos las columnas title y source.'],
      CSV_INVALID: ['CSV non valido: controlla intestazioni e righe.', 'CSV no válido: revisa encabezados y filas.'],
      CSV_ROW_LIMIT: ['Il CSV supera 5.000 righe.', 'El CSV supera las 5.000 filas.'],
      BACKUP_IDS: ['Identificativi del backup non validi o duplicati.', 'Identificadores de la copia no válidos o duplicados.'],
      BACKUP_DATES: ['Date del backup non valide.', 'Fechas de la copia no válidas.'],
      BACKUP_VERSIONS: ['Versioni del backup non valide.', 'Versiones de la copia no válidas.'],
      INVALID_MODEL: ['Nome del modello non valido.', 'Nombre del modelo no válido.'],
      OPENAI_NOT_CONFIGURED: ['OpenAI non configurato sul server.', 'OpenAI no está configurado en el servidor.'],
      OPENAI_CREDENTIALS: ['OpenAI ha rifiutato la chiave (401). Sostituisci OPENAI_API_KEY nei Secrets con una chiave API valida.', 'OpenAI rechazó la clave (401). Sustituye OPENAI_API_KEY en Secrets por una clave API válida.'],
      INVALID_CREDENTIALS: ['Credenziali non valide. Verifica la configurazione e riprova.', 'Credenciales no válidas. Revisa la configuración e inténtalo de nuevo.'],
      OPENAI_TIMEOUT: ['La richiesta IA è scaduta. Riprova.', 'La solicitud de IA agotó el tiempo de espera. Inténtalo de nuevo.'],
      INVALID_AI_OUTPUT: ['La risposta IA non ha un formato utilizzabile. Riprova.', 'La respuesta de IA no tiene un formato utilizable. Inténtalo de nuevo.'],
      AI_INVALID_OUTPUT: ['La risposta IA non ha un formato utilizzabile. Riprova.', 'La respuesta de IA no tiene un formato utilizable. Inténtalo de nuevo.'],
      AI_OUTPUT_INVALID: ['La risposta IA non ha un formato utilizzabile. Riprova.', 'La respuesta de IA no tiene un formato utilizable. Inténtalo de nuevo.'],
      OPENAI_INVALID_OUTPUT: ['La risposta IA non ha un formato utilizzabile. Riprova.', 'La respuesta de IA no tiene un formato utilizable. Inténtalo de nuevo.'],
      OPENAI_ACCESS_DENIED: ['OpenAI ha negato l’accesso API. Verifica i permessi del progetto.', 'OpenAI denegó el acceso a la API. Revisa los permisos del proyecto.'],
      OPENAI_QUOTA_INSUFFICIENT: ['Quota API OpenAI insufficiente. Verifica il budget o la quota dell’account API.', 'Cuota de API de OpenAI insuficiente. Revisa el presupuesto o la cuota de la cuenta API.'],
      OPENAI_RATE_LIMIT: ['Limite temporaneo di richieste OpenAI raggiunto. Riprova più tardi.', 'Se alcanzó el límite temporal de solicitudes de OpenAI. Inténtalo más tarde.'],
      OPENAI_MODEL_UNAVAILABLE: ['Il modello selezionato non è disponibile per questa chiave o progetto.', 'El modelo seleccionado no está disponible para esta clave o proyecto.'],
      OPENAI_REQUEST_REJECTED: ['OpenAI ha rifiutato la richiesta. Verifica modello e parametri.', 'OpenAI rechazó la solicitud. Revisa el modelo y los parámetros.'],
      OPENAI_QUOTA_OR_RATE: ['Quota o limite OpenAI raggiunti. Riprova più tardi.', 'Se alcanzó la cuota o el límite de OpenAI. Inténtalo más tarde.'],
      OPENAI_MODEL_OR_REQUEST: ['Modello o richiesta non validi.', 'El modelo o la solicitud no son válidos.'],
      OPENAI_UNAVAILABLE: ['OpenAI non disponibile. Riprova più tardi.', 'OpenAI no está disponible. Inténtalo más tarde.'],
      OPENAI_PROVIDER_ERROR: ['Errore del provider OpenAI. Riprova tra poco.', 'Error del proveedor OpenAI. Inténtalo de nuevo más tarde.'],
      OPENAI_EMPTY_RESPONSE: ['OpenAI non ha restituito una risposta utilizzabile.', 'OpenAI no devolvió una respuesta utilizable.'],
      OPENAI_TRUNCATED: ['OpenAI non ha restituito testo utilizzabile nemmeno dopo un tentativo breve. Riduci il contesto o invia una richiesta più breve.', 'OpenAI no devolvió texto utilizable ni siquiera tras un intento breve. Reduce el contexto o envía una solicitud más corta.'],
      OPENAI_REFUSAL: ['OpenAI ha rifiutato la richiesta.', 'OpenAI rechazó la solicitud.'],
      OPENAI_OUTPUT_TRUNCATED: ['La risposta OpenAI è stata interrotta dal limite di token. Aumenta il budget di output e riprova.', 'La respuesta de OpenAI se truncó por el límite de tokens. Aumenta el presupuesto de salida e inténtalo de nuevo.'],
      OPENAI_OUTPUT_REFUSED: ['OpenAI ha rifiutato la richiesta.', 'OpenAI rechazó la solicitud.'],
      OPENAI_RESPONSE_FORMAT: ['OpenAI ha restituito un formato di risposta non riconosciuto.', 'OpenAI devolvió un formato de respuesta no reconocido.'],
      OPENAI_INVALID_RESPONSE: ['OpenAI ha restituito una risposta non leggibile.', 'OpenAI devolvió una respuesta ilegible.'],
      OPENAI_USAGE_MISSING: ['OpenAI non ha restituito i dati di utilizzo.', 'OpenAI no devolvió datos de uso.'],
      AI_TIMEOUT: ['La richiesta IA è scaduta.', 'La solicitud de IA agotó el tiempo de espera.'],
      AI_INPUT_LIMIT: ['Il testo della richiesta IA è troppo lungo.', 'El texto de la solicitud de IA es demasiado largo.'],
      AI_PROVIDER_ERROR: ['Il provider IA non è riuscito a completare la richiesta. Riprova.', 'El proveedor de IA no pudo completar la solicitud. Inténtalo de nuevo.'],
      AI_OUTPUT_SCHEMA_INVALID: ['La risposta IA non ha il formato previsto. Riprova.', 'La respuesta de IA no tiene el formato esperado. Inténtalo de nuevo.'],
      AI_OUTPUT_LANGUAGE_INVALID: ['La risposta IA è nella lingua sbagliata. Riprova.', 'La respuesta de IA está en el idioma incorrecto. Inténtalo de nuevo.'],
      LOCAL_RATE_LIMIT: ['Limite di 5 richieste al minuto raggiunto.', 'Se alcanzó el límite de 5 solicitudes por minuto.'],
      INVALID_AI_RECORD: ['Salva prima un prompt o un agente testuale.', 'Guarda primero un prompt o agente textual.'],
      TOOLS_NOT_CONNECTED: ['Gli agenti con strumenti non eseguono azioni: prova disattivata.', 'Los agentes con herramientas no ejecutan acciones: prueba desactivada.'],
    };
    if (code && messages[code]) return translate(lang, ...messages[code]);
    return translate(lang, 'Operazione non riuscita. Riprova.', 'La operación ha fallado. Inténtalo de nuevo.');
  }
  return translate(lang, 'Operazione non riuscita. Riprova.', 'La operación ha fallado. Inténtalo de nuevo.');
}
export function errStatus(e: unknown): number | undefined {
  return e && typeof e === 'object' ? (e as { status?: number }).status : undefined;
}

export const kindRoute: Record<string, string> = {
  prompt: '/prompts', agent: '/agents', opportunity: '/opportunities',
  client: '/clients', project: '/projects', draft: '/drafts',
};
export const kindLabel: Record<string, [string, string]> = {
  prompt: ['Prompt', 'Prompt'], agent: ['Agente', 'Agente'], opportunity: ['Opportunità', 'Oportunidad'],
  client: ['Cliente', 'Cliente'], project: ['Progetto', 'Proyecto'], draft: ['Bozza', 'Borrador'],
};
export const projectStatuses = [
  { value: 'planned', label: ['Pianificato', 'Planificado'] },
  { value: 'active', label: ['In corso', 'En curso'] },
  { value: 'paused', label: ['In pausa', 'En pausa'] },
  { value: 'done', label: ['Concluso', 'Concluido'] },
] as { value: string; label: [string, string] }[];
export const oppStatuses = [
  { value: 'new', label: ['Nuova', 'Nueva'] },
  { value: 'qualified', label: ['Qualificata', 'Cualificada'] },
  { value: 'contact_due', label: ['Contatto da fare', 'Contacto pendiente'] },
  { value: 'conversation', label: ['In dialogo', 'En diálogo'] },
  { value: 'proposal_sent', label: ['Proposta inviata', 'Propuesta enviada'] },
  { value: 'negotiation', label: ['Negoziazione', 'Negociación'] },
  { value: 'won', label: ['Vinta', 'Ganada'] },
  { value: 'lost', label: ['Persa', 'Perdida'] },
] as { value: string; label: [string, string] }[];
