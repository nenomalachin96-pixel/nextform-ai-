# Laboratorio → agente: modifiche del 18 novembre 2026

## Comportamento

Il Laboratorio permette di associare un'azienda e propone il contesto già disponibile quando il campo è vuoto. Non sovrascrive il testo scritto dall'utente. Un cambio di azienda con contesto già presente richiede di verificarne la pertinenza, segnalata nell'interfaccia.

Il comando Crea agente usa un prompt salvato. Se necessario, Salva e crea agente salva prima il lavoro e passa alla bozza solo dopo il successo; modifiche fatte durante il salvataggio restano nell'editor. Un doppio clic non genera due salvataggi. Il passaggio contiene soltanto identificativo e revisione del prompt; istruzioni e dati aziendali non entrano nell'URL.

La pagina Agenti recupera i record dell'utente autenticato e accetta soltanto un prompt non vuoto della revisione attesa. Un record mancante, di altro tipo o cambiato non produce una bozza con testo diverso da quello scelto. I dati vengono riportati in un editor modificabile: nessun agente viene salvato o attivato automaticamente. I permessi iniziali della bozza ottenuta da un prompt sono vuoti e devono essere scelti esplicitamente.

La composizione dei campi guida resta locale e viene descritta come tale. Generazione IA delle istruzioni, valutazioni automatiche e storico persistente delle prove restano lavori distinti del piano L02.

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
