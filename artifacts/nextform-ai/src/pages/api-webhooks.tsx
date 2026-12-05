import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createDeveloperApiKey, createDeveloperWebhook, deleteDeveloperWebhook,
  createWebsiteLeadSource, getListWebsiteLeadSourcesQueryKey, revokeWebsiteLeadSource,
  updateWebsiteLeadSourceActivation, useListWebsiteLeadSources,
  getListDeveloperApiKeysQueryKey, getListDeveloperWebhooksQueryKey,
  revokeDeveloperApiKey, updateDeveloperWebhook, useListDeveloperApiKeys,
  useListDeveloperWebhooks, useGetDeveloperWebhookDeliveryStatus,
  getGetDeveloperWebhookDeliveryStatusQueryKey,
  type ApiKeyInput, type ApiKeyScope, type DeveloperWebhookInput, type DeveloperWebhookUpdate,
  type WebsiteLeadSourceActivationInput, type WebsiteLeadSourceInput,
} from '@workspace/api-client-react';
import { Check, Copy, KeyRound, Pencil, Plus, ShieldCheck, Trash2, Webhook, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, LoadingRows, PageHeader } from '@/components/kit';
import { useI18n } from '@/lib/i18n';
import { useSignedIn } from '@/lib/use-auth-query';
import { errMsg } from '@/lib/records';
import { toast } from '@/hooks/use-toast';

const scopes: ApiKeyScope[] = ['events:read', 'leads:write'];
const events = ['lead.created', 'opportunity.created', 'activity.created', 'document.uploaded', 'agent.completed'] as const;

