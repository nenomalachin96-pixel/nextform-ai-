import { useRef } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useI18n } from '@/lib/i18n';
import type { SafeRequestDiagnostic } from '@/lib/safe-request-diagnostic';

export function PageHeader({ kicker, title, desc, actions }: { kicker: string; title: string; desc?: string; actions?: ReactNode }) {
  return (
    <header className="rise mb-6 flex flex-col gap-4 border-b border-border pb-5 md:flex-row md:items-end md:justify-between">
      <div className="max-w-2xl">
        <div className="kicker mb-2">{kicker}</div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{title}</h1>
        {desc && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function LoadingRows({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-2" data-testid="state-loading">
      {Array.from({ length: n }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}
    </div>
  );
}

export function ErrorBlock({ onRetry, message, diagnostic }: {
  onRetry?: () => void;
  message?: string;
  diagnostic?: SafeRequestDiagnostic;
}) {
  const { t } = useI18n();
  return (
    <div className="panel flex flex-col items-start gap-3 p-5" data-testid="state-error" role="alert">
      <div className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-4 w-4" /><span className="font-medium">{t('Caricamento non riuscito', 'Error de carga')}</span></div>
      {message && <p className="font-mono text-xs text-muted-foreground">{message}</p>}
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry} data-testid="button-retry">{t('Riprova', 'Reintentar')}</Button>}
      {diagnostic && <details className="w-full border-t border-border pt-2 text-xs text-muted-foreground" data-testid="request-diagnostic">
        <summary className="w-fit cursor-pointer select-none">{t('Dettagli tecnici', 'Detalles técnicos')}</summary>
        <div className="mt-2 space-y-1 font-mono" role="note">
          <p>{t('Destinazione', 'Destino')}: {t('stesso dominio', 'mismo origen')} {diagnostic.method} {diagnostic.path}</p>
          <p>{t('Sessione', 'Sesión')}: {diagnostic.sessionAuthenticated ? t('autenticata', 'autenticada') : t('non disponibile', 'no disponible')}</p>
          <p>{diagnostic.status ? `HTTP ${diagnostic.status}` : t('Nessuna risposta HTTP', 'Sin respuesta HTTP')} · {t('Codice', 'Código')}: {diagnostic.code}</p>
          {diagnostic.contentType && <p>{t('Tipo di contenuto', 'Tipo de contenido')}: {diagnostic.contentType}</p>}
          {diagnostic.requestId && <p>{t('Riferimento', 'Referencia')}: {diagnostic.requestId}</p>}
        </div>
      </details>}
    </div>
  );
}

export function EmptyBlock({ title, desc, action }: { title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="panel flex flex-col items-center gap-3 border-dashed px-6 py-12 text-center" data-testid="state-empty">
      <Inbox className="h-6 w-6 text-primary" />
      <div className="font-semibold">{title}</div>
      {desc && <p className="max-w-md text-sm text-muted-foreground">{desc}</p>}
      {action}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label className="kicker !text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Pick({ value, onChange, options, placeholder, testid, allowNone, disabled }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[];
  placeholder?: string; testid?: string; allowNone?: string; disabled?: boolean;
}) {
  return (
    <Select value={value || '__none'} onValueChange={(v) => onChange(v === '__none' ? '' : v)}>
      <SelectTrigger data-testid={testid} disabled={disabled}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {allowNone !== undefined && <SelectItem value="__none">{allowNone}</SelectItem>}
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, desc, confirmLabel, onConfirm,
  confirmDisabled = false, cancelDisabled = false, preventCloseOnConfirm = false }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; desc: string; confirmLabel: string; onConfirm: () => void;
  confirmDisabled?: boolean; cancelDisabled?: boolean; preventCloseOnConfirm?: boolean;
}) {
  const { t } = useI18n();
  const returnFocusTo = useRef<HTMLElement | null>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        className="max-w-[calc(100vw_-_2rem)] sm:max-w-lg"
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          if (active instanceof HTMLElement) returnFocusTo.current = active;
        }}
        onCloseAutoFocus={(event) => {
          const target = returnFocusTo.current;
          returnFocusTo.current = null;
          if (!target?.isConnected) return;
          event.preventDefault();
          target.focus();
        }}
        onEscapeKeyDown={(event) => event.stopPropagation()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{desc}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancelDisabled} data-testid="button-confirm-cancel">{t('Annulla', 'Cancelar')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={confirmDisabled}
            onClick={(event) => {
              if (preventCloseOnConfirm) event.preventDefault();
              onConfirm();
            }}
            data-testid="button-confirm-ok"
          >{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function copyText(text: string) {
  return navigator.clipboard.writeText(text);
}
