import { useRef, useState } from 'react';
import { FileUp, Download } from 'lucide-react';
import { useImportOpportunities } from '@workspace/api-client-react';
import { RecordManager } from '@/components/record-manager';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { errMsg, oppStatuses } from '@/lib/records';
import { useInvalidate } from '@/lib/use-auth-query';

const HEADER = 'title,source,website,sector,area,status,nextStep\n';

function CsvImport() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const imp = useImportOpportunities();
  const invalidate = useInvalidate();
  const download = () => {
    const url = URL.createObjectURL(new Blob([HEADER], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = 'nextform-opportunities-header.csv'; a.click(); URL.revokeObjectURL(url);
  };
  const run = () => {
    setMsg(null);
    imp.mutate({ data: { csv } }, {
      onSuccess: (r) => { invalidate(); setMsg({ ok: true, text: t('Importate: ' + r.imported + ' / Saltate: ' + r.skipped, 'Importadas: ' + r.imported + ' / Omitidas: ' + r.skipped) }); setCsv(''); },
      onError: (e) => setMsg({ ok: false, text: errMsg(e) }),
    });
  };
  return (
    <>
      <Button variant="outline" onClick={() => { setOpen(true); setMsg(null); }} data-testid="button-import-csv"><FileUp className="mr-1.5 h-4 w-4" />CSV</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('Importa opportunità da CSV', 'Importar oportunidades desde CSV')}</DialogTitle>
            <DialogDescription>{t('Intestazioni supportate: title, source, website, sector, area, status, nextStep (anche alias italiani e spagnoli). La fonte è obbligatoria. Duplicati per dominio o nome+area vengono saltati.', 'Cabeceras admitidas: title, source, website, sector, area, status, nextStep (también alias en italiano y español). La fuente es obligatoria. Los duplicados por dominio o nombre+zona se omiten.')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={download} data-testid="button-download-header"><Download className="mr-1.5 h-4 w-4" />{t('Scarica solo intestazione', 'Descargar solo cabecera')}</Button>
            <Button variant="secondary" size="sm" onClick={() => file.current?.click()} data-testid="button-pick-file">{t('Scegli file', 'Elegir archivo')}</Button>
            <input ref={file} type="file" accept=".csv,text/csv" className="hidden" data-testid="input-csv-file"
              onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); e.target.value = ''; }} />
          </div>
          <Textarea rows={9} className="font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={HEADER.trim()} data-testid="input-csv" />
          {msg && <p className={'text-sm ' + (msg.ok ? 'text-primary' : 'text-destructive')} role="status" data-testid="text-import-result">{msg.text}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('Chiudi', 'Cerrar')}</Button>
            <Button onClick={run} disabled={!csv.trim() || imp.isPending} data-testid="button-run-import">{imp.isPending ? t('Importazione...', 'Importando...') : t('Importa', 'Importar')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default function Opportunities() {
  return (
    <RecordManager kind="opportunity" testid="opportunity" extraActions={<CsvImport />}
      kicker={['Sviluppo commerciale', 'Desarrollo comercial']} heading={['Opportunità', 'Oportunidades']}
      desc={['Aziende reali inserite a mano o da CSV, sempre con la fonte. Nessuna ricerca automatica attiva e nessun lead di esempio.', 'Empresas reales introducidas a mano o por CSV, siempre con la fuente. Sin búsqueda automática activa ni leads de ejemplo.']}
      newLabel={['Nuova opportunità', 'Nueva oportunidad']} emptyTitle={['Nessuna opportunità', 'Ninguna oportunidad']}
      emptyDesc={['Inserisci un\'azienda reale con la fonte da cui l\'hai trovata, oppure importa un CSV.', 'Introduce una empresa real con la fuente donde la encontraste, o importa un CSV.']}
      meta={(r) => [r.sector, r.area, r.website].filter(Boolean).join(' / ')}
      fields={[
        { key: 'title', label: ['Azienda', 'Empresa'], required: true },
        { key: 'source', label: ['Fonte', 'Fuente'], required: true },
        { key: 'website', label: ['Sito web', 'Sitio web'] },
        { key: 'sector', label: ['Settore', 'Sector'] },
        { key: 'area', label: ['Area', 'Zona'] },
        { key: 'status', label: ['Stato', 'Estado'], options: oppStatuses },
        { key: 'nextStep', label: ['Prossimo passo', 'Siguiente paso'], type: 'textarea' },
      ]} />
  );
}
