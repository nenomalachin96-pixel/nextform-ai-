# Verifica locale OpenClaw — 2026-11-14, 12:27 UTC

## Perimetro e codice

Verifica indipendente sul progetto principale, senza ricreare o integrare il task isolato #109. Diagnostico già integrato da `9f3f218`; HEAD osservato al termine dei controlli: `4573eda`. Nessuna modifica al prodotto o riavvio durante questa verifica.

## Prove offline

`pnpm run test:openclaw`: PASS.

- Runner: autorizzazione esplicita del diagnostico, sole GET loopback, timeout limitato, nessun completamento, token escluso dal resoconto.
- Catalogo con credenziale fittizia rifiutata: autenticazione non confermata, `OPENCLAW_AUTH_FAILED`, anche con health 200.
- Client applicazione: alias `openclaw/default`, autenticazione interna, scadenza controllata a 60 secondi e sanitizzazione errori.
- Un primo comando `pnpm exec tsx ...` dalla radice non è partito perché `tsx` non è disponibile in quel package. È stato usato con successo lo script già configurato `test:openclaw`, senza installazioni.

## Prova locale reale, non generativa

Identificato il processo API figlio del runner tramite `/proc`. Recuperato esclusivamente in memoria il token Gateway già presente nell'ambiente del figlio; nessun valore, hash o header stampato o salvato.

Invocato il helper esistente `verifyOpenClawReadOnly`:

| Controllo | Esito |
| --- | --- |
| Raggiungibilità loopback e `/health` | PASS, HTTP 200. Il health non dimostra da solo autenticazione. |
| `/v1/models` con token del processo API | PASS, HTTP 200 con catalogo valido; autenticazione Gateway confermata secondo il contratto dell'endpoint ispezionato. |
| Alias esposti | `openclaw`, `openclaw/default`, `openclaw/main` |
| Modello configurato dal diagnostico | `openai/gpt-6-luna`; non esposto come ID provider dal catalogo ricevuto. |
| Modello effettivamente caricato / inferenza | NON VERIFICATO: nessuna generazione effettuata. |
| Worker esterni sviluppo | Disabilitati: `NODE_ENV=development`, nessuno dei due opt-in Outlook/webhook uguale a `1`, nell'ambiente API attivo. |

Nessun riavvio, richiesta Microsoft/webhook/provider, modifica Secret o dati. Workflows web/API riportati running dall'ambiente. Il controllo non è una prova di raggiungibilità pubblica né della produzione.

## Autorizzazione monouso della richiesta READY

Prompt autorizzato: `Reply with exactly the word READY`; massimo 16 token output, nessun tool, nessun retry/fallback.

**NON TENTATA DA QUESTA SESSIONE.** L'aggiornamento corrente segnala #111 IN_PROGRESS; non è disponibile qui una prova autorevole dell'assenza di un'esecuzione concorrente o già avvenuta della medesima autorizzazione. Pertanto il vincolo anti-duplicazione dell'utente impedisce la chiamata.

Lo stato di consumo globale è **sconosciuto**, non “disponibile” e non “consumato”. Il registro adiacente deve impedire a successivi “continua” di presumere una nuova autorizzazione. Prima di qualsiasi tentativo occorre riconciliare l'esito/attività dell'esecuzione esistente e avere un unico esecutore; non basta constatare che questa sessione non abbia inviato il prompt.

Risposta, modello della risposta, token e costo provider: non disponibili.
