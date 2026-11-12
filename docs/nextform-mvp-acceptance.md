# Accettazione interna MVP NEXTFORM

**Data della verifica:** 12 novembre 2026  
**Esito:** PASS per i flussi locali isolati; provider esterni e produzione NON VERIFICATI.

Questa verifica riguarda il codice e i flussi locali eseguiti in questo workspace. Test con fixture, callback OAuth simulate e account temporanei non dimostrano che un provider o la produzione siano collegati.

## Ambiente effettivamente verificato

- Node.js 24.22.1, pnpm 10.26.1 e TypeScript 5.9.3.
- Chromium 155.0.8059.79 per la suite browser.
- Build Vite degli artifact del workspace completata; typecheck incluso nella build completato.
- Smoke autenticato eseguito sull'autenticazione interna dell'app con un account temporaneo, un cluster PostgreSQL locale usa-e-getta e storage privato temporaneo. Il test elimina questi dati al termine.
- Le verifiche non hanno usato un account Microsoft, Meta, Google o OpenAI reale né hanno validato produzione.

## Checklist ripetibile

| Flusso | Esito | Evidenza locale |
| --- | --- | --- |
| Accesso e sessione | PASS | Setup e login browser; API private rifiutano richieste senza sessione; logout e sessione scaduta riportano al login. |
| Persistenza e isolamento | PASS | Preferenza lingua e dati CRM persistono dopo navigazione/ricarica; controlli di separazione tra account e protezione dei dati reali superati. |
| Opportunità | PASS | Creazione, modifica, ricerca, collegamento al cliente, cambio fase e ricaricamento verificati con dati temporanei. |
| Attività | PASS | Creazione, modifica, retry dopo errore, deduplicazione, timeline, annullamento ed eliminazione confermata verificati. |
| Documenti, fatture e contratti | PASS | Caricamento, metadati, filtri, collegamenti CRM, anteprima/download privati, eliminazione e persistenza verificati per archivio invoice/contract. L'archivio non emette fatture, gestisce pagamenti o firma contratti. |
| UX essenziale | PASS | 16 route autenticate verificate su desktop/mobile; azioni rapide, validazione, focus tastiera, feedback di errore e preferenza italiano/spagnolo verificati. |
| Outlook Email | PASS locale / NON VERIFICATO live | UI di stato disconnesso e prerequisiti, anteprima e conferma esplicita; test locale del trasporto Graph read-only, classificazione, cursori e retry limitato. Nessuna mailbox reale sincronizzata. |
| Outlook Calendar | PASS con fixture / NON VERIFICATO live | Test locali di scope, stato, anteprima, conferma separata e recupero dell'operazione; nessun evento reale creato. |
| WhatsApp | BLOCCATO da prerequisiti | Lo stato e i limiti sono esposti senza abilitare la ricezione: servono configurazione OAuth, webhook HTTPS pubblico con firma verificata, associazione verificata del numero WhatsApp Business e revisione/permessi Meta. Invio non attivato. |
| Instagram e TikTok | BLOCCATI per ricezione messaggi | Le connessioni profilo non equivalgono alla ricezione Inbox. I receiver di messaggi non sono implementati; TikTok è limitato al profilo finché non sono approvati permessi Business per i messaggi. |
| Lead dal sito | PASS locale / NON ATTIVO esternamente | I test verificano che una nuova fonte parta disattivata e richieda origine HTTPS, verifica dominio, revisione privacy e installazione del segreto di firma; firma, consenso, replay, deduplicazione, limiti e revoca sono verificati solo localmente. |

I test di stato provider e di OAuth usano risposte simulate: attestano il comportamento dell'interfaccia e delle regole locali, non lo stato corrente di un account collegato.

## Comandi ed esiti

- `PORT=22092 BASE_PATH=/ pnpm run build` — **PASS**, inclusi typecheck e build dei pacchetti.
- `pnpm test:e2e:quick-actions` — **PASS**, inclusi test CRM/agent, UX, acquisizione, lead del sito, provider con fixture e smoke browser autenticato.
- `pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/tests/outlook-email-sync.test.ts` — **PASS**, classificazione locale e trasporto Graph read-only.
- Il primo avvio combinato è arrivato al limite di 300 secondi dello strumento durante i test; la build era già terminata e la successiva esecuzione completa della suite test è terminata con codice 0. Non è stata rilevata una failure di test.
- La build ha riportato avvisi non bloccanti di sourcemap Vite; il comando è terminato correttamente.

## Non eseguiti e prerequisiti esterni

- **NOT RUN:** `test:openai:live`; nessuna richiesta reale al provider OpenAI.
- **NOT RUN:** `test:osm:live`; nessuna ricerca live OpenStreetMap.
- **NOT RUN:** OAuth o chiamate live a Microsoft, Meta, Google, Instagram o TikTok.
- **NOT RUN:** prova con dominio/modulo web reale, pubblicazione o verifica di produzione.

Per una verifica live futura servono autorizzazioni specifiche e account/domini di test approvati. I valori dei segreti devono restare nei Secrets e non vanno inseriti nel report o nel browser.

## Ripetizione

Eseguire dalla radice del workspace:

```sh
PORT=22092 BASE_PATH=/ pnpm run build && pnpm test:e2e:quick-actions
pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/tests/outlook-email-sync.test.ts
```

La suite browser crea il proprio database e storage temporanei e usa fixture per i provider esterni. Non esegue pubblicazioni, invii di messaggi o chiamate live opt-in.
