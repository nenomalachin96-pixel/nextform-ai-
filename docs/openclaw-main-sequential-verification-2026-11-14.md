# OpenClaw — verifica seriale nel main, 14 novembre 2026

## Ambito e coordinamento

Partenza: main `4ac20f0`, workspace pulito. Il Board esponeva #113, #112
e #116 accettate ma bloccate dal limite di concorrenza; nessuna di queste
risultava in esecuzione o integrazione. L'unico elemento attivo esposto era
#94, in attesa di input: lasciato completamente invariato.
Il connettore non espone proprietà dei lock né assegnazione al main delle
task isolate in attesa. L'utente ha quindi autorizzato esplicitamente questo
lavoro seriale sul main, senza task nuovi o cambi di stato Board.

## #113 — criteri completati con fixture

`artifacts/api-server/tests/openclaw-runner-diagnostics.test.mjs` avvia una
copia del runner effettivo, con API e CLI fittizie, HOME temporanea e
ambiente minimo costruito esplicitamente. Non eredita credenziali,
NODE_OPTIONS, flag live o variabili di servizi reali.
L'unica sostituzione nel codice copiato è la costante della porta: la
dichiarazione originale è verificata prima della sostituzione, poi punta
alla porta effimera del server HTTP su 127.0.0.1. Anche la configurazione
temporanea usa quella porta. Runner e helper restano quelli del progetto.

PASS:
- nessuna richiesta diagnostica all'avvio;
- SIGUSR1 senza consenso: zero richieste, anche con trigger ripetuto;
- consenso catalogo: solo GET `/health` e `/v1/models`, con token fittizio;
- trigger durante un controllo: ignorato come già in esecuzione;
- trigger successivo: nuovo controllo esclusivamente in lettura;
- catalogo 401: rifiuto autenticazione, senza successo inventato;
- SIGTERM: processo chiuso e nessuna ulteriore richiesta;
- token fittizio assente da stdout e stderr;
- mai richiesto `/v1/chat/completions`.

Non emerso un difetto del runner che richieda una correzione di prodotto.
Risorse fixture rimosse in finally; nessun processo OpenClaw reale avviato
dal test.

## #112 — API e interfaccia completate

Il contratto OpenAPI e i client/schema generati ora distinguono:
- raggiungibilità health (`status`);
- autenticazione (`verified`, `rejected`, `not_verified`);
- alias esposto dal catalogo, solo l'alias noto `openclaw/default`;
- disponibilità del modello sempre `not_verified` nel percorso read-only.

Il controllo autenticato dell'app resta dietro la protezione di sessione
esistente. Dopo health riuscito, esegue soltanto GET catalogo con Bearer
server-side; non invia completamenti. Health raggiungibile con token
rifiutato resta raggiungibile ma con autenticazione rifiutata. Errori di
catalogo, JSON malformato e mancata configurazione non diventano PASS.
Nessun corpo upstream, ID arbitrario o token entra nel risultato.

Connessioni mostra in IT/ES autenticazione, alias e risposta del modello
separati. Corretto anche il riepilogo che prima descriveva come non
configurato qualsiasi Gateway non raggiungibile.

PASS:
- test adapter con fetch mock: salute, catalogo, 401, contenuto malformato,
  rete fallita e configurazione assente; soltanto GET, nessuna fuga contenuti;
- rendering del componente reale in entrambe le lingue e tutti gli stati;
- stato assente trattato come non verificato, mai modello operativo.

Limite: test UI mediante rendering React offline, non login/browser
autenticato. La cattura reale `/connections` ha mostrato correttamente la
pagina di accesso, non il pannello protetto. Nessuna credenziale reale usata.

Questo limite è stato successivamente chiuso con smoke browser autenticata
su account/database temporanei e Gateway simulato: vedere
`docs/openclaw-status-authenticated-browser-2026-11-14.md`.
Non cambia i limiti del modello reale riportati sotto.

## #116 — verifica offline, limite live esplicito

Aggiunta prova del supervisore come processo: CLI fittizia termina al primo
avvio, il runner registra arresto/riavvio con backoff di 1000 ms e la riavvia
senza fermare l'API fittizia. Verificato l'intervallo osservato, oltre al valore
configurato. Configurazione loopback, autenticazione token ed endpoint chat
esplicito restano coperti dai test preflight esistenti.

Nessun difetto attuale di avvio/trasporto/configurazione riprodotto offline.
Nessuna modifica speculativa al runner, al modello, al timeout o al runtime.
Il tentativo storico #111 irraggiungibile e il successivo timeout non
consentono di attribuire una causa comune. La ricezione nel Gateway e
l'inoltro al provider restano non osservabili dai metadati disponibili.
Non è dimostrato che il problema live sia risolto; la #116 non è certificata
completa nei suoi criteri live. Non eseguita una nuova richiesta Gateway.

## Controlli finali e servizi

- `pnpm run test:openclaw`: PASS, inclusi runner, preflight, guardia persistente,
  diagnostica trasporto, adapter, stato health e rendering IT/ES.
  Le righe di log `kind: live_check` prodotte dalla suite sono fixture con
  trasporto simulato, NON chiamate reali.
- Typecheck completo, incluso nel comando root build: PASS.
- Ultimo caso aggiunto: health 403 deve indicare autenticazione rifiutata,
  non soltanto non verificata. Test health, typecheck e build API rieseguiti
  dopo questa correzione: PASS; gli altri contenuti già verificati invariati.
- Build ricorsiva di tutti i package: PASS con `PORT=22092 BASE_PATH=/`.
  Primo tentativo senza PORT fermato dalla configurazione del sandbox;
  nessuna modifica alla configurazione per aggirare quel requisito.
- `git diff --check`: PASS.
- Registri dei due consensi: nessuna modifica; entrambi consumati/bloccati.
- Riavviato soltanto il workflow API (due caricamenti, l'ultimo dopo il caso
  health 403) per caricare il codice modificato;
  avvio web non alterato, entrambi running (8080 e 22092).
- Avvisi di startup confermano webhook worker e sync Outlook disabilitati.
  Flag di opt-in sviluppo e flag live assenti.
- GET localhost frontend `/`: 200; `/api/healthz`: 200;
  `/api/settings` anonimo: 401. Nessun contenuto utente letto.

Nessun modello/provider reale, Graph, webhook esterno, installazione,
pubblicazione, modifica Secret, dato o agente reale. Nessuna sonda namespace
o mount ripetuta. Nessun nuovo consenso e nessun reset/retry/fallback.
Il commit che contiene questo verbale integra il lavoro nel main, non
costituisce una promozione automatica degli elementi del Board.
