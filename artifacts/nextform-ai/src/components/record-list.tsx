import { MessageSquareText, Plus, Search } from 'lucide-react';
import type { WorkRecord } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorBlock, LoadingRows } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { errMsg } from '@/lib/records';

export function RecordList({ items, loading, error, onRetry, selected, onSelect, onNew, search, onSearch, testid, onChat }: {
  items?: WorkRecord[]; loading: boolean; error: unknown; onRetry: () => void; selected: string | null;
  onSelect: (r: WorkRecord) => void; onNew: () => void; search: string; onSearch: (s: string) => void; testid: string;
  onChat?: (r: WorkRecord) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="space-y-3">
      <Button className="w-full" onClick={onNew} data-testid={'button-new-' + testid}><Plus className="mr-1.5 h-4 w-4" />{t('Nuovo', 'Nuevo')}</Button>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" value={search} onChange={(e) => onSearch(e.target.value)} placeholder={t('Cerca...', 'Buscar...')} data-testid={'input-search-' + testid} />
      </div>
      {loading ? <LoadingRows n={3} /> : error ? <ErrorBlock onRetry={onRetry} message={errMsg(error)} /> :
        !items?.length ? <p className="panel border-dashed p-4 text-sm text-muted-foreground" data-testid="state-empty">{t('Archivio vuoto. Creane uno per iniziare.', 'Archivo vacío. Crea uno para empezar.')}</p> : (
          <ul className="panel divide-y divide-border overflow-hidden">
            {items.map((r) => (
              <li key={r.id} className="flex items-stretch">
                <button type="button" onClick={() => onSelect(r)} data-testid={'item-' + testid + '-' + r.id}
                  className={'min-w-0 flex-1 border-l-2 px-3 py-2.5 text-left transition-colors hover:bg-accent/40 ' + (selected === r.id ? 'border-primary bg-accent/60' : 'border-transparent')}>
                  <div className="truncate text-sm font-medium">{r.title}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{new Date(r.updatedAt).toLocaleDateString(locale)}</div>
                </button>
                {onChat && r.kind === 'agent' && (
                  <Button type="button" variant="ghost" size="sm" className="my-auto mr-2 shrink-0 px-2 text-xs"
                    onClick={() => onChat(r)} disabled={r.agentType === 'tools'}
                    title={r.agentType === 'tools' ? t('Gli agenti con strumenti non sono eseguibili.', 'Los agentes con herramientas no se pueden ejecutar.') : undefined}
                    data-testid={'button-open-chat-' + r.id}>
                    <MessageSquareText className="mr-1.5 h-3.5 w-3.5" />
                    {t('Apri chat', 'Abrir chat')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