export default function ApiWebhooks() {
  const { t, locale } = useI18n();
  const signedIn = useSignedIn();
  const qc = useQueryClient();
  const keys = useListDeveloperApiKeys({ query: { enabled: signedIn, queryKey: getListDeveloperApiKeysQueryKey() } });
  const hooks = useListDeveloperWebhooks({ query: { enabled: signedIn, queryKey: getListDeveloperWebhooksQueryKey() } });
  const deliveryStatus = useGetDeveloperWebhookDeliveryStatus({ query: { enabled: signedIn, queryKey: getGetDeveloperWebhookDeliveryStatusQueryKey() } });
  const deliveryDisabled = deliveryStatus.data?.deliveryEnabled === false;
  const websiteSources = useListWebsiteLeadSources({ query: { enabled: signedIn, queryKey: getListWebsiteLeadSourcesQueryKey() } });
  const createKey = useMutation({ mutationFn: (body: ApiKeyInput) => createDeveloperApiKey(body) });
  const revokeKey = useMutation({ mutationFn: (id: string) => revokeDeveloperApiKey(id) });
  const createHook = useMutation({ mutationFn: (body: DeveloperWebhookInput) => createDeveloperWebhook(body) });
  const updateHook = useMutation({ mutationFn: ({ id, body }: { id: string; body: DeveloperWebhookUpdate }) => updateDeveloperWebhook(id, body) });
  const deleteHook = useMutation({ mutationFn: (id: string) => deleteDeveloperWebhook(id) });
  const createWebsiteSource = useMutation({ mutationFn: (body: WebsiteLeadSourceInput) => createWebsiteLeadSource(body) });
  const activateWebsiteSource = useMutation({
    mutationFn: ({ id, body }: { id: string; body: WebsiteLeadSourceActivationInput }) => updateWebsiteLeadSourceActivation(id, body),
  });
  const revokeWebsiteSource = useMutation({ mutationFn: (id: string) => revokeWebsiteLeadSource(id) });
  const [keyForm, setKeyForm] = useState(false);
  const [hookForm, setHookForm] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [keyScopes, setKeyScopes] = useState<ApiKeyScope[]>([]);
  const [hookName, setHookName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [eventTypes, setEventTypes] = useState<string[]>([]);
  const [editingHook, setEditingHook] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editEvents, setEditEvents] = useState<string[]>([]);
  const [websiteSourceForm, setWebsiteSourceForm] = useState(false);
  const [websiteSourceName, setWebsiteSourceName] = useState('');
  const [websiteSourceOrigin, setWebsiteSourceOrigin] = useState('');
  const [websitePrivacyNotice, setWebsitePrivacyNotice] = useState('');
  const [websitePrivacyVersion, setWebsitePrivacyVersion] = useState('1');
  const [websiteSourceChecks, setWebsiteSourceChecks] = useState<Record<string, { domain: boolean; privacy: boolean; secret: boolean }>>({});
  const [formError, setFormError] = useState('');
  const [oneTime, setOneTime] = useState<{ kind: 'key' | 'webhook' | 'website'; secret: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const refreshKeys = () => qc.invalidateQueries({ queryKey: getListDeveloperApiKeysQueryKey() });
  const refreshHooks = () => qc.invalidateQueries({ queryKey: getListDeveloperWebhooksQueryKey() });
  const refreshWebsiteSources = () => qc.invalidateQueries({ queryKey: getListWebsiteLeadSourcesQueryKey() });
  const submitKey = () => {
    const name = keyName.trim();
    if (!name) { setFormError(t('Inserisci un nome per la chiave.', 'Escribe un nombre para la clave.')); return; }
    if (keyScopes.length === 0) { setFormError(t('Seleziona almeno uno scope.', 'Selecciona al menos un alcance.')); return; }
    setFormError('');
    createKey.mutate({ name, scopes: keyScopes as ApiKeyInput['scopes'] }, {
      onSuccess: (result) => {
        setOneTime({ kind: 'key', secret: result.secret });
        setCopied(false);
        setKeyForm(false);
        setKeyName('');
        setKeyScopes([]);
        void refreshKeys();
      },
      onError: (error) => setFormError(errMsg(error)),
    });
  };
  const submitHook = () => {
    const name = hookName.trim();
    let parsed: URL;
    try { parsed = new URL(targetUrl.trim()); } catch { setFormError(t('Inserisci un URL valido.', 'Escribe una URL válida.')); return; }
    if (!name) { setFormError(t('Inserisci un nome per il webhook.', 'Escribe un nombre para el webhook.')); return; }
    if (parsed.protocol !== 'https:') { setFormError(t('Il target deve usare HTTPS.', 'El destino debe usar HTTPS.')); return; }
    if (!eventTypes.length) { setFormError(t('Seleziona almeno un evento.', 'Selecciona al menos un evento.')); return; }
    setFormError('');
    createHook.mutate({ name, targetUrl: parsed.toString(), eventTypes: eventTypes as DeveloperWebhookInput['eventTypes'] }, {
      onSuccess: (result) => {
        setOneTime({ kind: 'webhook', secret: result.signingSecret });
        setCopied(false);
        setHookForm(false);
        setHookName('');
        setTargetUrl('');
        setEventTypes([]);
        void refreshHooks();
      },
      onError: (error) => setFormError(errMsg(error)),
    });
  };
  const copySecret = async () => {
    if (!oneTime) return;
    try {
      await navigator.clipboard.writeText(oneTime.secret);
      setCopied(true);
    } catch {
      setFormError(t('Copia non disponibile. Seleziona e copia il segreto manualmente.', 'No se pudo copiar. Selecciona y copia el secreto manualmente.'));
    }
  };
  const toggleEvent = (event: string) => setEventTypes((prev) => prev.includes(event) ? prev.filter((value) => value !== event) : [...prev, event]);
  const toggleEditEvent = (event: string) => setEditEvents((prev) => prev.includes(event) ? prev.filter((value) => value !== event) : [...prev, event]);
  const toggleScope = (scope: ApiKeyScope) => setKeyScopes((prev) => prev.includes(scope) ? prev.filter((value) => value !== scope) : [...prev, scope]);
  const saveWebhookEdit = (id: string) => {
    const name = editName.trim();
    let parsed: URL;
    try { parsed = new URL(editUrl.trim()); } catch { setFormError(t('Inserisci un URL valido.', 'Escribe una URL válida.')); return; }
    if (!name || parsed.protocol !== 'https:' || editEvents.length === 0) {
      setFormError(t('Verifica nome, URL HTTPS ed eventi selezionati.', 'Comprueba el nombre, la URL HTTPS y los eventos seleccionados.'));
      return;
    }
    setFormError('');
    updateHook.mutate({ id, body: { name, targetUrl: parsed.toString(), eventTypes: editEvents as DeveloperWebhookUpdate['eventTypes'] } }, {
      onSuccess: () => { setEditingHook(null); void refreshHooks(); },
      onError: (error) => setFormError(errMsg(error)),
    });
  };
  const submitWebsiteSource = () => {
    const name = websiteSourceName.trim();
    const originText = websiteSourceOrigin.trim();
    let origin: URL;
    try { origin = new URL(originText); } catch { setFormError(t('Inserisci l’origine HTTPS esatta del sito.', 'Escribe el origen HTTPS exacto del sitio.')); return; }
    if (!name || origin.protocol !== 'https:' || origin.origin !== originText || !websitePrivacyNotice.trim() || !websitePrivacyVersion.trim()) {
      setFormError(t('Verifica nome, origine HTTPS, informativa e versione.', 'Comprueba el nombre, el origen HTTPS, el aviso y la versión.'));
      return;
    }
    setFormError('');
    createWebsiteSource.mutate({
      name,
      origin: origin.origin,
      privacyNotice: websitePrivacyNotice.trim(),
      privacyNoticeVersion: websitePrivacyVersion.trim(),
    }, {
      onSuccess: (result) => {
        setOneTime({ kind: 'website', secret: result.signingSecret });
        setCopied(false);
        setWebsiteSourceForm(false);
        setWebsiteSourceName('');
        setWebsiteSourceOrigin('');
        setWebsitePrivacyNotice('');
        setWebsitePrivacyVersion('1');
        void refreshWebsiteSources();
      },
      onError: (error) => setFormError(errMsg(error)),
    });
  };
  const setWebsiteSourceActive = (id: string, enabled: boolean) => {
    const checks = websiteSourceChecks[id] ?? { domain: false, privacy: false, secret: false };
    if (enabled && !(checks.domain && checks.privacy && checks.secret)) {
      setFormError(t('Conferma tutti i prerequisiti prima di attivare.', 'Confirma todos los requisitos antes de activar.'));
      return;
    }
    setFormError('');
    activateWebsiteSource.mutate({
      id,
      body: {
        enabled,
        domainVerified: enabled && checks.domain,
        privacyReviewed: enabled && checks.privacy,
        signingSecretInstalled: enabled && checks.secret,
      },
    }, {
      onSuccess: () => {
        setWebsiteSourceChecks((current) => { const next = { ...current }; delete next[id]; return next; });
        void refreshWebsiteSources();
      },
      onError: (error) => setFormError(errMsg(error)),
    });
  };

  return <div>
    <PageHeader kicker={t('Accesso sviluppatore', 'Acceso de desarrollador')} title={t('API e webhook', 'API y webhooks')}
      desc={t('Credenziali e consegna eventi.', 'Credenciales y entrega de eventos.')} />
    <details className="panel mb-5 p-5" data-testid="panel-api-endpoints">
      <summary className="cursor-pointer font-semibold">{t('Endpoint API', 'Endpoints API')} <span className="ml-2 text-xs font-normal text-muted-foreground">{t('Documentazione tecnica', 'Documentación técnica')}</span></summary>
      <div className="mt-4">
      <h2 className="font-semibold">{t('Endpoint disponibili', 'Endpoints disponibles')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('Usa una chiave API nell’header Authorization: Bearer. Le chiavi sono isolate per account e revocabili.', 'Usa una clave API en el encabezado Authorization: Bearer. Las claves están aisladas por cuenta y se pueden revocar.')}</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <article className="rounded-md border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2"><span className="rounded border border-primary/30 px-2 py-0.5 font-mono text-[10px] text-primary">GET</span><code className="font-mono text-xs">/api/v1/events</code></div>
          <p className="mt-2 text-xs text-muted-foreground">{t('Legge gli eventi del tuo account; richiede lo scope events:read. Supporta limit e cursore after.', 'Lee los eventos de tu cuenta; requiere el alcance events:read. Admite limit y el cursor after.')}</p>
        </article>
        <article className="rounded-md border border-border bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2"><span className="rounded border border-border px-2 py-0.5 font-mono text-[10px]">POST</span><code className="font-mono text-xs">/api/v1/leads</code></div>
          <p className="mt-2 text-xs text-muted-foreground">{t('Crea un’opportunità nel CRM; richiede leads:write, fonte, prossima azione e data.', 'Crea una oportunidad en el CRM; requiere leads:write, fuente, próxima acción y fecha.')}</p>
        </article>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t('Eventi: lead.created, opportunity.created, activity.created, document.uploaded, agent.completed. I webhook inviano solo payload minimi e restano disattivati finché non li abiliti.', 'Eventos: lead.created, opportunity.created, activity.created, document.uploaded, agent.completed. Los webhooks solo envían cargas mínimas y permanecen desactivados hasta que los habilites.')}</p>
      </div>
    </details>
    {oneTime && <section className="mb-5 rounded-md border border-primary/40 bg-primary/5 p-4" role="alert" data-testid="notice-one-time-secret">
      <div className="flex items-start gap-3">
        <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{t('Segreto mostrato una sola volta', 'Secreto visible una sola vez')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{oneTime.kind === 'key' ? t('Copia e conserva ora questa chiave API. Non sarà più recuperabile.', 'Copia y guarda ahora esta clave API. No volverá a estar disponible.') : oneTime.kind === 'website' ? t('Conservalo solo nel backend del tuo sito. Non inserirlo nel codice eseguito dal browser; non sarà più recuperabile.', 'Guárdalo solo en el backend de tu sitio. No lo incluyas en código ejecutado en el navegador; no volverá a estar disponible.') : t('Copia e conserva ora il signing secret. Non sarà più recuperabile.', 'Copia y guarda ahora el signing secret. No volverá a estar disponible.')}</p>
          <code className="mt-3 block max-w-full overflow-x-auto rounded border border-border bg-background p-3 font-mono text-xs text-foreground" data-testid="text-one-time-secret">{oneTime.secret}</code>
          {formError && <p className="mt-2 text-xs text-destructive" role="alert">{formError}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copySecret()} data-testid="button-copy-secret">{copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}{copied ? t('Copiato', 'Copiado') : t('Copia segreto', 'Copiar secreto')}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setOneTime(null); setFormError(''); }} data-testid="button-dismiss-secret"><X className="mr-1.5 h-3.5 w-3.5" />{t('Ho salvato il segreto', 'He guardado el secreto')}</Button>
          </div>
        </div>
      </div>
    </section>}
    <div className="grid gap-5 xl:grid-cols-2">
      <section className="panel min-w-0 p-5" data-testid="panel-api-keys">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary"><KeyRound className="h-4 w-4" /></span><div><h2 className="font-semibold">{t('Chiavi API', 'Claves API')}</h2><p className="text-xs text-muted-foreground">{t('Permessi limitati e revocabili.', 'Permisos limitados y revocables.')}</p></div></div>
          <Button size="sm" onClick={() => { setKeyForm((value) => !value); setFormError(''); }} data-testid="button-new-api-key"><Plus className="mr-1.5 h-3.5 w-3.5" />{t('Crea chiave', 'Crear clave')}</Button>
        </div>
        {keyForm && <div className="mt-4 space-y-4 rounded-md border border-border bg-muted/20 p-4">
          <Field label={t('Nome', 'Nombre')}><Input value={keyName} onChange={(event) => setKeyName(event.target.value)} maxLength={100} data-testid="input-api-key-name" /></Field>
          <fieldset><legend className="mb-2 text-sm font-medium">{t('Scope', 'Alcances')}</legend><div className="space-y-2">{scopes.map((scope) => <label key={scope} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={keyScopes.includes(scope)} onChange={() => toggleScope(scope)} data-testid={`checkbox-key-scope-${scope}`} /><code className="font-mono text-xs">{scope}</code></label>)}</div></fieldset>
          {formError && !oneTime && <p className="text-sm text-destructive" role="alert">{formError}</p>}
          <div className="flex gap-2"><Button onClick={submitKey} disabled={createKey.isPending} data-testid="button-submit-api-key">{createKey.isPending ? t('Creazione...', 'Creando...') : t('Genera chiave', 'Generar clave')}</Button><Button variant="ghost" onClick={() => setKeyForm(false)}>{t('Annulla', 'Cancelar')}</Button></div>
        </div>}
        <div className="mt-4">
          {keys.isLoading ? <LoadingRows n={2} /> : keys.isError ? <div className="rounded-md border border-destructive/30 p-3 text-sm text-destructive" role="alert"><p>{t('Impossibile caricare le chiavi.', 'No se pudieron cargar las claves.')}</p><Button className="mt-2" size="sm" variant="outline" onClick={() => keys.refetch()}>{t('Riprova', 'Reintentar')}</Button></div> : !keys.data?.length ? <div className="rounded-md border border-dashed border-border p-6 text-center"><KeyRound className="mx-auto h-5 w-5 text-muted-foreground" /><p className="mt-2 text-sm font-medium">{t('Nessuna chiave API', 'No hay claves API')}</p><p className="mt-1 text-xs text-muted-foreground">{t('Crea una chiave con i soli scope necessari.', 'Crea una clave con los alcances estrictamente necesarios.')}</p></div> :
            <div className="divide-y divide-border">{keys.data.map((key) => <article key={key.id} className="py-4 first:pt-0 last:pb-0" data-testid={`row-api-key-${key.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="font-medium">{key.name}</div><code className="mt-1 block font-mono text-xs text-muted-foreground">{key.keyPrefix}••••••••</code><p className="mt-1 text-[11px] text-muted-foreground">{t('Creata', 'Creada')} {new Date(key.createdAt).toLocaleDateString(locale)}{key.lastUsedAt && <> · {t('Ultimo uso', 'Último uso')} {new Date(key.lastUsedAt).toLocaleString(locale)}</>}</p></div>
                {key.revokedAt ? <span className="rounded-sm border border-border px-2 py-1 font-mono text-[10px] uppercase text-muted-foreground">{t('Revocata', 'Revocada')}</span> : <Button size="sm" variant="outline" disabled={revokeKey.isPending} onClick={() => { if (window.confirm(t(`Revocare la chiave “${key.name}”? L’operazione non è reversibile.`, `¿Revocar la clave “${key.name}”? Esta acción no se puede deshacer.`))) revokeKey.mutate(key.id, { onSuccess: () => void refreshKeys(), onError: (error) => toast({ variant: 'destructive', title: errMsg(error) }) }); }} data-testid={`button-revoke-key-${key.id}`}>{t('Revoca', 'Revocar')}</Button>}
              </div><div className="mt-2 flex flex-wrap gap-1.5">{key.scopes.map((scope) => <span key={scope} className="rounded border border-border bg-muted/30 px-2 py-1 font-mono text-[10px] text-muted-foreground">{scope}</span>)}</div>
            </article>)}</div>}
        </div>
      </section>
      <section className="panel min-w-0 p-5" data-testid="panel-webhooks">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary"><Webhook className="h-4 w-4" /></span><div><h2 className="font-semibold">{t('Webhook', 'Webhooks')}</h2><p className="text-xs text-muted-foreground">{t('Consegna eventi disattivata finché non la abiliti.', 'La entrega de eventos permanece desactivada hasta que la habilites.')}</p></div></div>
          {deliveryDisabled && <p className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive" role="status" data-testid="webhook-delivery-disabled">
            {t(
              'Invio webhook disattivato su questo server: gli eventi vengono messi in coda ma non inviati, anche per i webhook attivi. Imposta NEXTFORM_ENABLE_WEBHOOK_WORKER=1 (o usa NODE_ENV=production).',
              'Envío de webhooks desactivado en este servidor: los eventos se ponen en cola pero no se envían, aunque el webhook esté activo. Define NEXTFORM_ENABLE_WEBHOOK_WORKER=1 (o usa NODE_ENV=production).',
            )}
          </p>}
          <Button size="sm" onClick={() => { setHookForm((value) => !value); setFormError(''); }} data-testid="button-new-webhook"><Plus className="mr-1.5 h-3.5 w-3.5" />{t('Aggiungi webhook', 'Añadir webhook')}</Button>
        </div>
        {hookForm && <div className="mt-4 space-y-4 rounded-md border border-border bg-muted/20 p-4">
          <Field label={t('Nome', 'Nombre')}><Input value={hookName} onChange={(event) => setHookName(event.target.value)} maxLength={100} data-testid="input-webhook-name" /></Field>
          <Field label={t('URL target HTTPS', 'URL de destino HTTPS')}><Input type="url" value={targetUrl} onChange={(event) => setTargetUrl(event.target.value)} maxLength={2000} placeholder="https://" data-testid="input-webhook-url" /></Field>
          <fieldset><legend className="mb-2 text-sm font-medium">{t('Eventi', 'Eventos')}</legend><div className="grid gap-2 sm:grid-cols-2">{events.map((event) => <label key={event} className="flex items-start gap-2 text-xs"><input type="checkbox" checked={eventTypes.includes(event)} onChange={() => toggleEvent(event)} data-testid={`checkbox-webhook-event-${event}`} /><code className="font-mono">{event}</code></label>)}</div></fieldset>
          <p className="text-xs text-muted-foreground">{t('Il webhook verrà creato disabilitato. Dopo la creazione puoi abilitarlo esplicitamente.', 'El webhook se creará desactivado. Después podrás habilitarlo explícitamente.')}</p>
          {formError && !oneTime && <p className="text-sm text-destructive" role="alert">{formError}</p>}
          <div className="flex gap-2"><Button onClick={submitHook} disabled={createHook.isPending} data-testid="button-submit-webhook">{createHook.isPending ? t('Creazione...', 'Creando...') : t('Crea disabilitato', 'Crear desactivado')}</Button><Button variant="ghost" onClick={() => setHookForm(false)}>{t('Annulla', 'Cancelar')}</Button></div>
        </div>}
        <div className="mt-4">
          {hooks.isLoading ? <LoadingRows n={2} /> : hooks.isError ? <div className="rounded-md border border-destructive/30 p-3 text-sm text-destructive" role="alert"><p>{t('Impossibile caricare i webhook.', 'No se pudieron cargar los webhooks.')}</p><Button className="mt-2" size="sm" variant="outline" onClick={() => hooks.refetch()}>{t('Riprova', 'Reintentar')}</Button></div> : !hooks.data?.length ? <div className="rounded-md border border-dashed border-border p-6 text-center"><Webhook className="mx-auto h-5 w-5 text-muted-foreground" /><p className="mt-2 text-sm font-medium">{t('Nessun webhook registrato', 'No hay webhooks registrados')}</p><p className="mt-1 text-xs text-muted-foreground">{t('Aggiungi una destinazione per configurare la consegna degli eventi.', 'Añade un destino para configurar la entrega de eventos.')}</p></div> :
            <div className="divide-y divide-border">{hooks.data.map((hook) => <article key={hook.id} className="py-4 first:pt-0 last:pb-0" data-testid={`row-webhook-${hook.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{hook.name}</span><span className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] uppercase ${hook.enabled ? 'border-primary/30 text-primary' : 'border-border text-muted-foreground'}`} data-testid={`status-webhook-${hook.id}`}>{hook.enabled ? t('Attivo', 'Activo') : t('Disabilitato', 'Desactivado')}</span></div><code className="mt-1 block break-all font-mono text-[11px] text-muted-foreground">{hook.targetUrl}</code></div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  <Button size="icon" variant="ghost" aria-label={t('Modifica webhook', 'Editar webhook')} onClick={() => { setEditingHook(editingHook === hook.id ? null : hook.id); setEditName(hook.name); setEditUrl(hook.targetUrl); setEditEvents([...hook.eventTypes]); setFormError(''); }} data-testid={`button-edit-webhook-${hook.id}`}><Pencil className="h-4 w-4" /></Button>
                  <Button size="sm" variant="outline" disabled={updateHook.isPending} onClick={() => { const next = !hook.enabled; if (window.confirm(next ? t(`Abilitare il webhook “${hook.name}”? Gli eventi selezionati saranno inviati al target.`, `¿Habilitar el webhook “${hook.name}”? Se enviarán los eventos seleccionados al destino.`) : t(`Disabilitare il webhook “${hook.name}”?`, `¿Deshabilitar el webhook “${hook.name}”?`))) updateHook.mutate({ id: hook.id, body: { enabled: next } }, { onSuccess: () => void refreshHooks(), onError: (error) => toast({ variant: 'destructive', title: errMsg(error) }) }); }} data-testid={`button-toggle-webhook-${hook.id}`}>{hook.enabled ? t('Disabilita', 'Deshabilitar') : t('Abilita', 'Habilitar')}</Button>
                  <Button size="icon" variant="ghost" aria-label={t('Elimina webhook', 'Eliminar webhook')} disabled={deleteHook.isPending} onClick={() => { if (window.confirm(t(`Eliminare il webhook “${hook.name}”?`, `¿Eliminar el webhook “${hook.name}”?`))) deleteHook.mutate(hook.id, { onSuccess: () => void refreshHooks(), onError: (error) => toast({ variant: 'destructive', title: errMsg(error) }) }); }} data-testid={`button-delete-webhook-${hook.id}`}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </div>
              {editingHook === hook.id && <div className="mt-3 space-y-3 rounded-md border border-border bg-muted/20 p-3">
                <Field label={t('Nome', 'Nombre')}><Input value={editName} maxLength={100} onChange={(event) => setEditName(event.target.value)} data-testid={`input-edit-webhook-name-${hook.id}`} /></Field>
                <Field label={t('URL target HTTPS', 'URL de destino HTTPS')}><Input type="url" value={editUrl} maxLength={2000} onChange={(event) => setEditUrl(event.target.value)} data-testid={`input-edit-webhook-url-${hook.id}`} /></Field>
                <fieldset><legend className="mb-2 text-xs font-medium">{t('Eventi', 'Eventos')}</legend><div className="grid gap-2 sm:grid-cols-2">{events.map((event) => <label key={event} className="flex items-start gap-2 text-xs"><input type="checkbox" checked={editEvents.includes(event)} onChange={() => toggleEditEvent(event)} data-testid={`checkbox-edit-webhook-event-${hook.id}-${event}`} /><code className="font-mono">{event}</code></label>)}</div></fieldset>
                {formError && <p className="text-xs text-destructive" role="alert">{formError}</p>}
                <div className="flex gap-2"><Button size="sm" onClick={() => saveWebhookEdit(hook.id)} disabled={updateHook.isPending} data-testid={`button-save-webhook-${hook.id}`}>{updateHook.isPending ? t('Salvataggio...', 'Guardando...') : t('Salva modifiche', 'Guardar cambios')}</Button><Button size="sm" variant="ghost" onClick={() => { setEditingHook(null); setFormError(''); }}>{t('Annulla', 'Cancelar')}</Button></div>
              </div>}
              <div className="mt-2 flex flex-wrap gap-1.5">{hook.eventTypes.map((event) => <span key={event} className="rounded border border-border bg-muted/30 px-2 py-1 font-mono text-[10px] text-muted-foreground">{event}</span>)}</div>
              <p className="mt-2 text-[11px] text-muted-foreground">{t('Ultimo tentativo', 'Último intento')}: {hook.lastAttemptAt ? new Date(hook.lastAttemptAt).toLocaleString(locale) : t('mai', 'nunca')}{hook.lastStatus !== null && <> · HTTP {hook.lastStatus}</>}{hook.lastError && <span className="ml-2 text-destructive">{hook.lastError}</span>}</p>
            </article>)}</div>}
        </div>
      </section>
    </div>
    <section className="panel mt-5 p-5" data-testid="panel-website-lead-sources">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-md border border-primary/25 bg-primary/10 text-primary"><ShieldCheck className="h-4 w-4" /></span><div><h2 className="font-semibold">{t('Moduli del sito', 'Formularios del sitio')}</h2><p className="text-xs text-muted-foreground">{t('Riceve richieste consensuali come anteprime Inbox; non scrive nel CRM.', 'Recibe solicitudes consentidas como vistas previas en Inbox; no escribe en el CRM.')}</p></div></div>
        <Button size="sm" onClick={() => { setWebsiteSourceForm((value) => !value); setFormError(''); }} data-testid="button-new-website-source"><Plus className="mr-1.5 h-3.5 w-3.5" />{t('Aggiungi modulo', 'Añadir formulario')}</Button>
      </div>
      <div className="mt-3 rounded-md border border-border bg-muted/20 p-3 text-xs leading-relaxed text-muted-foreground">
        {t('La sorgente nasce disattivata. Prima dell’attivazione devi verificare il dominio, far revisionare l’informativa e installare il segreto nel backend del sito. Nessun modulo viene pubblicato da qui.', 'La fuente se crea desactivada. Antes de activarla, debes verificar el dominio, revisar el aviso e instalar el secreto en el backend del sitio. Aquí no se publica ningún formulario.')}
      </div>
      {websiteSourceForm && <div className="mt-4 space-y-3 rounded-md border border-border bg-muted/20 p-4">
        <Field label={t('Nome del modulo', 'Nombre del formulario')}><Input value={websiteSourceName} onChange={(event) => setWebsiteSourceName(event.target.value)} maxLength={100} data-testid="input-website-source-name" /></Field>
        <Field label={t('Origine HTTPS esatta', 'Origen HTTPS exacta')}><Input type="url" value={websiteSourceOrigin} onChange={(event) => setWebsiteSourceOrigin(event.target.value)} maxLength={300} placeholder="https://example.com" data-testid="input-website-source-origin" /></Field>
        <Field label={t('Informativa mostrata nel modulo', 'Aviso mostrado en el formulario')}><Textarea rows={4} value={websitePrivacyNotice} onChange={(event) => setWebsitePrivacyNotice(event.target.value)} maxLength={5000} data-testid="input-website-privacy-notice" /></Field>
        <Field label={t('Versione informativa', 'Versión del aviso')}><Input value={websitePrivacyVersion} onChange={(event) => setWebsitePrivacyVersion(event.target.value)} maxLength={50} data-testid="input-website-privacy-version" /></Field>
        {formError && !oneTime && <p className="text-sm text-destructive" role="alert">{formError}</p>}
        <div className="flex gap-2"><Button onClick={submitWebsiteSource} disabled={createWebsiteSource.isPending} data-testid="button-submit-website-source">{createWebsiteSource.isPending ? t('Creazione...', 'Creando...') : t('Crea disattivato', 'Crear desactivado')}</Button><Button variant="ghost" onClick={() => setWebsiteSourceForm(false)}>{t('Annulla', 'Cancelar')}</Button></div>
      </div>}
      <div className="mt-4">
        {websiteSources.isLoading ? <LoadingRows n={2} /> : websiteSources.isError ? <div className="rounded-md border border-destructive/30 p-3 text-sm text-destructive" role="alert"><p>{t('Impossibile caricare i moduli del sito.', 'No se pudieron cargar los formularios del sitio.')}</p><Button className="mt-2" size="sm" variant="outline" onClick={() => websiteSources.refetch()}>{t('Riprova', 'Reintentar')}</Button></div> : !websiteSources.data?.length ? <div className="rounded-md border border-dashed border-border p-5 text-center text-sm text-muted-foreground">{t('Nessun modulo configurato.', 'No hay formularios configurados.')}</div> :
          <div className="divide-y divide-border">{websiteSources.data.map((source) => {
            const checks = websiteSourceChecks[source.id] ?? { domain: false, privacy: false, secret: false };
            return <article key={source.id} className="py-4 first:pt-0 last:pb-0" data-testid={`row-website-source-${source.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{source.name}</span><span className={`rounded-sm border px-2 py-0.5 font-mono text-[10px] uppercase ${source.revokedAt ? 'border-destructive/30 text-destructive' : source.enabled ? 'border-primary/30 text-primary' : 'border-border text-muted-foreground'}`}>{source.revokedAt ? t('Revocato', 'Revocado') : source.enabled ? t('Attivo', 'Activo') : t('Disattivato', 'Desactivado')}</span></div><code className="mt-1 block break-all font-mono text-xs text-muted-foreground">{source.origin}</code><code className="mt-1 block break-all font-mono text-[11px] text-muted-foreground">/api/v1/website-leads/{source.id}</code><p className="mt-1 text-[11px] text-muted-foreground">{t('Informativa', 'Aviso')} {source.privacyNoticeVersion} · {source.privacyNotice}</p></div>
                {!source.revokedAt && <div className="flex shrink-0 gap-2">
                  {source.enabled
                    ? <Button size="sm" variant="outline" disabled={activateWebsiteSource.isPending} onClick={() => setWebsiteSourceActive(source.id, false)}>{t('Metti in pausa', 'Pausar')}</Button>
                    : <Button size="sm" variant="outline" disabled={activateWebsiteSource.isPending || !(checks.domain && checks.privacy && checks.secret)} onClick={() => setWebsiteSourceActive(source.id, true)}>{t('Attiva', 'Activar')}</Button>}
                  <Button size="sm" variant="ghost" disabled={revokeWebsiteSource.isPending} onClick={() => { if (window.confirm(t(`Revocare “${source.name}”? La chiave non sarà più accettata.`, `¿Revocar “${source.name}”? La clave dejará de aceptarse.`))) revokeWebsiteSource.mutate(source.id, { onSuccess: () => void refreshWebsiteSources(), onError: (error) => toast({ variant: 'destructive', title: errMsg(error) }) }); }}>{t('Revoca', 'Revocar')}</Button>
                </div>}
              </div>
              {!source.enabled && !source.revokedAt && <fieldset className="mt-3 space-y-2">
                <legend className="text-xs font-medium">{t('Prerequisiti per attivare', 'Requisitos para activar')}</legend>
                <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={checks.domain} onChange={(event) => setWebsiteSourceChecks((current) => ({ ...current, [source.id]: { ...checks, domain: event.target.checked } }))} />{t('Ho verificato di controllare questo dominio.', 'He verificado que controlo este dominio.')}</label>
                <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={checks.privacy} onChange={(event) => setWebsiteSourceChecks((current) => ({ ...current, [source.id]: { ...checks, privacy: event.target.checked } }))} />{t('L’informativa è stata revisionata e approvata.', 'El aviso se ha revisado y aprobado.')}</label>
                <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={checks.secret} onChange={(event) => setWebsiteSourceChecks((current) => ({ ...current, [source.id]: { ...checks, secret: event.target.checked } }))} />{t('Il segreto è installato solo nel backend del modulo.', 'El secreto está instalado solo en el backend del formulario.')}</label>
              </fieldset>}
            </article>;
          })}</div>}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t('Firma lato server: HMAC-SHA256 di timestamp + punto + nonce + punto + corpo JSON grezzo. Timestamp entro 5 minuti; nonce UUID monouso; massimo 10 richieste al minuto per sorgente. Risposte valide solo per origine configurata.', 'Firma en el servidor: HMAC-SHA256 de timestamp + punto + nonce + punto + cuerpo JSON sin procesar. Timestamp dentro de 5 minutos; nonce UUID de un solo uso; máximo 10 solicitudes por minuto por fuente. Solo se aceptan solicitudes del origen configurado.')}</p>
      {formError && !websiteSourceForm && !oneTime && <p className="mt-2 text-sm text-destructive" role="alert">{formError}</p>}
    </section>
    <section className="mt-5 rounded-md border border-border bg-muted/20 p-4 text-xs leading-relaxed text-muted-foreground">
      <p className="font-medium text-foreground">{t('Sicurezza delle credenziali', 'Seguridad de credenciales')}</p>
      <p className="mt-1">{t('Le chiavi complete e i signing secret non vengono salvati nel browser né mostrati nelle liste. Conserva i segreti in un vault; se una chiave è esposta, revocala subito.', 'Las claves completas y los signing secrets no se guardan en el navegador ni aparecen en las listas. Guarda los secretos en un vault; si una clave queda expuesta, revócala de inmediato.')}</p>
    </section>
  </div>;
}
