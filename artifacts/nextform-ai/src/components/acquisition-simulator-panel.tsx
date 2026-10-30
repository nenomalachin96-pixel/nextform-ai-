import type { AcquisitionSimulator } from '@workspace/api-client-react';
import { ChevronDown } from 'lucide-react';
import { Field } from '@/components/kit';
import { Input } from '@/components/ui/input';
import { calculateAcquisitionScenarios } from '@/lib/acquisition-simulator';

type Props = {
  value: AcquisitionSimulator;
  onChange: (value: AcquisitionSimulator) => void;
  locale: string;
  t: (it: string, es: string) => string;
};

const controls: {
  key: keyof AcquisitionSimulator;
  id: string;
  label: [string, string];
  max: number;
  step: number;
}[] = [
  { key: 'leadsPerMonth', id: 'leads', label: ['Contatti potenziali al mese (stima)', 'Contactos potenciales al mes (estimación)'], max: 10000, step: 1 },
  { key: 'adBudget', id: 'budget', label: ['Budget pubblicitario mensile (€)', 'Presupuesto mensual de publicidad (€)'], max: 100000, step: 50 },
  { key: 'averageTicket', id: 'ticket', label: ['Valore medio per cliente (€)', 'Ingreso medio por cliente (€)'], max: 100000, step: 100 },
];

export function AcquisitionSimulatorPanel({ value, onChange, locale, t }: Props) {
  const scenarios = calculateAcquisitionScenarios(value);
  const formatMoney = (amount: number) => new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
  }).format(amount);

  return <section className="panel space-y-5 p-4 sm:p-5" data-testid="step-simulator">
    <div>
      <p className="kicker">05 · {t('Numeri', 'Números')}</p>
      <h2 className="mt-1 text-xl font-semibold">{t('Simulatore trasparente', 'Simulador transparente')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('Scenari ipotetici, non previsioni né risultati garantiti.', 'Escenarios hipotéticos, no previsiones ni resultados garantizados.')}</p>
    </div>
    <div className="space-y-4">
      {controls.map(({ key, id, label, max, step }) => <div key={key} className="rounded-md border border-border bg-background/25 p-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label={t(label[0], label[1])}>
            <Input type="number" min="0" max={max} step={step} value={value[key]} onChange={(event) => onChange({ ...value, [key]: Math.min(max, Math.max(0, Number(event.target.value) || 0)) })} data-testid={`input-sim-${id}`} />
          </Field>
          <span className="font-mono text-xs text-muted-foreground">{Number(value[key]).toLocaleString(locale)}</span>
        </div>
        <input type="range" min="0" max={max} step={step} value={Math.min(value[key], max)} aria-label={t(label[0], label[1])}
          onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) })}
          className="mt-3 h-2 w-full cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          data-testid={`range-sim-${id}`} />
        <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground"><span>0</span><span>{max.toLocaleString(locale)}</span></div>
      </div>)}
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      {scenarios.map((scenario) => {
        const label: [string, string] = scenario.label === 'conservative' ? ['Prudente', 'Conservador'] : scenario.label === 'base' ? ['Base', 'Base'] : ['Favorevole', 'Favorable'];
        return <article key={scenario.label} className="rounded-md border border-border bg-background/35 p-4" data-testid={`simulator-scenario-${scenario.label}`}>
          <p className="kicker">{t(label[0], label[1])} · {t(`ipotesi ${scenario.conversionRate * 100}%`, `supuesto ${scenario.conversionRate * 100}%`)}</p>
          <p className="mt-3 text-xs text-muted-foreground">{t('Ricavi lordi stimati', 'Ingresos brutos estimados')}</p>
          <p className="text-xl font-semibold tabular-nums">{formatMoney(scenario.grossRevenue)}</p>
          <p className="mt-2 text-xs text-muted-foreground">{t('Netto dopo pubblicità', 'Neto después de publicidad')}</p>
          <p className="text-xl font-semibold tabular-nums text-primary">{formatMoney(scenario.netAfterAds)}</p>
        </article>;
      })}
    </div>
    <details className="rounded-md border border-border/70 p-3 text-xs text-muted-foreground" data-testid="details-simulator-assumptions">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-foreground"><ChevronDown className="h-4 w-4" />{t('Formula e limiti', 'Fórmula y límites')}</summary>
      <p className="mt-2">{t('Ricavi lordi = contatti potenziali mensili × tasso ipotetico di conversione (2%, 5%, 10%) × valore medio per cliente. Netto dopo la pubblicità = ricavi lordi − budget pubblicitario mensile. Non sono inclusi costi operativi, imposte o margini. I tassi sono ipotesi da verificare, non dati reali.', 'Ingresos brutos = contactos potenciales al mes × tasa hipotética de conversión (2%, 5%, 10%) × ingreso medio por cliente. Neto después de la publicidad = ingresos brutos − presupuesto mensual de publicidad. No se incluyen costes operativos, impuestos ni márgenes. Las tasas son hipótesis por validar, no datos reales.')}</p>
    </details>
  </section>;
}
