# Protezione persistente READY — 14 novembre 2026

## Correzione sul main

- Prompt esatto: `Reply with exactly the word READY`, senza punto finale.
- Il percorso live esportato, utilizzato anche dal segnale del runner, verifica il registro condiviso `docs/openclaw-ready-authorization.json` prima del dispatch; il solo opt-in ambiente o flag in memoria non basta.
- Il registro deve già rappresentare un consenso disponibile, esplicitamente approvato e corrispondente a prompt, limite 16 e divieto di retry/fallback. Il codice non crea autorizzazioni e non riabilita quelle esistenti.
- Lock esclusivo filesystem fra processi; consumo scritto e sincronizzato su disco prima del fetch. Registro mancante/corrotto/incerto/consumato, operazione in corso, lock residuo o errore di persistenza bloccano l'invio.
- Timeout, risposta persa o errore mantengono il consumo e uno stato incerto. Nessun recupero automatico di lock o autorizzazioni dopo crash.
- Esito persistito con soli campi diagnostici consentiti. Nessun token, header, payload provider o dato CRM nel registro.
- Health/catalogo restano su un percorso distinto, non generativo, non consumano questo consenso.

## Verifiche concluse sul contenuto finale

`pnpm run test:openclaw`: PASS, esclusivamente mock/fixture.

- Prompt e payload esatti, max 16, nessun CRM/tool, nessun retry.
- Registro sconosciuto, consumato, assente o corrotto: zero invii.
- Quattro processi concorrenti sul medesimo registro temporaneo: un solo invio simulato.
- Processo nuovo dopo successo: riutilizzo rifiutato.
- Timeout prima e dopo accettazione remota simulata: consumo persistito, stato incerto, secondo tentativo rifiutato anche in processo nuovo.
- Operazione interrotta e lock residuo: blocco conservativo.
- Errore di persistenza prima del fetch: nessun invio, lock bloccante.
- Registro reale verificato byte per byte invariato; tutte le fixture e directory temporanee eliminate in `finally`.
- Test esistenti del catalogo e del client applicazione: PASS con fetch simulato.

`pnpm --filter @workspace/api-server run typecheck`: PASS.

`pnpm --filter @workspace/api-server run build`: PASS. Avviso dimensione bundle API esistente (3,1 MB), non errore di compilazione.

`git diff --check`: PASS.

## Servizi e limiti

I workflow web/API inizialmente risultavano failed nonostante vecchie istanze dello stesso progetto attive. Identificate tramite entrypoint e directory, terminate solo quelle istanze (runner API e Vite dell'app), poi riavviati i due workflow gestiti. Nessun intervento sui servizi estranei o sul componente mockup.

Controlli finali localhost: frontend `/` 200, `/api/healthz` 200, API privata `/api/settings` anonima 401. Entrambi i workflow running. Log di avvio: `WEBHOOK_WORKER_DISABLED` e `OUTLOOK_SCHEDULED_SYNC_DISABLED`; Gateway avviato su loopback.

**Nessuna richiesta reale di completamento effettuata**, nessun segnale diagnostico live inviato, nessuna chiamata provider/Microsoft/webhook iniziata da questa verifica. Non è documentata una risposta live precedente della #111.

Il registro reale mantiene consumo globale `unknown` e resta bloccante. Nessuna nuova autorizzazione, Secret, modifica dati/agenti, pubblicazione o servizio nuovo.

La mutua esclusione riguarda processi che condividono il medesimo registro su filesystem. Non è una prova sull'attività di workspace isolati preesistenti o un protocollo distribuito fra copie indipendenti; lo stato globale incerto non viene quindi dichiarato risolto.
