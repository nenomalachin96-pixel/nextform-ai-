# READY-CONSENT-2-20261114 — singolo tentativo reale sul main

## Consenso e protezione

Nuovo consenso esplicito riferito dall'utente alla domanda `call_f5a410c3f778417eaf32eca4d3a49f77`. Registro separato: `docs/openclaw-ready-consent-2-20261114.json`.

Prima dell'esecuzione non è stato trovato un registro o risultato preesistente per questa identità nel main accessibile. Usata la barriera atomica già presente da `4e13ef1`: lock esclusivo e consumo su disco prima del fetch. Nessun task creato, nessun esecutore isolato avviato.

Il registro della precedente autorizzazione (#111) è rimasto byte per byte invariato e consumato.

## Prerequisiti locali

Processo API identificato come figlio del runner; token Gateway già presente usato soltanto in memoria, senza output, hash o file.

- Development; flag operativo live non abilitato.
- Worker Outlook e webhook disabilitati.
- Helper esistente non generativo: health 200 e catalogo autenticato 200.
- Alias esposti: `openclaw`, `openclaw/default`, `openclaw/main`.
- Configurazione Gateway: modello predefinito `openai/gpt-6-luna`, loopback, tutti gli strumenti negati. Questo è un dato di configurazione, non un modello di risposta verificato.

## Unica richiesta reale

- Consenso consumato: **2026-11-14 13:17:08.045 UTC**, prima dell'invio.
- Invio osservato: **13:17:08.145 UTC**.
- Un solo POST a `http://127.0.0.1:18789/v1/chat/completions`, alias `openclaw/default`.
- Un solo messaggio: `Reply with exactly the word READY` (senza punto).
- `max_tokens: 16`, `stream: false`; nessun dato CRM, tool, funzione o azione nel payload.
- Nessun retry/fallback client, nessun diagnostico aggiuntivo che generi completamenti.

**Esito:** `OPENCLAW_TIMEOUT`, circa 20 secondi, terminato alle **13:17:28.176 UTC**. Nessuna risposta HTTP ricevuta dal client prima del timeout; nessun testo ricevuto.

Accettazione/elaborazione remota: **sconosciuta**. L'aborto del client non prova che il Gateway/provider non abbia elaborato o possa smettere di elaborare la richiesta. Non è consentito un nuovo invio.

Risposta esatta, modello riportato dalla risposta, token e costo: **non disponibili**. Non si inferisce costo zero.

## Stato finale e conservazione

Registro del consenso 2: **consumed / uncertain**, non riutilizzabile. Risultato depurato: `docs/openclaw-ready-consent-2-20261114-result.json`. Nessun flag ambiente live è stato attivato, quindi nessun consenso operativo resta abilitato. Nessuna modifica a Secret, configurazione Gateway, agente o dato CRM; nessun riavvio o pubblicazione.

Non sono state ripetute suite già PASS: nessun codice applicativo è stato cambiato. L'esito reale fallito è distinto dai precedenti test mock e dai PASS health/catalogo.
