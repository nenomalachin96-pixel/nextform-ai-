import { Link, Redirect } from 'wouter';
import { useAuth } from '@clerk/react';
import { ArrowRight, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LangSwitch } from '@/components/lang-switch';
import { Wordmark } from '@/components/wordmark';
import { useI18n } from '@/lib/i18n';

export default function Home() {
  const { t } = useI18n();
  const { isLoaded, isSignedIn } = useAuth();
  if (isLoaded && isSignedIn) return <Redirect to="/dashboard" />;
  const modules = [
    [t('Laboratorio prompt', 'Laboratorio de prompts'), t('Obiettivo, contesto, pubblico, tono, vincoli, formato; versioni e ripristino.', 'Objetivo, contexto, audiencia, tono, restricciones, formato; versiones y restauración.')],
    [t('Agenti testuali', 'Agentes textuales'), t('Istruzioni e contesto per cliente, con test in chat solo se l\'AI è configurata.', 'Instrucciones y contexto por cliente, con chat de prueba solo si la IA está configurada.')],
    [t('Opportunità', 'Oportunidades'), t('Aziende reali con fonte obbligatoria, ricerca e import CSV.', 'Empresas reales con fuente obligatoria, búsqueda e importación CSV.')],
    [t('Clienti e progetti', 'Clientes y proyectos'), t('Anagrafica, stato e scadenze.', 'Registro, estado y vencimientos.')],
    [t('Bozze', 'Borradores'), t('Messaggi e offerte da modelli modificabili. Nulla viene inviato.', 'Mensajes y ofertas desde plantillas editables. No se envía nada.')],
    [t('Connessioni e backup', 'Conexiones y copias'), t('Stato OpenAI, consumo token reale, backup JSON.', 'Estado de OpenAI, consumo real de tokens, copia JSON.')],
  ];
  return (
    <div className="min-h-[100dvh]">
      <header className="flex items-center justify-between border-b border-border px-5 py-4 md:px-10">
        <Wordmark />
        <LangSwitch />
      </header>
      <main className="mx-auto grid max-w-6xl gap-10 px-5 py-12 md:px-10 lg:grid-cols-[1.1fr_1fr] lg:py-20">
        <section className="rise">
           <div className="kicker mb-4">{t('Software di lavoro privato', 'Software de trabajo privado')}</div>
          <h1 className="text-4xl font-extrabold leading-[1.05] tracking-tight md:text-6xl">{t('Il posto di lavoro dell\'agenzia di consulenza AI.', 'El puesto de trabajo de la agencia de consultoría de IA.')}</h1>
          <p className="mt-5 max-w-xl leading-relaxed text-muted-foreground">{t('Ricostruzione operativa originale: prompt, agenti, opportunità, clienti, progetti e bozze in un unico archivio privato. Nessun dato viene mostrato prima dell\'accesso.', 'Reconstrucción operativa original: prompts, agentes, oportunidades, clientes, proyectos y borradores en un único archivo privado. No se muestra ningún dato antes del acceso.')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg" data-testid="button-signin"><Link href="/sign-in">{t('Accedi', 'Acceder')}<ArrowRight className="ml-2 h-4 w-4" /></Link></Button>
            <Button asChild size="lg" variant="outline" data-testid="button-signup"><Link href="/sign-up">{t('Crea accesso', 'Crear acceso')}</Link></Button>
          </div>
        </section>
        <section className="panel rise overflow-hidden" style={{ animationDelay: '120ms' }} data-testid="panel-overview-locked">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Lock className="h-4 w-4 text-primary" />
            <span className="kicker">{t('Panoramica / accesso richiesto', 'Resumen / acceso requerido')}</span>
          </div>
          <ul className="divide-y divide-border">
            {modules.map(([n, d]) => (
              <li key={n} className="flex items-start gap-4 px-4 py-3">
                <span className="mt-0.5 font-mono text-lg text-muted-foreground">--</span>
                <div><div className="text-sm font-semibold">{n}</div><div className="text-xs leading-relaxed text-muted-foreground">{d}</div></div>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
