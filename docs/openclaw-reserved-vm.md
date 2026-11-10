# OpenClaw Gateway su Reserved VM

Questa configurazione è opzionale e non cambia l'avvio di sviluppo. Il Gateway non viene avviato automaticamente da questo progetto finché non si seleziona il comando dedicato nella configurazione della pubblicazione.

## Architettura preparata

- Il processo API e il Gateway possono essere avviati insieme nella stessa Reserved VM.
- Il Gateway è lanciato in foreground su `127.0.0.1:18789`; la porta 18789 non deve essere mappata o esposta pubblicamente.
- L'API usa `http://127.0.0.1:18789` solo quando il launcher imposta `OPENCLAW_GATEWAY_LOCAL_MODE=1`. Senza quel flag, l'API continua ad accettare soltanto un gateway esterno HTTPS.
- Il token è passato al processo Gateway tramite `OPENCLAW_GATEWAY_TOKEN` e resta lato server. Non è scritto nel file di configurazione, nel database o nei log del launcher.
- Se il Gateway termina per un errore recuperabile, il launcher lo riavvia con backoff limitato. Un eseguibile mancante o una configurazione OpenClaw non valida non genera un ciclo di riavvii. L'API resta avviabile e Connessioni mostra lo stato non raggiungibile/configurazione mancante.

## Prerequisiti esterni

1. Scegliere una **Reserved VM** nell'interfaccia Publishing di Replit. Replit documenta la Reserved VM come macchina always-on; è disponibile sui piani a pagamento. Non è stata selezionata o attivata in questa modifica.
2. Rendere disponibile il comando ufficiale `openclaw` nel runtime della VM. Non è una dipendenza installata da questo progetto.
3. Aggiungere `OPENCLAW_GATEWAY_TOKEN` ai Secrets dell'ambiente di produzione tramite l'interfaccia Replit. Non inserire il valore in chat o nei file.
4. Nel Publishing dell'API Server impostare:
   - **Build command:** `pnpm --filter @workspace/api-server run build`
   - **Run command:** `pnpm --filter @workspace/api-server run start:reserved-vm`
   - Mappare solo la porta dell'API (`PORT`); non esporre la porta loopback del Gateway.
5. Configurare il provider/modello che OpenClaw deve usare. Il launcher non crea provider né chiavi di modello.

Il file `openclaw.reserved-vm.json` imposta `gateway.mode=local`, bind loopback, porta 18789 e autenticazione token senza includere credenziali.

## Verifica

Aprire Connessioni e usare **Verifica Gateway**. La risposta distingue la modalità locale loopback da quella HTTPS esterna e mostra stato, timestamp ed eventuale codice sanitizzato. Il test di salute è su richiesta: il supervisore riavvia il processo, ma non esegue chiamate o chat di prova.

Per un Gateway ospitato separatamente si mantiene il percorso esistente: `OPENCLAW_GATEWAY_URL` HTTPS e `OPENCLAW_GATEWAY_TOKEN` in Secrets server-side. Nessun URL locale o tunnel viene creato dal progetto.
