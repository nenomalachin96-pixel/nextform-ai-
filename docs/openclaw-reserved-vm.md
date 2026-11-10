# OpenClaw Gateway su Reserved VM

Questa configurazione è opzionale e non cambia l'avvio di sviluppo. Il Gateway non viene avviato automaticamente da questo progetto finché non si seleziona il comando dedicato nella configurazione della pubblicazione.

## Architettura preparata

- Il processo API e il Gateway possono essere avviati insieme nella stessa Reserved VM.
- Il Gateway è lanciato in foreground su `127.0.0.1:18789`; la porta 18789 non deve essere mappata o esposta pubblicamente.
- Il runner conserva `PORT`, `BASE_PATH` e le altre impostazioni API già fornite dall'ambiente, aggiungendo solo le impostazioni non segrete necessarie alla modalità loopback.
- L'API usa `http://127.0.0.1:18789` solo quando il launcher imposta `OPENCLAW_GATEWAY_LOCAL_MODE=1`. Senza quel flag, l'API continua ad accettare soltanto un gateway esterno HTTPS.
- Il token è passato al processo Gateway tramite `OPENCLAW_GATEWAY_TOKEN` e resta lato server. Non è scritto nel file di configurazione, nel database o nei log del launcher.
- Se il Gateway termina per un errore recuperabile, il launcher lo riavvia con backoff limitato. Un eseguibile mancante o una configurazione OpenClaw non valida non genera un ciclo di riavvii. L'API resta avviabile e Connessioni mostra lo stato non raggiungibile/configurazione mancante.
- Il Gateway non è una dipendenza installata del workspace: non esiste un eseguibile `openclaw` disponibile né una versione fissata nel lockfile. Non lo installo automaticamente senza una fonte/versione approvata: si tratta di un eseguibile esterno con impatto sulla supply chain e sul runtime. Il runner si ferma in modo leggibile se manca.

## Prerequisiti esterni

1. Scegliere una **Reserved VM** nell'interfaccia Publishing di Replit. Replit documenta la Reserved VM come macchina always-on; è disponibile sui piani a pagamento. Non è stata selezionata o attivata in questa modifica.
2. Scegliere e installare nel runtime della VM una versione esplicita del comando ufficiale `openclaw`, verificandone provenienza e compatibilità. Nessuna versione è attualmente installata o approvata in questo progetto.
3. Aggiungere `OPENCLAW_GATEWAY_TOKEN` ai Secrets dell'ambiente di produzione tramite l'interfaccia Replit. Non inserire il valore in chat o nei file.
4. Nel Publishing selezionare **Reserved VM**. La configurazione production dell'API Server è già preparata nel suo `artifact.toml`: build `pnpm --filter @workspace/api-server run build` e run `node --enable-source-maps artifacts/api-server/scripts/run-reserved-vm.mjs`. Mappare solo la porta dell'API (`PORT`); non esporre la porta loopback del Gateway.
5. Configurare provider e modello dentro OpenClaw. Il launcher non crea provider né chiavi di modello.

Il file `openclaw.reserved-vm.json` imposta `gateway.mode=local`, bind loopback, porta 18789 e autenticazione token senza includere credenziali.
La UI Replit deve essere impostata dall'utente: il progetto attualmente seleziona Autoscale in `.replit`. La Web artifact resta statica e separata; il runner avvia API+Gateway, non un secondo server web.

Il controllo statico, senza avviare servizi e senza leggere il token, si esegue con `pnpm --filter @workspace/api-server run check:reserved-vm`. Restituisce un blocco esplicito se il CLI non è installato.

## Verifica

Aprire Connessioni e usare **Verifica Gateway**. La risposta distingue la modalità locale loopback da quella HTTPS esterna e mostra stato, timestamp ed eventuale codice sanitizzato. Il test di salute è su richiesta: il supervisore riavvia il processo, ma non esegue chiamate o chat di prova.

Per un Gateway ospitato separatamente si mantiene il percorso esistente: `OPENCLAW_GATEWAY_URL` HTTPS e `OPENCLAW_GATEWAY_TOKEN` in Secrets server-side. Nessun URL locale o tunnel viene creato dal progetto.
