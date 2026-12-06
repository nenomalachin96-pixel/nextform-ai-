import type { ComponentType } from 'react';
import { Link } from 'wouter';
import { motion } from 'framer-motion';
import {
  Bot, CalendarCheck, Files, FlaskConical, FolderKanban, Inbox, LayoutDashboard, MessagesSquare, PenLine, Plug, Radar,
  Share2, ShieldCheck, Target, TrendingUp, Users, Webhook, type LucideProps,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { Logo3D } from '@/components/logo-3d';

const G = [
  'linear-gradient(137deg, #FFFFFF 0%, #7DE9FB 45%, #06D8F8 100%)',
  'linear-gradient(137deg, #06D8F8 0%, #A5E8FF 45%, #4D9EEB 100%)',
  'linear-gradient(137deg, #4D9EEB 0%, #B9CCFF 45%, #3956AC 100%)',
  'linear-gradient(137deg, #2EB8A0 0%, #A7F3E4 45%, #06D8F8 100%)',
  'linear-gradient(137deg, #3956AC 0%, #9FB4F0 45%, #06D8F8 100%)',
];

type Feature = {
  href: string;
  icon: ComponentType<LucideProps>;
  tag: [string, string];
  title: [string, string];
  description: [string, string];
};

const features: Feature[] = [
  { href: '/dashboard', icon: LayoutDashboard, tag: ['Overview', 'Resumen'], title: ['Dashboard', 'Dashboard'], description: ['Una visione unica sul business: KPI, pipeline e attività del giorno in tempo reale.', 'Una visión única del negocio: KPI, pipeline y actividades del día en tiempo real.'] },
  { href: '/clients', icon: Users, tag: ['CRM', 'CRM'], title: ['Clienti', 'Clientes'], description: ['Anagrafiche complete con documenti, storico e contatti, archiviate in modo sicuro.', 'Fichas completas con documentos, historial y contactos, guardadas de forma segura.'] },
  { href: '/opportunities', icon: TrendingUp, tag: ['Pipeline', 'Pipeline'], title: ['Opportunità', 'Oportunidades'], description: ['Segui ogni trattativa fase per fase e prevedi il fatturato con chiarezza.', 'Sigue cada negociación fase a fase y prevé la facturación con claridad.'] },
  { href: '/projects', icon: FolderKanban, tag: ['Delivery', 'Entrega'], title: ['Progetti', 'Proyectos'], description: ['Organizza i lavori acquisiti, le scadenze e i deliverable in un unico flusso.', 'Organiza los trabajos conseguidos, plazos y entregables en un único flujo.'] },
  { href: '/activities', icon: CalendarCheck, tag: ['Task', 'Tareas'], title: ['Attività', 'Actividades'], description: ['Promemoria, chiamate e follow-up sincronizzati col calendario, senza dimenticanze.', 'Recordatorios, llamadas y seguimientos sincronizados con el calendario, sin olvidos.'] },
  { href: '/lead-inbox', icon: Inbox, tag: ['Lead', 'Leads'], title: ['Inbox contatti', 'Bandeja de contactos'], description: ['Tutti i contatti in entrata in una sola casella, qualificati e pronti da gestire.', 'Todos los contactos entrantes en una sola bandeja, cualificados y listos para gestionar.'] },
  { href: '/business-scraper', icon: Radar, tag: ['Growth', 'Growth'], title: ['Business Scraper', 'Business Scraper'], description: ['Trova nuove aziende target per settore e zona e trasformale in lead in un clic.', 'Encuentra nuevas empresas objetivo por sector y zona y conviértelas en leads en un clic.'] },
  { href: '/acquisition-strategy', icon: Target, tag: ['Growth', 'Growth'], title: ['Strategia di acquisizione', 'Estrategia de adquisición'], description: ["Piani di acquisizione clienti generati dall'AI, su misura per il tuo mercato.", 'Planes de captación de clientes generados por IA, a medida de tu mercado.'] },
  { href: '/social', icon: Share2, tag: ['Social', 'Social'], title: ['Social', 'Social'], description: ['Pianifica e prepara i contenuti per i tuoi canali social da un unico posto.', 'Planifica y prepara el contenido de tus canales sociales desde un único lugar.'] },
  { href: '/agents', icon: Bot, tag: ['AI', 'IA'], title: ['Agenti AI', 'Agentes IA'], description: ['Agenti autonomi configurabili che lavorano sui tuoi dati e sui tuoi processi.', 'Agentes autónomos configurables que trabajan con tus datos y tus procesos.'] },
  { href: '/agents', icon: MessagesSquare, tag: ['AI', 'IA'], title: ["Chat con l'agente", 'Chat con el agente'], description: ['Chiedi, analizza e agisci parlando con il tuo assistente dentro il CRM.', 'Pregunta, analiza y actúa hablando con tu asistente dentro del CRM.'] },
  { href: '/prompts', icon: FlaskConical, tag: ['AI', 'IA'], title: ['Laboratorio prompt', 'Laboratorio de prompts'], description: ['Crea, prova e salva i prompt per ruolo: la libreria che guida i tuoi agenti.', 'Crea, prueba y guarda prompts por rol: la biblioteca que guía a tus agentes.'] },
  { href: '/drafts', icon: PenLine, tag: ['Email', 'Email'], title: ['Bozze', 'Borradores'], description: ["Bozze email generate dall'AI, con la tua firma, da rivedere e inviare.", 'Borradores de email generados por IA, con tu firma, para revisar y enviar.'] },
  { href: '/documents', icon: Files, tag: ['Archivio', 'Archivo'], title: ['Documenti', 'Documentos'], description: ['Archivio sicuro di file e allegati collegati a clienti, progetti e opportunità.', 'Archivo seguro de ficheros y adjuntos vinculados a clientes, proyectos y oportunidades.'] },
  { href: '/connections', icon: Plug, tag: ['Integrazioni', 'Integraciones'], title: ['Connessioni', 'Conexiones'], description: ['Collega email, Outlook, Instagram e gli altri strumenti che usi ogni giorno.', 'Conecta email, Outlook, Instagram y las demás herramientas que usas cada día.'] },
  { href: '/api-webhooks', icon: Webhook, tag: ['Dev', 'Dev'], title: ['API e webhook', 'API y webhooks'], description: ['Integra NEXTFORM con i tuoi sistemi tramite API e webhook monitorati.', 'Integra NEXTFORM con tus sistemas mediante API y webhooks monitorizados.'] },
  { href: '/settings', icon: ShieldCheck, tag: ['Sicurezza', 'Seguridad'], title: ['Accessi e impostazioni', 'Accesos y ajustes'], description: ['Utenti, ruoli, backup e configurazioni della piattaforma sotto pieno controllo.', 'Usuarios, roles, copias de seguridad y configuración de la plataforma bajo control.'] },
];

function FeatureCard({ feature, gradient, delay, pick }: { feature: Feature; gradient: string; delay: number; pick: (v: [string, string]) => string }) {
  const Icon = feature.icon;
  return (
    <motion.article
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ duration: 0.8, ease: 'easeOut', delay }}
      whileHover={{ y: -4, transition: { duration: 0.3 } }}
      className="relative flex flex-col justify-start items-start w-full max-w-[260px] md:max-w-[300px] group mx-auto"
    >
      <div
        aria-hidden
        className="absolute w-full h-[260px] md:h-[300px] opacity-50 rounded-[40px] pointer-events-none transition-opacity duration-500 group-hover:opacity-80"
        style={{ background: gradient, filter: 'blur(45px)' }}
      />
      <Link
        href={feature.href}
        className="relative block self-stretch h-[260px] md:h-[300px] rounded-[40px] z-10 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06D8F8]"
        style={{ border: '8px solid transparent', background: `linear-gradient(#0C111D, #0C111D) padding-box, ${gradient} border-box` }}
      >
        <div className="w-full h-full p-7 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div className="text-white/90"><Icon size={32} strokeWidth={2.5} aria-hidden /></div>
            <span className="font-mono text-[11px] tracking-[0.18em] uppercase text-[#06D8F8]/80">{pick(feature.tag)}</span>
          </div>
          <div>
            <h3 className="text-white font-medium text-xl mb-3 tracking-tight line-clamp-2">{pick(feature.title)}</h3>
            <p className="text-[hsl(215_18%_64%)] text-[14px] leading-[1.6] font-normal line-clamp-3 selection:bg-cyan-400/20">{pick(feature.description)}</p>
          </div>
        </div>
      </Link>
    </motion.article>
  );
}

