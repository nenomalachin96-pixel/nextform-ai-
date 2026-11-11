# OpenClaw Gateway in sviluppo e su Reserved VM

Il runner condiviso può avviare API e Gateway sia nel workflow di sviluppo sia in una Reserved VM. Il Gateway resta limitato a `127.0.0.1:18789`.

## Architettura preparata

- Il processo API e il Gateway possono essere avviati insieme nella stessa Reserved VM.
- Il Gateway è lanciato in foreground su `127.0.0.1:18789`; la porta 18789 non deve essere mappata o esposta pubblicamente.
- `openclaw@2026.11.2` è una dipendenza di produzione fissata esattamente nel package API e nel lockfile. La versione richiede Node `>=24.16.0 <25` oppure `>=26.1.0`; il runtime del progetto verificato è Node `24.22.1`.
- L'installazione autorizza esclusivamente gli script del pacchetto `openclaw`, come richiesto dalla documentazione ufficiale (`--allow-build=openclaw`); gli script degli altri pacchetti restano bloccati.
- Il runner conserva `PORT`, `BASE_PATH` e le altre impostazioni API nell'ambiente del processo API.
- Il processo Gateway riceve solo variabili runtime selezionate, `OPENCLAW_GATEWAY_TOKEN` e `OPENAI_API_KEY` se presenti. Non riceve credenziali Microsoft, Clerk, sessione o database; nessuna credenziale è scritta nei log, nel file di configurazione o nel browser.
- Se `OPENCLAW_GATEWAY_TOKEN` è assente, il runner genera un token casuale crittograficamente forte in memoria e lo passa solo ai processi API e Gateway. Non lo scrive su file, Secrets, log o browser. Se il Secret è presente, viene riusato senza stamparlo.
- La configurazione OpenClaw usa un riferimento alla variabile `OPENAI_API_KEY` dell'ambiente, senza copiare il valore, e imposta `openai/gpt-4o-mini`, il modello predefinito della chat NEXTFORM. La selezione per utente di NEXTFORM non viene sincronizzata automaticamente.
- L'endpoint chat compatibile OpenAI è abilitato solo per l'uso interno dell'app. Il profilo strumenti è `minimal` con deny globale per gli strumenti: riabilitare strumenti richiede una decisione e una configurazione separate.
- L'API usa `http://127.0.0.1:18789` solo quando il launcher imposta `OPENCLAW_GATEWAY_LOCAL_MODE=1`. Senza quel flag, l'API continua ad accettare soltanto un gateway esterno HTTPS.
- Se il Gateway termina per un errore recuperabile, il launcher lo riavvia con backoff limitato. Un eseguibile mancante o una configurazione OpenClaw non valida non genera un ciclo di riavvii. L'API resta avviabile e Connessioni mostra lo stato non raggiungibile/configurazione mancante.
- Il runner risolve il CLI dalla dipendenza locale fissata; non dipende da un eseguibile globale nel `PATH`.
- Il workflow API di sviluppo continua a usare il comando gestito esistente; lo script `dev` costruisce l'API e poi avvia il runner che supervisiona insieme API e Gateway.

## Prerequisiti esterni

1. Scegliere una **Reserved VM** nell'interfaccia Publishing di Replit. Replit documenta la Reserved VM come macchina always-on; è disponibile sui piani a pagamento. Non è stata selezionata o attivata in questa modifica.
2. In produzione si può impostare `OPENCLAW_GATEWAY_TOKEN`; se assente, il runner usa un token effimero che cambia al riavvio.
3. Verificare che `OPENAI_API_KEY` sia presente nell'ambiente server se si vuole usare il provider OpenAI.
4. Nel Publishing selezionare **Reserved VM**. La configurazione production dell'API Server è già preparata nel suo `artifact.toml`: build `pnpm --filter @workspace/api-server run build` e run `node --enable-source-maps artifacts/api-server/scripts/run-reserved-vm.mjs`. Mappare solo la porta dell'API (`PORT`); non esporre la porta loopback del Gateway.

Il file `openclaw.reserved-vm.json` imposta `gateway.mode=local`, bind loopback, porta 18789 e autenticazione token senza includere credenziali.
La UI Replit deve essere impostata dall'utente: il progetto attualmente seleziona Autoscale in `.replit`. La Web artifact resta statica e separata; il runner avvia API+Gateway, non un secondo server web.

Il controllo statico, senza avviare servizi e senza leggere il token, si esegue con `pnpm --filter @workspace/api-server run check:reserved-vm`. Verifica che il CLI locale, la build API e la configurazione loopback siano disponibili.

## Verifica

Aprire Connessioni e usare **Verifica Gateway**. La risposta distingue la modalità locale loopback da quella HTTPS esterna e mostra stato, timestamp ed eventuale codice sanitizzato. Per una verifica tecnica locale una tantum del runner, inviare `SIGUSR1` al processo runner: esegue GET `/health` e una sola richiesta testuale breve con strumenti disattivati. Registra solo esito, codice HTTP e latenza, mai token o corpo della risposta.

Per un Gateway ospitato separatamente si mantiene il percorso esistente: `OPENCLAW_GATEWAY_URL` HTTPS e `OPENCLAW_GATEWAY_TOKEN` in Secrets server-side. Nessun URL locale o tunnel viene creato dal progetto.
