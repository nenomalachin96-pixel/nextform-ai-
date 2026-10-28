import { useI18n, type Lang } from '@/lib/i18n';
import { useLanguageSwitch } from '@/lib/use-language-switch';

export function LangSwitch() {
  const { lang, t } = useI18n();
  const change = useLanguageSwitch();
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-border text-xs" role="group" aria-label={t('Lingua', 'Idioma')} data-testid="lang-switch">
      {(['it', 'es'] as Lang[]).map((l) => (
        <button key={l} type="button" onClick={() => void change(l)} aria-pressed={lang === l} data-testid={'button-lang-' + l}
          className={'px-2.5 py-1 transition-colors ' + (lang === l ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {l === 'it' ? 'Italiano' : 'Español'}
        </button>
      ))}
    </div>
  );
}
