import { parse } from "csv-parse/sync";
import { CreateRecordBody, type RecordInput } from "@workspace/api-zod";
import { fail } from "./workspace";

const aliases: Record<string, keyof RecordInput> = {
  title: "title", nome: "title", azienda: "title", empresa: "title", nombre: "title",
  source: "source", fonte: "source", fuente: "source",
  website: "website", sito: "website", web: "website", sitio: "website",
  sector: "sector", settore: "sector",
  area: "area", zona: "area",
  need: "need", esigenza: "need", necesidad: "need",
  interestedservice: "interestedService", interested_service: "interestedService",
  "servizio interessato": "interestedService", "servicio de interés": "interestedService",
  status: "status", stato: "status", estado: "status",
  contact: "contact", contatto: "contact", contacto: "contact",
  estimatedvalue: "estimatedValue", estimated_value: "estimatedValue", "valore stimato": "estimatedValue", "valor estimado": "estimatedValue",
  probability: "probability", probabilita: "probability", probabilità: "probability", probabilidad: "probability",
  notes: "notes", note: "notes", notas: "notes",
  nextaction: "nextAction", next_action: "nextAction", "prossima azione": "nextAction", "siguiente acción": "nextAction",
  nextactiondate: "nextActionDate", next_action_date: "nextActionDate", "data prossima azione": "nextActionDate", "fecha próxima acción": "nextActionDate",
  lastcontactdate: "lastContactDate", last_contact_date: "lastContactDate", "ultimo contatto": "lastContactDate", "último contacto": "lastContactDate",
  owner: "owner", responsabile: "owner", responsable: "owner",
  nextstep: "nextAction", "prossimo passo": "nextAction", "próximo paso": "nextAction",
  prossimo_passo: "nextAction", proximo_paso: "nextAction", next_step: "nextAction",
};
export function csvOpportunities(csv: string): RecordInput[] {
  try {
    const delimiter = (csv.split(/\r?\n/)[0]?.includes(";")) ? ";" : ",";
    const rows = parse(csv, {
      columns: (headers: string[]) => {
        const fields = headers.map(h => aliases[h.trim().toLowerCase()]);
        if (!fields.includes("title") || !fields.includes("source")) fail(400, "CSV_HEADERS");
        if (new Set(fields.filter(Boolean)).size !== fields.filter(Boolean).length) fail(400, "CSV_HEADERS");
        return fields.map((f, i) => f ?? `ignored_${i}`);
      },
      bom: true, skip_empty_lines: true, trim: true, delimiter,
      max_record_size: 100000,
    }) as Record<string, string>[];
    if (rows.length > 5000) fail(400, "CSV_ROW_LIMIT");
    return rows.map(row => {
      for (const key of ["estimatedValue", "probability"] as const) {
        if (typeof row[key] !== "string" || !row[key].trim()) continue;
        const normalized = row[key].trim().replace(/[€$\s]/g, "").replace(",", ".");
        const value = Number(normalized);
        if (!Number.isFinite(value)) fail(400, "CSV_INVALID");
        row[key] = String(value);
      }
      return CreateRecordBody.parse({
        ...row,
        ...(row.estimatedValue ? { estimatedValue: Number(row.estimatedValue) } : {}),
        ...(row.probability ? { probability: Number(row.probability) } : {}),
        kind: "opportunity",
      });
    });
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith("CSV_")) throw error;
    fail(400, "CSV_INVALID");
  }
}