export default function Platform() {
  const { t } = useI18n();
  const pick = (v: [string, string]) => t(v[0], v[1]);
  return (
    <div className="min-h-screen rounded-3xl bg-[#070B13] flex flex-col items-center justify-center p-6 md:p-12 font-sans">
      <div className="flex flex-col items-center text-center mb-14">
        <Logo3D size={140} depth={10} interactive className="mb-8" />
        <span className="font-mono text-[12px] tracking-[0.2em] uppercase text-[#06D8F8]">{t('NEXTFORM AI · Piattaforma', 'NEXTFORM AI · Plataforma')}</span>
        <h1 className="mt-4 text-white font-semibold text-3xl md:text-4xl tracking-tight">
          {t('Tutto il tuo business, un solo sistema intelligente', 'Todo tu negocio, un solo sistema inteligente')}
        </h1>
        <p className="mt-4 text-[hsl(215_18%_64%)] text-[15px] max-w-[560px]">
          {t("CRM, acquisizione clienti, agenti AI e automazioni in un'unica piattaforma.", 'CRM, captación de clientes, agentes IA y automatizaciones en una única plataforma.')}
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-3 gap-y-10 md:gap-y-12 w-full max-w-[936px]">
        {features.map((f, i) => (
          <FeatureCard key={f.title[0]} feature={f} gradient={G[i % G.length]} delay={0.1 * ((i % 3) + 1)} pick={pick} />
        ))}
      </div>
    </div>
  );
}
