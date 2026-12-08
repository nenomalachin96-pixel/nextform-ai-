import { RecordManager } from '@/components/record-manager';

export default function Clients() {
  return (
    <RecordManager kind="client" showDocuments clientWorkspace testid="client" kicker={['Anagrafica', 'Registro']} heading={['Clienti', 'Clientes']}
      desc={['Gestisci clienti e relazioni.', 'Gestiona clientes y relaciones.']}
      newLabel={['Nuovo cliente', 'Nuevo cliente']} emptyTitle={['Nessun cliente registrato', 'Ningún cliente registrado']}
      emptyDesc={['Aggiungi il primo cliente per collegarlo a progetti, agenti e bozze.', 'Añade el primer cliente para vincularlo a proyectos, agentes y borradores.']}
      meta={(r) => [r.contact, r.email, r.phone, r.sector, r.website, r.instagram ? '@' + r.instagram : ''].filter(Boolean).join(' / ')}
      fields={[
        { key: 'title', label: ['Nome azienda', 'Nombre de empresa'], required: true },
        { key: 'contact', label: ['Referente', 'Persona de contacto'] },
        { key: 'email', label: ['Email', 'Correo electrónico'], type: 'email' },
        { key: 'phone', label: ['Telefono', 'Teléfono'], type: 'tel' },
        { key: 'website', label: ['Sito web', 'Sitio web'], type: 'url' },
        { key: 'instagram', label: ['Profilo Instagram (@nome o link)', 'Perfil de Instagram (@nombre o enlace)'] },
        { key: 'sector', label: ['Settore', 'Sector'] },
        { key: 'area', label: ['Area', 'Zona'] },
        { key: 'content', label: ['Note', 'Notas'], type: 'textarea' },
      ]} />
  );
}
