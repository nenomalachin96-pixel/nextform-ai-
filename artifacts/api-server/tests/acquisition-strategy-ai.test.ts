import assert from "node:assert/strict";
import {
  buildAcquisitionMessages,
  parseAcquisitionAnalysis,
  parseAcquisitionOffers,
} from "../src/lib/acquisitionStrategyAi";

const analysisPayload = {
  language: "it",
  opportunityPotential: "medium",
  summary: "Possibile area da verificare con colloqui commerciali.",
  commonProblems: ["Ipotesi: risposta lenta ai lead."],
  commercialSignals: ["Da verificare: richieste senza follow-up."],
  hypotheses: ["Ipotesi: automazione del primo contatto può ridurre il tempo manuale."],
};
const analysis = parseAcquisitionAnalysis(analysisPayload, "it");
assert.equal(analysis.opportunityPotential, "medium");
assert.throws(() => parseAcquisitionAnalysis({
  ...analysisPayload,
  marketVolume: 42000,
}, "it"), "analisi senza numeri di mercato non richiesti");
assert.throws(() => parseAcquisitionAnalysis({ ...analysisPayload, language: "es" }, "it"), /AI_OUTPUT_LANGUAGE_INVALID/);

const messages = buildAcquisitionMessages("analysis", {
  niche: "Studi dentistici",
  problems: ["lead_attention", "follow_ups"],
  customProblem: "",
  language: "it",
});
assert.match(messages[0]!.content, /Non navigare/);
assert.match(messages[1]!.content, /Studi dentistici/);
assert.match(messages[1]!.content, /promemoria commerciali manuali/);
assert.doesNotMatch(messages[1]!.content, /follow_ups|lead_attention/);

const spanishMessages = buildAcquisitionMessages("analysis", {
  niche: "Clínicas dentales",
  problems: ["lead_attention", "follow_ups"],
  customProblem: "",
  language: "es",
});
assert.match(spanishMessages[0]!.content, /español natural de España/);
assert.match(spanishMessages[1]!.content, /seguimientos comerciales manuales/);
assert.doesNotMatch(spanishMessages[1]!.content, /follow_ups|lead_attention/);

const offer = {
  title: "Qualifica richieste con IA",
  problem: "Le richieste restano senza risposta.",
  solution: "Un assistente prepara una sintesi e una bozza di follow-up.",
  expectedResult: "Può aiutare a ridurre il lavoro manuale di triage.",
  deliverables: ["Mappatura del flusso", "Configurazione assistente"],
  setupPrice: 900,
  recurringPrice: 180,
};
assert.equal(parseAcquisitionOffers({ language: "it", offers: [offer, { ...offer, title: "Promemoria assistito" }] }, 2, "it").length, 2);
assert.throws(() => parseAcquisitionOffers({ language: "it", offers: [offer, offer] }, 3, "it"), "numero offerte richiesto");
assert.throws(() => parseAcquisitionOffers({
  language: "it",
  offers: [{ ...offer, expectedResult: "Risultato garantito al 100%" }, offer],
}, 2, "it"), "promessa non consentita");
assert.throws(() => parseAcquisitionOffers({ language: "es", offers: [offer, { ...offer, title: "Oferta alternativa" }] }, 2, "it"), /AI_OUTPUT_LANGUAGE_INVALID/);

process.stdout.write("PASS: bilingual acquisition AI prompts and outputs enforce the selected language and keep analysis hypothesis-only\n");
