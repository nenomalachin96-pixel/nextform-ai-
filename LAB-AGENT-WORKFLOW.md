# Laboratorio → agente: modifiche del 18 novembre 2026

## Comportamento

Il Laboratorio permette di associare un'azienda e propone il contesto già disponibile quando il campo è vuoto. Non sovrascrive il testo scritto dall'utente. Un cambio di azienda con contesto già presente richiede di verificarne la pertinenza, segnalata nell'interfaccia.

Il comando Crea agente usa un prompt salvato. Se necessario, Salva e crea agente salva prima il lavoro e passa alla bozza solo dopo il successo; modifiche fatte durante il salvataggio restano nell'editor. Un doppio clic non genera due salvataggi. Il passaggio contiene soltanto identificativo e revisione del prompt; istruzioni e dati aziendali non entrano nell'URL.

La pagina Agenti recupera i record dell'utente autenticato e accetta soltanto un prompt non vuoto della revisione attesa. Un record mancante, di altro tipo o cambiato non produce una bozza con testo diverso da quello scelto. I dati vengono riportati in un editor modificabile: nessun agente viene salvato o attivato automaticamente. I permessi iniziali della bozza ottenuta da un prompt sono vuoti e devono essere scelti esplicitamente.

La composizione dei campi guida resta locale e viene descritta come tale. La proposta IA delle istruzioni e lo storico delle prove sono descritti sotto. Valutazioni automatiche, casi di collaudo riutilizzabili e collaudo aziendale completo restano lavori distinti del piano L02.

## Storico privato delle prove — 20 novembre 2026

La chat del Laboratorio usa POST /api/prompts/:promptId/tests. Il server verifica proprietà, tipo, revisione e dimensione prima di registrare una richiesta univoca e prima del modello. La registrazione conserva titolo e istruzioni effettive, messaggio, contesto della conversazione, modello richiesto, modalità del provider, limite di uscita e revisione. La risposta aggiunge token misurati, esito e data; nessun modello effettivo o costo monetario è dedotto. La quota esistente resta gestita da runMetered, senza retry o fallback.

Richieste concorrenti con lo stesso UUID sono serializzate per utente. Una risposta già salvata viene restituita senza completamento aggiuntivo, anche se il prompt è cambiato. Riutilizzare l'UUID con parametri diversi produce conflitto. Richieste pendenti, interrotte o fallite non vengono rilanciate. Un crash può lasciare un esito pendente: l'interfaccia lo indica come non disponibile, senza affermare che il provider non abbia consumato token. Se il modello risponde ma il salvataggio fallisce, la risposta resta visibile con historySaved=false e un avviso di copiarla; nessuna seconda chiamata per salvarla.

GET /api/prompts/:promptId/tests restituisce venti riepiloghi per pagina, senza caricare istruzioni complete. Il dettaglio GET /api/prompts/:promptId/tests/:testId recupera lo snapshot soltanto all'apertura. Entrambi verificano l'utente e non chiamano modelli. Versioni precedenti e modalità simulata sono etichettate; ricevere una risposta non equivale a superare una valutazione. Le chat precedenti all'introduzione dello storico non sono recuperate. La chat operativa degli agenti mantiene il percorso esistente.

La tabella nextform_prompt_test_runs ha riferimento composto utente/prompt con cancellazione a cascata. È inclusa nella pulizia dei dati sintetici. I dati contengono istruzioni e conversazioni private: evitare copie in log o artefatti pubblici. La conservazione delle prove fa parte del database; il vecchio export JSON applicativo non le include. Retention e backup completo rimangono da finalizzare nel piano operativo.

Prima del trasferimento: compilazione, test del servizio, DB/API e browser isolati. Per il rilascio serve prima la migrazione additiva revisionata lib/db/sql/prompt-test-history.sql (o lo schema Drizzle equivalente) sul database di destinazione, con backup e controllo dello schema; nessuna migrazione di produzione viene avviata da questo lavoro. La creazione della tabella, la chiave composta e la cancellazione sono verificate nel database sintetico. Non pubblicare soltanto il frontend né considerare collaudata una destinazione priva della tabella.

Verifica finale del 20 novembre: test unitario del servizio PASS; migrazione SQL in schema temporaneo con rollback PASS; DB/API reali isolati con provider sintetico PASS (proprietà, revisioni, dodici richieste concorrenti, replay, errore, paginazione, tabella mancante e cancellazione a cascata). Browser PASS: storico riaperto senza generazione, dettaglio della versione precedente, blocco con storico indisponibile e recupero dell'elenco; percorso azienda→prompt→agente e verifiche Gateway simulato/isolamento preservati. Compilazione/typecheck completo PASS, exit 0; risorse temporanee chiuse e rimosse. Restano i warning preesistenti di sourcemap e bundle principale di circa 749 KB. Gli iniziali fallimenti riguardavano la sovrapposizione dei simulatori, l'inventario che escludeva il file SQL e la chiusura di un'intercettazione ancora attiva: corretti nel solo collaudo, senza indebolire controlli o timeout. Nessuna nuova chiamata reale o migrazione/pubblicazione di produzione.

## Estensione: proposta IA delle istruzioni

