# OpenClaw Gateway su Reserved VM

Questa configurazione è opzionale e non cambia i workflow di sviluppo. Il Gateway parte solo quando viene eseguito il runner Reserved VM; in questa modifica non sono stati avviati workflow, servizi o deployment.

## Architettura preparata

- Il processo API e il Gateway possono essere avviati insieme nella stessa Reserved VM.
- Il Gateway è lanciato in foreground su `127.0.0.1:18789`; la porta 18789 non deve essere mappata o esposta pubblicamente.
- `openclaw@2026.11.2` è una dipendenza di produzione fissata esattamente nel package API e nel lockfile. La versione richiede Node `>=24.16.0 <25` oppure `>=26.1.0`; il runtime del progetto verificato è Node `24.22.1`.
- L'installazione autorizza esclusivamente gli script del pacchetto `openclaw`, come richiesto dalla documentazione ufficiale (`--allow-build=openclaw`); gli script degli altri pacchetti restano bloccati.
- Il runner conserva `PORT`, `BASE_PATH` e le altre impostazioni API nell'ambiente del processo API.
- Il processo Gateway riceve solo variabili runtime selezionate, `OPENCLAW_GATEWAY_TOKEN` e `OPENAI_API_KEY` se presenti. Non riceve credenziali Microsoft, Clerk, sessione o database; nessuna credenziale è scritta nei log, nel file di configurazione o nel browser.
- NEXTFORM conserva il modello per utente nel database, non in una variabile d'ambiente. Il runner non lo copia nel Gateway: provider e modello OpenClaw devono essere configurati separatamente. Se `OPENAI_API_KEY` è presente nell'ambiente server, può essere ereditata dal Gateway senza esporla al client; la presenza del Secret non è stata verificata.
- L'API usa `http://127.0.0.1:18789` solo quando il launcher imposta `OPENCLAW_GATEWAY_LOCAL_MODE=1`. Senza quel flag, l'API continua ad accettare soltanto un gateway esterno HTTPS.
- Il token è passato al processo Gateway tramite `OPENCLAW_GATEWAY_TOKEN` e resta lato server. Non è scritto nel file di configurazione, nel database o nei log del launcher.
- Se il Gateway termina per un errore recuperabile, il launcher lo riavvia con backoff limitato. Un eseguibile mancante o una configurazione OpenClaw non valida non genera un ciclo di riavvii. L'API resta avviabile e Connessioni mostra lo stato non raggiungibile/configurazione mancante.
- Il runner risolve il CLI dalla dipendenza locale fissata; non dipende da un eseguibile globale nel `PATH`.

## Prerequisiti esterni

1. Scegliere una **Reserved VM** nell'interfaccia Publishing di Replit. Replit documenta la Reserved VM come macchina always-on; è disponibile sui piani a pagamento. Non è stata selezionata o attivata in questa modifica.
2. Aggiungere `OPENCLAW_GATEWAY_TOKEN` ai Secrets dell'ambiente di produzione tramite l'interfaccia Replit. Non inserire il valore in chat o nei file.
3. Configurare provider e modello dentro OpenClaw. La chiave OpenAI server-side, se già presente, è passata al Gateway ma la selezione modello per utente di NEXTFORM non viene importata automaticamente.
4. Nel Publishing selezionare **Reserved VM**. La configurazione production dell'API Server è già preparata nel suo `artifact.toml`: build `pnpm --filter @workspace/api-server run build` e run `node --enable-source-maps artifacts/api-server/scripts/run-reserved-vm.mjs`. Mappare solo la porta dell'API (`PORT`); non esporre la porta loopback del Gateway.

Il file `openclaw.reserved-vm.json` imposta `gateway.mode=local`, bind loopback, porta 18789 e autenticazione token senza includere credenziali.
La UI Replit deve essere impostata dall'utente: il progetto attualmente seleziona Autoscale in `.replit`. La Web artifact resta statica e separata; il runner avvia API+Gateway, non un secondo server web.

Il controllo statico, senza avviare servizi e senza leggere il token, si esegue con `pnpm --filter @workspace/api-server run check:reserved-vm`. Verifica che il CLI locale, la build API e la configurazione loopback siano disponibili.

## Verifica

Aprire Connessioni e usare **Verifica Gateway**. La risposta distingue la modalità locale loopback da quella HTTPS esterna e mostra stato, timestamp ed eventuale codice sanitizzato. Il test di salute è su richiesta: il supervisore riavvia il processo, ma non esegue chiamate o chat di prova.

Per un Gateway ospitato separatamente si mantiene il percorso esistente: `OPENCLAW_GATEWAY_URL` HTTPS e `OPENCLAW_GATEWAY_TOKEN` in Secrets server-side. Nessun URL locale o tunnel viene creato dal progetto.
