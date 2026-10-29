import { RecordManager } from '@/components/record-manager';
import { projectStatuses } from '@/lib/records';

export default function Projects() {
  return (
    <RecordManager kind="project" showDocuments testid="project" withClient kicker={['Esecuzione', 'Ejecución']} heading={['Progetti', 'Proyectos']}
      desc={['Progetti collegati ai clienti, con stato e scadenza.', 'Proyectos vinculados a clientes, con estado y fecha límite.']}
      newLabel={['Nuovo progetto', 'Nuevo proyecto']} emptyTitle={['Nessun progetto', 'Ningún proyecto']}
      emptyDesc={['Crea un progetto e collegalo a un cliente.', 'Crea un proyecto y vincúlalo a un cliente.']}
      fields={[
        { key: 'title', label: ['Titolo', 'Título'], required: true },
        { key: 'status', label: ['Stato', 'Estado'], options: projectStatuses },
        { key: 'dueDate', label: ['Scadenza', 'Fecha límite'], type: 'date' },
        { key: 'content', label: ['Descrizione', 'Descripción'], type: 'textarea' },
      ]} />
  );
}
