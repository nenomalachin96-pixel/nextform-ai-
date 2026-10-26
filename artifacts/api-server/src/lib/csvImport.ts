import { parse } from "csv-parse/sync";
import { CreateRecordBody, type RecordInput } from "@workspace/api-zod";
import { fail } from "./workspace";

const aliases: Record<string, keyof RecordInput> = {
  title: "title", nome: "title", azienda: "title", empresa: "title", nombre: "title",
  source: "source", fonte: "source", fuente: "source",
  website: "website", sito: "website", web: "website", sitio: "website",
  sector: "sector", settore: "sector",
  area: "area", zona: "area",
  status: "status", stato: "status", estado: "status",
  nextstep: "nextStep", "prossimo passo": "nextStep", "próximo paso": "nextStep",
  prossimo_passo: "nextStep", proximo_paso: "nextStep", next_step: "nextStep",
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
    return rows.map(row => CreateRecordBody.parse({ ...row, kind: "opportunity" }));
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith("CSV_")) throw error;
    fail(400, "CSV_INVALID");
  }
}
