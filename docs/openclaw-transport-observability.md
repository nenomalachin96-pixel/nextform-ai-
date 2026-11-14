# Osservabilità del trasporto OpenClaw — 14 novembre 2026

## Scopo e limite storico

La singola prova READY-CONSENT-2 è già consumata: POST alle 13:17:08.145 UTC, timeout client alle 13:17:28.176, avviso Gateway alle 13:17:28.622 con `main-thread stall: elapsedMs=12818 task=unattributed`.

Questa modifica non ricostruisce retroattivamente le fasi mancanti e non è una soluzione provata allo stallo. Non sono state inviate nuove richieste di generazione.

## Fasi realmente osservabili

Il client applicativo e il helper live protetto dal consenso registrano:

- `attempt_started`: il codice controllato dall'app sta avviando il trasporto, non prova ricezione Gateway o provider;
- `http_headers_received`: status HTTP ricevuto dal peer configurato;
- un solo esito terminale: `response_complete`, `http_error`, `invalid_response`, `timeout` o `transport_error`;
- timestamp UTC e durata monotona cumulativa dall'inizio.

Il timeout dopo ricezione header può essere distinto da quello prima degli header. Un evento terminale non può essere sostituito da una risposta tardiva.

`gatewayReceipt` e `providerActivity` rimangono **not_observable**. L'API HTTP in uso non fornisce una conferma correlata delle fasi interne. Non si inventano `provider_started`, accettazione remota o disponibilità modello. Nessuna cattura dello stdout/stderr Gateway, nessuna modifica a OpenClaw o altre dipendenze.

## Privacy, isolamento e limiti

Solo oggetti costruiti da un elenco fisso di campi: ID casuale del tentativo, tipo di percorso, fase, timestamp, durata e status HTTP numerico. Nessun URL, account, tenant, ID CRM, prompt, risposta, body, token, header, ambiente o messaggio di errore arbitrario.

- massimo 3 eventi per tentativo;
- massimo 30 tentativi registrati nei log per finestra di un minuto;
- memoria locale limitata a 32 tentativi, accesso interno per ID casuale e scadenza di 10 minuti;
- nessun endpoint pubblico o lista globale;
- copie dei metadati per impedire modifica del registro da parte del consumatore;
- errore del sink diagnostico ignorato, senza modificare esito/risposta del modello.

Il client API usa il logger strutturato esistente. Il helper del runner emette JSON strutturato limitato, non output grezzo Gateway. La conservazione dei log di piattaforma non è modificata; il TTL riguarda solo la memoria del processo. Il rate limit può sopprimere log: la loro assenza non prova assenza di richieste.

## Verifiche effettive

`pnpm run test:openclaw`: PASS, con fetch mock e server HTTP temporaneo su porta casuale loopback. Nessun POST al Gateway reale.

- risposta e corpo del fixture invariati, solo metadati nel report;
- timeout simulato prima della ricezione e aborto dopo ricezione da parte del server isolato;
- risposta tardiva del fixture senza falsa transizione a successo;
- esclusione di segreti/contenuti marcati nei test;
- ID separati, copie difensive, volumi limitati e fallimento del logger senza effetti sul chiamante;
- guardia consenso e relativi test di concorrenza/riavvio ancora PASS;
- comportamento e timeout esistenti del provider applicativo preservati.

Il test applicativo è stato ulteriormente esteso e rieseguito con PASS per timeout del body dopo header: le fasi sono `attempt_started → http_headers_received → timeout`; l'errore applicativo preesistente rimane invariato. Nessun cambiamento alla UX.

Typecheck e build API: PASS sul codice applicativo finale. `git diff --check`: PASS. Nessuna suite frontend/browser estranea ripetuta.

## Caricamento sviluppo

Un solo riavvio necessario dell'API per caricare modulo/adapter aggiornati; nessun riavvio web. Verificati opt-in esterni assenti prima dell'avvio e log successivi `WEBHOOK_WORKER_DISABLED`, `OUTLOOK_SCHEDULED_SYNC_DISABLED`.

Workflow web/API running. Verifiche HTTP localhost: frontend 200, health API 200, API privata anonima 401.

Entrambi i registri di consenso sono rimasti invariati, consumati e non riutilizzabili. Nessun flag live abilitato, nuovo consenso, credenziale, dato/agente reale, invio Microsoft/webhook, provider reale, installazione, servizio o pubblicazione.
