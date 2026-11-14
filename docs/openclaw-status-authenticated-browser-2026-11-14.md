# #112 — smoke browser autenticata IT/ES

## Risultato

Completata sul prodotto del main `095dbc6` con Chromium headless reale,
API e Vite di test, account sintetico creato tramite setup/login dell'app,
PostgreSQL e storage privato temporanei. Non è un rendering statico o una
risposta HTTP dell'endpoint login scambiata per pannello verificato.

Il browser attraversa la route reale `/connections` dopo login; il backend
esegue il controller protetto e l'adapter OpenClaw reali. Solo il trasporto
verso il Gateway è simulato nel processo API, prima di DNS/socket:
nessun Gateway reale, provider o modello viene avviato o chiamato.

| Scenario | Italiano | Spagnolo | Refresh e navigazione |
|---|---|---|---|
| Health e catalogo riusciti, token accettato | PASS | PASS | PASS |
| Health raggiungibile, catalogo 401 | PASS | PASS | PASS |
| Trasporto non raggiungibile | PASS | PASS | PASS |
| Timeout simulato | PASS | PASS | PASS |

In tutti gli scenari:
- autenticazione e raggiungibilità hanno etichette distinte;
- la disponibilità del modello resta non verificata;
- solo in caso di catalogo riuscito compare `openclaw/default`;
- lingua salvata e mantenuta dopo ricarica;
- navigazione effettiva sidebar → Panoramica → Connessioni coerente;
- nessun testo che dichiari il modello operativo;
- nessun errore JavaScript non gestito.

Il timeout è simulato dal trasporto con `TimeoutError`: questa prova non
misura il tempo di risposta del Gateway reale e non riproduce lo stallo
storico del modello.

## Isolamento e barriera alle richieste

Comando riproducibile (nessun ambiente/Secret reale ereditato):

```sh
env -i PATH="$PATH" HOME=/tmp NEXTFORM_OPENCLAW_STATUS_ONLY=1 \
  pnpm --filter @workspace/scripts exec tsx src/quickActionsSmoke.ts
```

- Harness autenticato esistente, in modalità mirata: non esegue le suite
  generali già PASS, né controlli chat o smoke generativi.
- Database in cluster separato, porte effimere, storage sotto il root
  temporaneo creato da mkdtemp; credenziali/sessioni esclusivamente sintetiche.
- API avviata direttamente in NODE_ENV=test, non tramite runner Gateway.
- Ogni fetch del backend intercettato: ammessi soltanto GET `/health` e
  `/v1/models` sull'origin fittizia. Nessun fallback alla fetch nativa.
- Trace contiene solo scenario, metodo e path; verifica token fittizio
  sull'header senza registrarlo.
- Browser ammette soltanto l'origin Vite di test, service worker disabilitati.
  Asserzione finale: nessun tentativo verso altre origini.
- Solo nella configurazione e2e di questa modalità viene rimosso l'import
  decorativo Google Fonts prima che il CSS raggiunga il browser.
  CSS e configurazione di produzione rimangono invariati.
- Trace finale: esclusivamente GET health/catalogo; zero completions e
  zero fallback di rete esterna.

## Correzioni della fixture, non del prodotto

Il primo tentativo ha rilevato un selettore ambiguo: due link alla Panoramica
(logo e voce menu). Corretto usando il test ID esatto della voce sidebar.

Un successivo tentativo ha superato tutti gli otto scenari ma fallito
l'asserzione zero-external per l'import Google Fonts già presente nel CSS.
Le richieste sono state bloccate dal browser prima dell'invio. Aggiunto
il filtro decorativo nella sola fixture e2e; asserzione non indebolita.

La smoke finale sul contenuto consolidato è PASS anche per cleanup.
I typecheck scripts e frontend sono PASS. Nessuna modifica al prodotto,
quindi build generale e suite completa OpenClaw già PASS non ripetute.

## Cleanup e servizi principali

PASS: processi API/Vite propri terminati; pg_ctl ha fermato con esito zero
il solo cluster temporaneo. Prima della rimozione verificati parent e
prefisso del root mkdtemp; dopo la rimozione verificata la sua assenza.
La verifica finale non trova directory `nextform-quick-actions-e2e-*`
residue. Nessuna pulizia di database/storage reali.

Workflow principali non riavviati o riconfigurati. Nessun Secret,
consenso, agente o dato reale modificato. Registri READY invariati:
consensi 1 e 2 consumati e non riutilizzabili. #94 e gli altri stati Board
non modificati. Nessuna pubblicazione o nuovo servizio persistente.

## Limiti

Questa è una smoke browser autenticata dell'app con Gateway simulato.
Non certifica il modello reale, la ricezione provider, la causa del timeout
storico né il risultato live della #116. Nessuna nuova richiesta live è
autorizzata o necessaria per ripetere questa fixture.