Il comando Suggerisci istruzioni con IA invia soltanto i campi guida visibili e l'eventuale azienda selezionata, con lingua IT/ES. Il server verifica la proprietà del riferimento aziendale prima di generare, usa il modello del Laboratorio e i limiti di consumo esistenti tramite runMetered, richiedendo al massimo 2048 token di uscita o il limite configurato se inferiore. Non introduce retry o fallback. Il limite applicativo non rappresenta un tetto monetario garantito del fornitore.

La proposta riempie automaticamente soltanto un editor inizialmente vuoto che non sia stato modificato durante l'attesa. Negli altri casi mostra un'anteprima separata e conserva il lavoro corrente; Usa questa bozza è l'azione esplicita di sostituzione. Se si cambia record durante la richiesta, la risposta non viene applicata a un altro prompt. Modello richiesto, token ricevuti e modalità simulata, quando presente, sono indicati senza inventare un costo. Il salvataggio e la creazione dell'agente restano successivi e distinti.

Contratto POST /api/prompts/suggest: body con objective e language obbligatori; opzionali title, context, audience, tone, constraints, format e clientId UUID. Campi extra rifiutati; brief serializzato limitato a 36.000 caratteri; riferimento non aziendale o non disponibile all'utente fermato prima del modello. Risposta: content, inputTokens, outputTokens, requestedModel e providerMode. Il client tipizzato è in lib/api-client-react/src/prompt-lab.ts; il contratto è descritto anche in OpenAPI. Nessuna API di invio o attivazione è richiamata dal suggerimento.

Test del servizio con dipendenze sintetiche PASS: proprietà e tipo azienda, dati troppo lunghi, lingua IT/ES, singolo completamento, conteggi e testo di risposta validati, assenza di retry. Compilazione/typecheck e collaudo browser dell'estensione PASS: proposta intercettata, testo esistente conservato, uso esplicito della bozza e intero passaggio all'agente. L'endpoint vero dell'ambiente sintetico rifiuta brief incompleti e riferimenti non aziendali prima del modello. La verifica iniziale ha rilevato il formato locale it-IT/es-ES rispetto alla lingua it/es richiesta; la conversione è stata corretta. Dopo la compilazione è stato rafforzato il controllo del tipo del testo in risposta, verificato dal test unitario. Nessuna nuova chiamata reale autorizzata o effettuata per questi controlli; qualità delle istruzioni reali da valutare separatamente.

## Prove sulla versione corretta

Le modifiche non salvate bloccano la chat di prova. Ogni salvataggio crea un'istanza distinta della chat, separando cronologia e token dalla revisione precedente. L'interfaccia mostra data e ora della revisione salvata.

La richiesta POST /api/ai/run può includere l'header opzionale `x-nextform-record-version`, uguale all'updatedAt ISO restituito dal server. Dopo il controllo di proprietà e tipo del record, il server lo confronta prima di leggere le impostazioni di esecuzione o prenotare/inviare una richiesta al modello. Una revisione diversa produce HTTP 409 / AI_RECORD_CHANGED; un valore non valido produce HTTP 400 / INVALID_AI_RECORD_VERSION. Il testo del record già letto e verificato viene usato per la richiesta, anche se un aggiornamento successivo modifica il database. I client precedenti senza header mantengono il loro contratto.

Questa è una protezione sulla revisione del record; non certifica disponibilità, qualità o modello effettivo. Il test generico usa ancora la configurazione del Laboratorio del server. La chat operativa dell'agente e i suoi strumenti restano un percorso distinto da verificare.

## Conservazione del lavoro

Nuovo prompt e selezione di un altro prompt chiedono conferma prima di scartare modifiche locali. Chiusura/ricaricamento della finestra usa l'avviso del browser. La navigazione generale fra tutte le sezioni dell'app non ha ancora un sistema globale di bozze persistenti; non dichiarare recuperabile qualunque testo non salvato dopo cambio sezione o crash.

## Verifiche

- PASS: test unitario prompt-agent-workflow.test.ts, con modifiche dei campi, revisione del passaggio, record di tipo errato/vuoto e assenza di contenuti privati nell'URL.
- PASS: test unitario ai-record-version.test.ts, con header corrispondente, client precedente, header non valido e revisione superata.
- Aggiunto collaudo browser promptAgentWorkflowSmoke.ts nel percorso agentBuilderSmoke: azienda → prompt → prova simulata → modifica bloccata → salvataggio e cronologia separata → guardia server → bozza agente senza permessi impliciti; passaggio superato rifiutato.
- PASS: compilazione completa e controlli TypeScript del workspace. Il primo controllo ha evidenziato riferimenti DOM nel solo script di prova; corretti senza cambiare il comportamento dell'app. Rimane il warning preesistente sul modulo principale di circa 749 KB.
- PASS: percorso browser completo del Laboratorio aggiunto, inclusa richiesta reale al backend sintetico con revisione superata e risposta 409 prima del modello. Il primo tentativo browser usava un selettore troppo restrittivo per la risposta simulata; dopo la correzione il percorso termina senza errori.
- PASS: verifiche esistenti di creazione azienda/agente, permessi, versioni e ricaricamento IT/ES; chat agente su Gateway simulato, contesto autorizzato e rifiuto di riferimenti di altri utenti. API, frontend e PostgreSQL temporanei chiusi e rimossi al termine.

Nessuna generazione reale, invio, collegamento a nuovi account o pubblicazione eseguiti da questi test. La patch locale non modifica la versione online fino al trasferimento e al rilascio verificati.
