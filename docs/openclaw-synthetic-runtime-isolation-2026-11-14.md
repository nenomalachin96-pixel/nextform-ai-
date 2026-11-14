# Runtime OpenClaw sintetico — verifica prerequisiti, 14 novembre 2026

## Esito

**BLOCCATO prima dell'avvio runtime.** Nessun test HTTP completions del vero
runtime eseguito; nessun provider finto avviato e nessun socket aperto dalla
procedura. Non è possibile concludere se lo stallo sia riproducibile.

## Prove effettivamente raccolte

1. Con ambiente figlio minimo `PATH=/usr/bin:/bin`, esecuzione:

   `unshare --user --net --mount --pid --fork --propagation unchanged -- python3 -I -c <sonda>`

   Exit code **0**. La sonda legge esclusivamente i link `/proc/self/ns/{user,net,mnt,pid}`.
   Il confronto padre/figlio ha dato namespace distinti:

   | Namespace | Padre | Figlio |
   | --- | --- | --- |
   | user | 4026532603 | 4026532807 |
   | net | 4026532692 | 4026532810 |
   | mnt | 4026532604 | 4026532808 |
   | pid | 4026532690 | 4026532809 |

2. In un nuovo figlio con gli stessi namespace, tentativo di rendere privata
   la propagazione mount, PRIMA di montare una root temporanea:

   `mount(NULL, "/", NULL, MS_REC | MS_PRIVATE, NULL)`

   **Negato: errno 1, `Operation not permitted`; processo figlio exit 10.**
   La chiamata era nel namespace figlio, non nel mount namespace host.
   La causa esatta del diniego (capability, filtro o altra policy) non è
   determinata da questo errno; non sono state modificate policy né tentate
   rimappature UID/root o strade alternative.

3. Il fail-fast ha impedito le operazioni successive: mount tmpfs, chroot,
   bind di componenti runtime, avvio di qualsiasi servizio o agente.
   La sola directory host creata da questa sonda, con prefisso
   `nextform-openclaw-confinement-`, è stata rimossa dopo uscita del figlio
   e verifica dei confini. Nessuna directory utente è stata usata per cleanup.

## Matrice di verifica

- **PASS:** creazione namespace effettivamente distinti, non soltanto exit 0.
- **FAIL/bloccato:** prerequisito mount privato con i privilegi attuali.
- **NON VERIFICATO:** root confinata con componenti in sola lettura.
- **NON VERIFICATO:** loopback operativo isolato e assenza di vie di uscita.
  La sola identità diversa del namespace rete non è trattata come prova completa.
- **NON ESEGUITO:** contatto con Gateway/app utente, test di connessione esterna,
  avvio Gateway/finto provider, prima richiesta cold e successiva warm.
- **NON DETERMINABILE:** durata inizializzazione nativa e riproducibilità timeout.

## Riproducibilità e limiti

`scripts/openclaw-isolation-capability-probe.py` conserva la procedura minima,
con controllo namespace nello stesso figlio prima del mount, ambiente minimo,
termine al primo diniego e cleanup per identità. Il codice è stato controllato
sintatticamente senza creare bytecode; la versione consolidata non è stata
rieseguita per evitare di ripetere il diniego. Le prove qui riportate derivano
dai due comandi diagnostici già eseguiti, non da un successivo test runtime.

Esecuzione eventuale: `python3 -I scripts/openclaw-isolation-capability-probe.py`.
Anche un futuro exit 0 di questo script NON certifica una sandbox completa:
esso non configura né verifica l'intero confinamento runtime/rete.

Il requisito mancante è un meccanismo filesystem confinato dimostrabilmente
utilizzabile con i vincoli autorizzati; resta poi da dimostrare l'intera barriera
rete prima di avviare il runtime. Nessuna richiesta di installazione, elevazione
privilegi o modifica policy è implicita in questo verbale.

Nessun componente dell'app principale modificato, nessun riavvio, Secret,
consenso o dato/agente reale letto/modificato, nessun prompt/provider/Graph/webhook
o traffico esterno e nessuna pubblicazione. I consensi reali 1 e 2 rimangono
consumati: questo test sintetico non li riapre e non li usa.

Controllo finale dello stato gestito, senza richieste HTTP: workflow API
`running` su 8080 e web `running` su 22092. Gli opt-in di sviluppo per worker
webhook, sync Outlook e prova live risultano assenti. Nessun workflow riavviato.
Build/typecheck applicativi non ripetuti: modificati soltanto questo verbale,
memoria e uno script diagnostico non collegato all'avvio dell'app.
