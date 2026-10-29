export type OpportunityStage =
  | 'new'
  | 'qualified'
  | 'contact_due'
  | 'conversation'
  | 'proposal_sent'
  | 'negotiation'
  | 'won'
  | 'lost';

export type StageGuidance = {
  probability: number;
  daysUntil: number;
  nextAction: [string, string];
};

const guidance: Record<OpportunityStage, StageGuidance> = {
  new: { probability: 10, daysUntil: 2, nextAction: ['Verificare azienda, esigenza e referente', 'Verificar empresa, necesidad y persona de contacto'] },
  qualified: { probability: 25, daysUntil: 1, nextAction: ['Pianificare il primo contatto', 'Programar el primer contacto'] },
  contact_due: { probability: 30, daysUntil: 0, nextAction: ['Contattare il referente', 'Contactar con la persona responsable'] },
  conversation: { probability: 50, daysUntil: 3, nextAction: ['Concordare i prossimi passi con il cliente', 'Acordar los próximos pasos con el cliente'] },
  proposal_sent: { probability: 65, daysUntil: 3, nextAction: ['Ricontattare il cliente sulla proposta', 'Contactar al cliente sobre la propuesta'] },
  negotiation: { probability: 80, daysUntil: 2, nextAction: ['Verificare obiezioni e condizioni', 'Revisar objeciones y condiciones'] },
  won: { probability: 100, daysUntil: 1, nextAction: ['Concordare l’avvio del progetto', 'Acordar el inicio del proyecto'] },
  lost: { probability: 0, daysUntil: 0, nextAction: ['Registrare il motivo della perdita', 'Registrar el motivo de pérdida'] },
};

export function getStageGuidance(stage: OpportunityStage): StageGuidance {
  return guidance[stage];
}

export function dateAfterLocalDays(days: number, now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function localDateText(now = new Date()): string {
  return dateAfterLocalDays(0, now);
}
