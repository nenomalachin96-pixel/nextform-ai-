export type SimulatorInputs = {
  leadsPerMonth: number;
  adBudget: number;
  averageTicket: number;
};

export type SimulatorScenario = {
  label: 'conservative' | 'base' | 'high';
  conversionRate: number;
  grossRevenue: number;
  netAfterAds: number;
};

export function calculateAcquisitionScenarios(input: SimulatorInputs): SimulatorScenario[] {
  const assumptions = [
    { label: 'conservative' as const, conversionRate: 0.02 },
    { label: 'base' as const, conversionRate: 0.05 },
    { label: 'high' as const, conversionRate: 0.1 },
  ];
  return assumptions.map(({ label, conversionRate }) => {
    const grossRevenue = input.leadsPerMonth * conversionRate * input.averageTicket;
    return {
      label,
      conversionRate,
      grossRevenue,
      netAfterAds: grossRevenue - input.adBudget,
    };
  });
}
