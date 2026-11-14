import type { ReactNode } from 'react';
import { ArrowUpRight, BriefcaseBusiness, CalendarClock, CheckCircle2, FileText, FolderKanban, Mail, MessageSquareText, Phone, Plus, RefreshCw, Search, UserRound } from 'lucide-react';
import type { ActivityListItem, OpportunityTimelineEntry, WorkRecord } from '@workspace/api-client-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/lib/i18n';

export type ClientWorkspaceSection = 'profile' | 'opportunities' | 'timeline' | 'activities' | 'documents' | 'projects' | 'agent';
export type ClientTimelineEntry = OpportunityTimelineEntry & { opportunityId: string; opportunityTitle: string };

type Props = {
  client: WorkRecord;
  opportunities: WorkRecord[];
  timeline: ClientTimelineEntry[];
  failedTimelines: { opportunityId: string; opportunityTitle: string; isFetching: boolean }[];
  activities: ActivityListItem[];
  projects: WorkRecord[];
  agents: WorkRecord[];
  activeSection: ClientWorkspaceSection;
  onSectionChange: (section: ClientWorkspaceSection) => void;
  search: string;
  onSearchChange: (value: string) => void;
  documentsCount: number;
  isLoading: boolean;
  isTimelineLoading: boolean;
  dataError: boolean;
  onRetry: () => void;
  onRefreshTimeline: () => void;
  onRetryTimeline: (opportunityId: string) => void;
  profileContent: ReactNode;
  documentsContent: ReactNode;
  onNewOpportunity: () => void;
  onNewActivity: () => void;
  onUploadDocument: () => void;
  onOpenAgent: () => void;
  onSelectAgent: (agentId: string) => void;
  onOpenOpportunity: (opportunityId: string) => void;
  onOpenProject: (projectId: string) => void;
};

const stageLabels: Record<string, [string, string]> = {
  new: ['Nuova', 'Nueva'],
  qualified: ['Qualificata', 'Cualificada'],
  contact_due: ['Contatto da fare', 'Contacto pendiente'],
  conversation: ['In dialogo', 'En conversación'],
  proposal_sent: ['Proposta inviata', 'Propuesta enviada'],
  negotiation: ['Negoziazione', 'Negociación'],
  won: ['Vinta', 'Ganada'],
  lost: ['Persa', 'Perdida'],
};

function searchable(record: WorkRecord) {
  return [record.title, record.contact, record.email, record.phone, record.sector, record.area, record.status,
    record.need, record.interestedService, record.nextAction, record.content].filter(Boolean).join(' ').toLocaleLowerCase();
}

