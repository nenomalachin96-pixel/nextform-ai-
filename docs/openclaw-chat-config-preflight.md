# Validazione configurazione chat OpenClaw — 14 novembre 2026

## Correzione mirata

Il validatore Reserved VM richiede ora `gateway.http.endpoints.chatCompletions.enabled === true`, oltre ai vincoli già presenti: modalità locale, porta 18789, bind loopback e autenticazione token.

Nessuna modifica al file di configurazione attuale: l'endpoint vi era già abilitato. Nessuna modifica a modello, timeout o dipendenze.

Il preflight e l'avvio ordinario del Gateway usano la stessa funzione di lettura/validazione. Una configurazione non valida blocca lo spawn del Gateway con `gateway_config_invalid`, senza aggiungere richieste di readiness o warmup. L'API conserva il proprio percorso di avvio.

## Verifiche effettivamente concluse

- `pnpm run test:openclaw`: PASS, esclusivamente fixture/mock e server di test isolati per i test già presenti.
- Configurazione attuale: valida.
- `enabled` falso, mancante, null, stringa, numero, oggetto o array: rifiutato.
- Nodo HTTP/endpoints/chatCompletions assente: rifiutato.
- Endpoint di tipo errato: rifiutato; estensione di test finale rieseguita con PASS.
- Modalità non locale, porta diversa, bind LAN e autenticazione non token: rifiutati.
- Copia isolata del runner effettivo con API e CLI fittizi: `--check` passa per la configurazione valida e fallisce per configurazioni errate. L'avvio ordinario non invoca nemmeno il CLI fittizio quando l'endpoint è invalido. Nessun Gateway reale o listener avviato dal test; ambiente sintetico e token esclusivamente fittizio; directory temporanea rimossa.
- `pnpm --filter @workspace/api-server run check:reserved-vm`: PASS, configurazione valida, eseguibile presente, nessun token ispezionato. Questo comando non avvia API o Gateway.
- Typecheck e build API: PASS.
- `git diff --check`: PASS.

Non sono state ripetute suite frontend/browser estranee.

## Stato servizi e sicurezza

Un solo riavvio dell'API di sviluppo per caricare la validazione nell'avvio effettivo. Web non riavviato.

Workflow API/web running; frontend localhost 200, health API 200, API privata anonima 401. Opt-in esterni assenti prima del riavvio; log successivi `WEBHOOK_WORKER_DISABLED` e `OUTLOOK_SCHEDULED_SYNC_DISABLED`.

Registri dei consensi 1 e 2 invariati e consumati. Nessuna nuova autorizzazione o richiesta generativa, POST al Gateway reale, provider esterno, modifica Secret, dato/agente reale, servizio o pubblicazione.

## Limite

Il preflight certifica esclusivamente requisiti statici di configurazione. Non dimostra caricamento del modulo completions, disponibilità provider/modello o completamento live. La lacuna corretta non è la causa né una soluzione dimostrata del timeout READY storico.
