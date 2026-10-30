import { z } from "zod";

export const acquisitionAnalysisResponseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    language: { type: "string", enum: ["it", "es"] },
    opportunityPotential: { type: "string", enum: ["low", "medium", "high"] },
    summary: { type: "string" },
    commonProblems: { type: "array", items: { type: "string" } },
    commercialSignals: { type: "array", items: { type: "string" } },
    hypotheses: { type: "array", items: { type: "string" } },
  },
  required: ["language", "opportunityPotential", "summary", "commonProblems", "commercialSignals", "hypotheses"],
} as const;

export const acquisitionOffersResponseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    language: { type: "string", enum: ["it", "es"] },
    offers: {
      type: "array",
      minItems: 2,
      maxItems: 4,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          problem: { type: "string" },
          solution: { type: "string" },
          expectedResult: { type: "string" },
          deliverables: { type: "array", items: { type: "string" } },
          setupPrice: { type: "number" },
          recurringPrice: { type: "number" },
        },
        required: ["title", "problem", "solution", "expectedResult", "deliverables", "setupPrice", "recurringPrice"],
      },
    },
  },
  required: ["language", "offers"],
} as const;

const outputLanguage = z.enum(["it", "es"]);
const acquisitionAnalysis = z.object({
  language: outputLanguage,
  opportunityPotential: z.enum(["low", "medium", "high"]),
  summary: z.string().trim().min(1).max(600),
  commonProblems: z.array(z.string().trim().min(1).max(240)).max(6),
  commercialSignals: z.array(z.string().trim().min(1).max(240)).max(6),
  hypotheses: z.array(z.string().trim().min(1).max(240)).max(6),
}).strict();

const acquisitionOffer = z.object({
  title: z.string().trim().min(1).max(180),
  problem: z.string().trim().min(1).max(500),
  solution: z.string().trim().min(1).max(700),
  expectedResult: z.string().trim().min(1).max(400),
  deliverables: z.array(z.string().trim().min(1).max(180)).min(1).max(8),
  setupPrice: z.number().finite().min(0).max(1_000_000),
  recurringPrice: z.number().finite().min(0).max(1_000_000),
}).strict();

const offersResponse = z.object({ language: outputLanguage, offers: z.array(acquisitionOffer).min(2).max(4) }).strict();
const unsupportedClaims = /\b(garant(?:isco|iamo|ito|ita|ía|izado|izada)?|100\s*%|asegurad[oa]s?|sin riesgo|risultato certo|risultati garantiti)\b/i;
const problemLabels: Record<string, { it: string; es: string }> = {
  landing_page: { it: "pagina di acquisizione poco efficace", es: "página de captación poco eficaz" },
  lead_capture: { it: "acquisizione di contatti potenziali", es: "captación de clientes potenciales" },
  lead_attention: { it: "gestione dei contatti commerciali", es: "atención a los contactos potenciales" },
  follow_ups: { it: "promemoria commerciali manuali", es: "seguimientos comerciales manuales" },
  ltv: { it: "valore del cliente nel tempo", es: "valor del cliente a largo plazo" },
  loyalty: { it: "fidelizzazione", es: "fidelización" },
  offers_communication: { it: "comunicazione delle offerte", es: "comunicación de ofertas" },
  upsell_cross_sell: { it: "vendite aggiuntive e complementari", es: "ventas adicionales y complementarias" },
};

export type AcquisitionAnalysis = Omit<z.infer<typeof acquisitionAnalysis>, "language">;
export type AcquisitionOfferDraft = z.infer<typeof acquisitionOffer>;

export function parseAcquisitionAnalysis(value: unknown, expectedLanguage: "it" | "es"): AcquisitionAnalysis {
  const parsed = acquisitionAnalysis.parse(value);
  if (parsed.language !== expectedLanguage) throw new Error("AI_OUTPUT_LANGUAGE_INVALID");
  const { language, ...analysis } = parsed;
  void language;
  return analysis;
}

export function parseAcquisitionOffers(value: unknown, requestedCount: number, expectedLanguage: "it" | "es"): AcquisitionOfferDraft[] {
  const response = offersResponse.parse(value);
  if (response.language !== expectedLanguage) throw new Error("AI_OUTPUT_LANGUAGE_INVALID");
  const parsed = response.offers;
  if (parsed.length !== requestedCount) throw new Error("OFFER_COUNT_MISMATCH");
  const offerText = parsed.flatMap((offer) => [
    offer.title, offer.problem, offer.solution, offer.expectedResult, ...offer.deliverables,
  ]);
  if (offerText.some((part) => unsupportedClaims.test(part))) throw new Error("UNSUPPORTED_PROMISE");
  return parsed;
}

