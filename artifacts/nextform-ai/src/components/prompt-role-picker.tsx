import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { businessRoles, roleTemplate, type BusinessRole } from '@/lib/prompt-workbench';

export function PromptRolePicker({ onChoose, disabled }: { onChoose: (role: BusinessRole) => void; disabled?: boolean }) {
  const { t, locale } = useI18n();
  const language = locale.startsWith('es') ? 'es' : 'it';
  return <section className="panel space-y-3 p-4" data-testid="panel-role-templates">
    <h2 className="font-semibold">{t('Parti da un ruolo', 'Empieza por una función')}</h2>
    <div className="flex flex-wrap gap-2">{businessRoles.map(role => <Button key={role} variant="secondary" disabled={disabled} onClick={() => onChoose(role)} data-testid={`button-role-${role}`}>{roleTemplate(role, language).label}</Button>)}</div>
    <p className="text-xs text-muted-foreground">{t('Modelli locali e modificabili: compilano solo i campi vuoti, senza chiamare l’IA, concedere permessi o attivare l’agente. Il testo già scritto viene conservato.', 'Modelos locales y editables: completan solo campos vacíos, sin llamar a la IA, conceder permisos ni activar el agente. Se conserva el texto ya escrito.')}</p>
  </section>;
}
