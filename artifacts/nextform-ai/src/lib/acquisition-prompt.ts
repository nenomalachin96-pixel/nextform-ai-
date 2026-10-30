export type LandingPromptInput = {
  agencyName: string;
  language: 'it' | 'es';
  mode: 'service' | 'product' | 'lead_capture';
  niche: string;
  problems: string[];
  customProblem: string;
  offer?: {
    title: string;
    solution: string;
    expectedResult: string;
    deliverables: string[];
  } | null;
};

export function buildAcquisitionLandingPrompt(input: LandingPromptInput): string {
  const spanish = input.language === 'es';
  const mode = input.mode === 'product'
    ? spanish ? 'producto' : 'prodotto'
    : input.mode === 'lead_capture'
      ? spanish ? 'captación de contactos' : 'acquisizione di contatti'
      : spanish ? 'servicio' : 'servizio';
  const problemList = [...input.problems, ...(input.customProblem.trim() ? [input.customProblem.trim()] : [])];
  const content = spanish
    ? [
      `# Guía para crear una página de captación — ${input.agencyName || 'NEXTFORM AI'}`,
      'Idioma del contenido: español de España.',
      `Objetivo: presentar una propuesta clara de ${mode} para ${input.niche || 'un sector por definir'}.`,
      `Público: por definir con información real; no lo deduzcas solo a partir del sector (${input.niche || 'por definir'}).`,
      `Necesidades que abordar: ${problemList.join('; ') || 'por definir'}.`,
      input.offer
        ? `Propuesta de servicio (hipótesis editable): ${input.offer.title}. ${input.offer.solution} Resultado esperado: ${input.offer.expectedResult}. Elementos incluidos: ${input.offer.deliverables.join(', ')}.`
        : 'Propuesta: plantea una hipótesis concreta, sin promesas ni garantías.',
      'Estructura sugerida: título y propuesta de valor; necesidad concreta; solución y alcance; proceso; pruebas solo si las aporta el usuario; preguntas frecuentes; formulario breve y llamada a la acción.',
      'Límites: no inventes cifras de mercado, testimonios, resultados, fuentes ni datos de clientes. Marca las estimaciones como hipótesis y deja indicado lo que haya que validar. Conserva los nombres propios y el texto aportado por el usuario.',
    ]
    : [
      `# Guida per creare una pagina di acquisizione — ${input.agencyName || 'NEXTFORM AI'}`,
      'Lingua dei contenuti: italiano.',
      `Obiettivo: presentare una proposta chiara di ${mode} per ${input.niche || 'un settore da definire'}.`,
      `Pubblico: da definire con informazioni reali; non dedurlo solo dal settore (${input.niche || 'da definire'}).`,
      `Esigenze da affrontare: ${problemList.join('; ') || 'da definire'}.`,
      input.offer
        ? `Proposta di servizio (ipotesi modificabile): ${input.offer.title}. ${input.offer.solution} Risultato atteso: ${input.offer.expectedResult}. Elementi inclusi: ${input.offer.deliverables.join(', ')}.`
        : 'Proposta: formula un’ipotesi concreta, senza promesse né garanzie.',
      'Struttura consigliata: titolo e proposta di valore; esigenza concreta; soluzione e ambito; processo; prove solo se fornite dall’utente; domande frequenti; modulo breve e invito all’azione.',
      'Limiti: non inventare dati di mercato, testimonianze, risultati, fonti o informazioni sui clienti. Indica le stime come ipotesi e segnala cosa va verificato. Mantieni invariati nomi propri e testi forniti dall’utente.',
    ];
  return content.join('\n\n');
}