export function buildAcquisitionMessages(
  task: "analysis" | "offers",
  input: {
    niche: string;
    problems: string[];
    customProblem: string;
    language: "it" | "es";
    count?: number;
    audienceEstimate?: number | null;
    audienceSource?: string | null;
    priorAnalysis?: string;
  },
) {
  const spanish = input.language === "es";
  const system = spanish
    ? [
      "Eres asesor comercial para una agencia de inteligencia artificial que trabaja en España.",
      "Escribe en español natural de España, con tono profesional, claro y conciso. Evita anglicismos y tecnicismos si existe una expresión habitual en español. Conserva los nombres propios y el texto aportado por el usuario.",
      'Incluye en la respuesta estructurada "language":"es". Todo el contenido visible debe estar redactado en español natural.',
      "Usa solo la información recibida. No navegues, no inventes cifras de mercado, fuentes, clientes ni resultados comprobados.",
      "Las valoraciones comerciales son hipótesis por validar, no hechos. No prometas resultados garantizados.",
      "No hagas preguntas; devuelve únicamente el objeto solicitado.",
    ].join("\n")
    : [
      "Sei una consulente commerciale per un'agenzia di intelligenza artificiale che lavora in Italia.",
      "Scrivi in italiano naturale, professionale, chiaro e conciso. Evita anglicismi e tecnicismi quando esiste un'espressione italiana d'uso comune. Mantieni invariati i nomi propri e i testi forniti dall'utente.",
      'Inserisci nella risposta strutturata "language":"it". Tutti i contenuti visibili devono essere scritti in italiano naturale.',
      "Usa solo le informazioni ricevute. Non navigare, non inventare dati di mercato, fonti, clienti o risultati verificati.",
      "Le valutazioni commerciali sono ipotesi da verificare, non fatti. Non promettere risultati garantiti.",
      "Non fare domande; restituisci solo l'oggetto richiesto.",
    ].join("\n");
  const selectedProblems = input.problems.map((problem) =>
    problemLabels[problem]?.[input.language] ?? problem,
  );
  const user = task === "analysis"
    ? spanish
      ? `Analiza el sector ${JSON.stringify(input.niche)} a partir de estas necesidades: ${JSON.stringify(selectedProblems)}. Necesidad adicional escrita por el usuario: ${JSON.stringify(input.customProblem)}. Tamaño de público aportado por el usuario: ${JSON.stringify(input.audienceEstimate ?? null)}. Fuente indicada: ${JSON.stringify(input.audienceSource ?? null)}. Devuelve una valoración cualitativa, problemas frecuentes como hipótesis, señales comerciales por comprobar e hipótesis. No incluyas cifras de mercado.`
      : `Analizza il settore ${JSON.stringify(input.niche)} partendo da queste esigenze: ${JSON.stringify(selectedProblems)}. Esigenza aggiuntiva indicata dall'utente: ${JSON.stringify(input.customProblem)}. Dimensione del pubblico inserita dall'utente: ${JSON.stringify(input.audienceEstimate ?? null)}. Fonte indicata: ${JSON.stringify(input.audienceSource ?? null)}. Restituisci una valutazione qualitativa, problemi frequenti come ipotesi, segnali commerciali da verificare e ipotesi. Non includere dati numerici di mercato.`
    : spanish
      ? `Propón exactamente ${input.count ?? 3} servicios editables para empresas del sector ${JSON.stringify(input.niche)}, basados en estas necesidades: ${JSON.stringify(selectedProblems)}. Necesidad adicional escrita por el usuario: ${JSON.stringify(input.customProblem)}. Análisis previo, no verificado y posiblemente escrito en otro idioma: ${JSON.stringify(input.priorAnalysis ?? "")}. Para cada propuesta indica necesidad, solución con inteligencia artificial, resultado esperado sin garantías, elementos incluidos y precios de puesta en marcha y mensualidad en EUR como estimaciones editables. Redacta todo el contenido en español natural de España.`
      : `Proponi esattamente ${input.count ?? 3} servizi modificabili per aziende del settore ${JSON.stringify(input.niche)}, partendo da queste esigenze: ${JSON.stringify(selectedProblems)}. Esigenza aggiuntiva indicata dall'utente: ${JSON.stringify(input.customProblem)}. Analisi precedente, non verificata e forse scritta in un'altra lingua: ${JSON.stringify(input.priorAnalysis ?? "")}. Per ogni proposta indica esigenza, soluzione con intelligenza artificiale, risultato atteso senza garanzie, elementi inclusi e prezzi di avvio e mensili in EUR come stime modificabili. Scrivi tutto in italiano naturale.`;
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: user },
  ];
}