export function ClientWorkspace({
  client, opportunities, activities, projects, agents, activeSection, onSectionChange,
  timeline, failedTimelines, isTimelineLoading,
  search, onSearchChange, documentsCount, isLoading, dataError, onRetry, onRefreshTimeline, onRetryTimeline, profileContent, documentsContent,
  onNewOpportunity, onNewActivity, onUploadDocument, onOpenAgent, onSelectAgent, onOpenOpportunity, onOpenProject,
}: Props) {
  const { t, locale } = useI18n();
  const term = search.trim().toLocaleLowerCase();
  const filteredOpportunities = opportunities.filter((item) => !term || searchable(item).includes(term));
  const opportunityIds = new Set(opportunities.map((item) => item.id));
  const filteredActivities = activities.filter((item) =>
    opportunityIds.has(item.opportunityId) &&
    (!term || [item.title, item.description, item.opportunityTitle, item.status, item.priority].join(' ').toLocaleLowerCase().includes(term)),
  );
  const filteredTimeline = timeline.filter((entry) =>
    !term || [entry.title, entry.description, entry.opportunityTitle, entry.fromStage, entry.toStage]
      .filter(Boolean).join(' ').toLocaleLowerCase().includes(term),
  );
  const filteredProjects = projects.filter((item) => !term || searchable(item).includes(term));
  const filteredAgents = agents.filter((item) => !term || searchable(item).includes(term));
  const openActivities = activities.filter((item) => item.status === 'open').length;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const stageLabel = (status?: string) => status ? t(...(stageLabels[status] ?? [status, status])) : '';
  const dateLabel = (value?: string) => value
    ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(locale)
    : '';
  const activityTone = (activity: ActivityListItem) => {
    if (activity.status === 'completed') return 'text-muted-foreground';
    if (activity.dueDate.slice(0, 10) < today) return 'border-destructive/40 bg-destructive/5';
    if (activity.dueDate.slice(0, 10) === today) return 'border-primary/30 bg-primary/5';
    return '';
  };

  return (
    <div className="space-y-4" data-testid="client-workspace">
      <div className="rounded-md border border-border bg-muted/20 px-3 py-2">
        <p className="truncate text-sm font-semibold">{client.title}</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {client.contact && <span className="inline-flex items-center gap-1"><UserRound className="h-3 w-3" />{client.contact}</span>}
          {client.email && <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3" />{client.email}</span>}
          {client.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{client.phone}</span>}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onNewOpportunity} data-testid="button-client-new-opportunity">
          <Plus className="mr-1.5 h-4 w-4" />{t('Nuova opportunità', 'Nueva oportunidad')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onNewActivity} data-testid="button-client-new-activity">
          <CalendarClock className="mr-1.5 h-4 w-4" />{t('Nuova attività', 'Nueva actividad')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onUploadDocument} data-testid="button-client-upload-document">
          <FileText className="mr-1.5 h-4 w-4" />{t('Carica documento', 'Subir documento')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onOpenAgent} disabled={agents.length === 0} data-testid="button-client-open-agent">
          <MessageSquareText className="mr-1.5 h-4 w-4" />{t('Apri agente', 'Abrir agente')}
        </Button>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={search} onChange={(event) => onSearchChange(event.target.value)}
          className="pl-9" placeholder={t('Cerca nelle sezioni del cliente…', 'Buscar en las secciones del cliente…')}
          aria-label={t('Cerca nelle sezioni del cliente', 'Buscar en las secciones del cliente')} data-testid="input-client-workspace-search" />
      </div>
      {dataError && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
        <span>{t('Alcuni dati collegati non sono stati caricati.', 'No se pudieron cargar algunos datos vinculados.')}</span>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('Riprova', 'Reintentar')}</Button>
      </div>}

      <Tabs value={activeSection} onValueChange={(value) => onSectionChange(value as ClientWorkspaceSection)}>
        <TabsList className="h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="profile">{t('Dati', 'Datos')}</TabsTrigger>
          <TabsTrigger value="opportunities">{t('Opportunità', 'Oportunidades')} <Badge variant="secondary" className="ml-1.5">{opportunities.length}</Badge></TabsTrigger>
          <TabsTrigger value="timeline">
            {t('Cronologia', 'Cronología')}
            <Badge variant="secondary" className="ml-1.5">{timeline.length}</Badge>
            {failedTimelines.length > 0 && <Badge variant="destructive" className="ml-1.5"
              title={t('Cronologie non caricate', 'Historiales sin cargar')}
              aria-label={t(`Cronologie non caricate: ${failedTimelines.length}`, `Historiales sin cargar: ${failedTimelines.length}`)}>
              {failedTimelines.length}
            </Badge>}
          </TabsTrigger>
          <TabsTrigger value="activities">{t('Attività', 'Actividades')} <Badge variant="secondary" className="ml-1.5">{openActivities}</Badge></TabsTrigger>
          <TabsTrigger value="documents">{t('Documenti', 'Documentos')} <Badge variant="secondary" className="ml-1.5">{documentsCount}</Badge></TabsTrigger>
          <TabsTrigger value="projects">{t('Progetti', 'Proyectos')} <Badge variant="secondary" className="ml-1.5">{projects.length}</Badge></TabsTrigger>
          <TabsTrigger value="agent">{t('Agente', 'Agente')} <Badge variant="secondary" className="ml-1.5">{agents.length}</Badge></TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="pt-4">
          {profileContent}
        </TabsContent>

        <TabsContent value="opportunities" className="pt-4">
          {isLoading ? <p className="text-sm text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p> :
            filteredOpportunities.length ? <ul className="divide-y divide-border rounded-md border border-border">
              {filteredOpportunities.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-3" data-testid={`client-opportunity-${item.id}`}>
                  <BriefcaseBusiness className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="truncate text-xs text-muted-foreground">{[item.contact, item.nextAction].filter(Boolean).join(' · ')}</p>
                  </div>
                  {item.status && <Badge variant="outline">{stageLabel(item.status)}</Badge>}
                  {item.nextActionDate && <span className="text-xs text-muted-foreground">{dateLabel(item.nextActionDate)}</span>}
                  <Button type="button" size="sm" variant="outline" onClick={() => onOpenOpportunity(item.id)} data-testid={`button-open-client-opportunity-${item.id}`}>
                    {t('Apri', 'Abrir')} <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul> : <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              {term ? t('Nessuna opportunità corrisponde alla ricerca.', 'Ninguna oportunidad coincide con la búsqueda.') : t('Nessuna opportunità collegata a questo cliente.', 'No hay oportunidades vinculadas a este cliente.')}
            </p>}
        </TabsContent>

        <TabsContent value="timeline" className="pt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {t('Aggiornamento automatico ogni 15 secondi; puoi anche aggiornare manualmente.', 'Actualización automática cada 15 segundos; también puedes actualizar manualmente.')}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={onRefreshTimeline} data-testid="button-refresh-client-timeline">
              <RefreshCw className="mr-1.5 h-4 w-4" />{t('Aggiorna cronologia', 'Actualizar cronología')}
            </Button>
          </div>
          {failedTimelines.length > 0 && <ul className="mb-3 space-y-2" data-testid="client-timeline-failures">
            {failedTimelines.map((failed) => (
              <li key={failed.opportunityId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert" data-testid={`client-timeline-error-${failed.opportunityId}`}>
                <span>{t(
                  `La cronologia di ${failed.opportunityTitle} non è stata caricata.`,
                  `No se pudo cargar el historial de ${failed.opportunityTitle}.`,
                )}</span>
                <Button type="button" size="sm" variant="outline" disabled={failed.isFetching}
                  onClick={() => onRetryTimeline(failed.opportunityId)} data-testid={`button-retry-client-timeline-${failed.opportunityId}`}>
                  <RefreshCw className="mr-1.5 h-4 w-4" />{t('Riprova cronologia', 'Reintentar historial')}
                </Button>
              </li>
            ))}
          </ul>}
          {isTimelineLoading && timeline.length === 0 ? <p className="text-sm text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p> :
            filteredTimeline.length ? <ol className="relative ml-2 space-y-0 border-l border-border pl-5" data-testid="client-commercial-timeline">
              {filteredTimeline.map((entry) => (
                <li key={`${entry.opportunityId}-${entry.id}`} className="relative pb-3 last:pb-0" data-testid={`client-timeline-entry-${entry.id}`}>
                  <span className={`absolute -left-[25px] top-2 h-2.5 w-2.5 rounded-full border-2 ${entry.entryType === 'activity' ? 'border-primary bg-primary/20' : 'border-muted-foreground/50 bg-background'}`} />
                  <article className="rounded-md border border-border bg-card/60 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{entry.entryType === 'stage_change'
                          ? <>{entry.fromStage ? stageLabel(entry.fromStage) : t('Creata', 'Creada')} <span className="px-1 text-muted-foreground">→</span>{entry.toStage ? stageLabel(entry.toStage) : '—'}</>
                          : entry.title}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{entry.opportunityTitle}</p>
                        {entry.description && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{entry.description}</p>}
                      </div>
                      <Button type="button" size="sm" variant="outline" onClick={() => onOpenOpportunity(entry.opportunityId)} data-testid={`button-open-timeline-opportunity-${entry.id}`}>
                        {t('Apri opportunità', 'Abrir oportunidad')} <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <p className="mt-2 font-mono text-[10px] text-muted-foreground">
                      {new Date(entry.occurredAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </article>
                </li>
              ))}
            </ol> : failedTimelines.length ? null : <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground" data-testid="empty-client-timeline">
              {term ? t('Nessun elemento della cronologia corrisponde alla ricerca.', 'Ningún elemento de la cronología coincide con la búsqueda.') : t('Nessuna attività o transizione di fase registrata per questo cliente.', 'No hay actividad ni cambios de etapa registrados para este cliente.')}
            </p>}
        </TabsContent>

        <TabsContent value="activities" className="pt-4">
          {isLoading ? <p className="text-sm text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p> :
            filteredActivities.length ? <ul className="space-y-2">
              {filteredActivities.map((item) => (
                <li key={item.id} className={`rounded-md border border-border p-3 ${activityTone(item)}`} data-testid={`client-activity-${item.id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    {item.status === 'completed' ? <CheckCircle2 className="h-4 w-4 text-muted-foreground" /> : <CalendarClock className="h-4 w-4 text-primary" />}
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
                    <Badge variant={item.status === 'completed' ? 'secondary' : 'outline'}>{item.status === 'completed' ? t('Completata', 'Completada') : t('Aperta', 'Abierta')}</Badge>
                    <span className="text-xs text-muted-foreground">{dateLabel(item.dueDate)}</span>
                  </div>
                  <p className="mt-1 pl-6 text-xs text-muted-foreground">{item.opportunityTitle} · {t(item.priority === 'high' ? 'Alta priorità' : item.priority === 'low' ? 'Bassa priorità' : 'Priorità normale', item.priority === 'high' ? 'Prioridad alta' : item.priority === 'low' ? 'Prioridad baja' : 'Prioridad normal')}</p>
                  {item.description && <p className="mt-1 pl-6 text-sm">{item.description}</p>}
                </li>
              ))}
            </ul> : <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              {term ? t('Nessuna attività corrisponde alla ricerca.', 'Ninguna actividad coincide con la búsqueda.') : opportunities.length ? t('Nessuna attività collegata alle opportunità di questo cliente.', 'No hay actividades vinculadas a las oportunidades de este cliente.') : t('Crea prima un’opportunità per collegare un’attività.', 'Crea primero una oportunidad para vincular una actividad.')}
            </p>}
        </TabsContent>

        <TabsContent value="documents" className="pt-4">{documentsContent}</TabsContent>

        <TabsContent value="projects" className="pt-4">
          {isLoading ? <p className="text-sm text-muted-foreground">{t('Caricamento…', 'Cargando…')}</p> :
            filteredProjects.length ? <ul className="divide-y divide-border rounded-md border border-border">
              {filteredProjects.map((item) => (
                <li key={item.id} className="flex items-center gap-3 px-3 py-3" data-testid={`client-project-${item.id}`}>
                  <FolderKanban className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
                  {item.status && <Badge variant="outline">{item.status}</Badge>}
                  {item.dueDate && <span className="text-xs text-muted-foreground">{dateLabel(item.dueDate)}</span>}
                  <Button type="button" size="sm" variant="outline" onClick={() => onOpenProject(item.id)} data-testid={`button-open-client-project-${item.id}`}>
                    {t('Apri', 'Abrir')} <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul> : <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              {term ? t('Nessun progetto corrisponde alla ricerca.', 'Ningún proyecto coincide con la búsqueda.') : t('Nessun progetto collegato a questo cliente.', 'No hay proyectos vinculados a este cliente.')}
            </p>}
        </TabsContent>

        <TabsContent value="agent" className="space-y-3 pt-4">
          <p className="text-sm text-muted-foreground">{t('La chat include i dati di questo cliente come contesto di riferimento.', 'El chat incluye los datos de este cliente como contexto de referencia.')}</p>
          {filteredAgents.length ? <ul className="divide-y divide-border rounded-md border border-border">
            {filteredAgents.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-3">
                <UserRound className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.title}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => onSelectAgent(item.id)} data-testid={`button-open-client-agent-${item.id}`}>
                  {t('Apri chat', 'Abrir chat')} <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul> : <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            {term ? t('Nessun agente corrisponde alla ricerca.', 'Ningún agente coincide con la búsqueda.') : t('Non ci sono agenti conversazionali collegabili.', 'No hay agentes conversacionales disponibles.')}
          </p>}
        </TabsContent>
      </Tabs>
    </div>
  );
}
