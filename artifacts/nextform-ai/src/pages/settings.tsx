import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { exportBackup, getGetSettingsQueryKey, useGetSettings, useRestoreBackup, type Backup } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, ErrorBlock, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';
import { useInvalidate, useSignedIn } from '@/lib/use-auth-query';
import { useLanguageSwitch } from '@/lib/use-language-switch';
import { toast } from '@/hooks/use-toast';

function validate(x: unknown): Backup | string {
  const o = x as Partial<Backup> | null;
  if (!o || typeof o !== 'object') return 'format';
  if (o.schemaVersion !== 1) return 'schemaVersion';
  if (!Array.isArray(o.records)) return 'records';
  const bad = o.records.find((r) => !r || typeof r.id !== 'string' || typeof r.title !== 'string' || !r.title.trim() || typeof r.kind !== 'string');
  if (bad !== undefined) return 'records';
  const s = o.settings;
  if (!s || (s.language !== 'it' && s.language !== 'es') || typeof s.model !== 'string' || typeof s.maxTokens !== 'number') return 'settings';
  return o as Backup;
}

export default function SettingsPage() {
  const { t, lang } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const invalidate = useInvalidate();
  const switchLang = useLanguageSwitch();
  const settings = useGetSettings({ query: { enabled: signedIn, queryKey: getGetSettingsQueryKey() } });
  const restore = useRestoreBackup();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Backup | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const download = async () => {
    setBusy(true); setMsg(null);
    try {
      const b = await exportBackup();
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'nextform-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); URL.revokeObjectURL(url);
      toast({ title: t('Backup scaricato', 'Copia descargada') });
    } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } finally { setBusy(false); }
  };
  const pick = async (f?: File) => {
    if (!f) return;
    setMsg(null);
    try {
      const v = validate(JSON.parse(await f.text()));
      if (typeof v === 'string') setMsg({ ok: false, text: t('File di backup non valido (' + v + ').', 'Archivo de copia no válido (' + v + ').') });
      else setPending(v);
    } catch { setMsg({ ok: false, text: t('Il file non è un JSON leggibile.', 'El archivo no es un JSON legible.') }); }
  };
  const doRestore = () => {
    if (!pending) return;
    restore.mutate({ data: pending }, {
      onSuccess: (r) => {
        invalidate(); qc.invalidateQueries({ queryKey: getGetSettingsQueryKey() });
        setMsg({ ok: true, text: t('Unione completata. Importati: ' + r.imported + ' / Saltati: ' + r.skipped, 'Fusión completada. Importados: ' + r.imported + ' / Omitidos: ' + r.skipped) });
      },
      onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
    });
    setPending(null);
  };

  return (
    <div>
      <PageHeader kicker={t('Sistema', 'Sistema')} title={t('Impostazioni', 'Ajustes')} />
      <div className="grid max-w-3xl gap-5 rise">
        <section className="panel p-5">
          <div className="kicker mb-3">{t('Lingua dell\'interfaccia', 'Idioma de la interfaz')}</div>
          <div className="flex gap-2">
            {([['it', 'Italiano'], ['es', 'Español']] as const).map(([l, n]) => (
              <Button key={l} variant={lang === l ? 'default' : 'outline'} onClick={() => switchLang(l)} data-testid={'button-setlang-' + l}>{n}</Button>
            ))}
          </div>
          {settings.isError && <div className="mt-3"><ErrorBlock onRetry={() => settings.refetch()} message={errMsg(settings.error)} /></div>}
          {settings.isLoading && <div className="mt-3"><LoadingRows n={1} /></div>}
          <p className="mt-3 text-xs text-muted-foreground">{t('Salvata nel tuo profilo dopo l\'accesso.', 'Se guarda en tu perfil tras iniciar sesión.')}</p>
        </section>
        <section className="panel p-5">
          <details>
          <summary className="cursor-pointer font-semibold">{t('Backup', 'Copia de seguridad')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Esporta o unisci dati', 'Exporta o fusiona datos')}</span></summary>
          <div className="mt-4">
          <p className="mb-4 text-sm text-muted-foreground">{t('Il ripristino unisce i dati: non elimina nulla.', 'La restauración fusiona los datos: no elimina nada.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={download} disabled={busy} data-testid="button-export"><Download className="mr-1.5 h-4 w-4" />{busy ? t('Preparazione...', 'Preparando...') : t('Scarica backup JSON', 'Descargar copia JSON')}</Button>
            <Button variant="outline" onClick={() => file.current?.click()} disabled={restore.isPending} data-testid="button-restore"><Upload className="mr-1.5 h-4 w-4" />{restore.isPending ? t('Ripristino...', 'Restaurando...') : t('Ripristina da file', 'Restaurar desde archivo')}</Button>
            <input ref={file} type="file" accept="application/json,.json" className="hidden" data-testid="input-backup-file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
          {msg && <p className={'mt-3 text-sm ' + (msg.ok ? 'text-primary' : 'text-destructive')} role="status" data-testid="text-backup-result">{msg.text}</p>}
          </div>
          </details>
        </section>
      </div>
      <ConfirmDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} onConfirm={doRestore}
        title={t('Unire il backup ai dati attuali?', '¿Fusionar la copia con los datos actuales?')}
        desc={t('Il file contiene ' + (pending?.records.length ?? 0) + ' record. I dati esistenti non verranno eliminati; i duplicati saranno saltati.', 'El archivo contiene ' + (pending?.records.length ?? 0) + ' registros. Los datos existentes no se eliminarán; los duplicados se omitirán.')}
        confirmLabel={t('Unisci', 'Fusionar')} />
    </div>
  );
}
