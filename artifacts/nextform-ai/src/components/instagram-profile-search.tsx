import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, LoaderCircle, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n';

type DiscoveredProfile = {
  username: string;
  name: string | null;
  biography: string | null;
  website: string | null;
  profilePictureUrl: string | null;
  followers: number | null;
  following: number | null;
  mediaCount: number | null;
  recentMedia: Array<{ permalink: string | null; caption: string | null; timestamp: string | null; likes: number | null; comments: number | null }>;
};

type ClientRecord = { id: string; kind: string; title: string; instagram?: string } & Record<string, unknown>;

const ERRORS: Record<string, [string, string]> = {
  INSTAGRAM_PROFILE_NOT_FOUND: ['Profilo non trovato, oppure non è un account Business/Creator (i profili personali non sono leggibili).', 'Perfil no encontrado o no es una cuenta Business/Creator (los perfiles personales no se pueden leer).'],
  INVALID_INSTAGRAM_USERNAME: ['Nome utente non valido.', 'Nombre de usuario no válido.'],
  INSTAGRAM_NOT_CONNECTED: ['Collega prima Instagram.', 'Conecta Instagram primero.'],
  META_PERMISSION_REQUIRED: ['Permesso Meta mancante: ricollega Instagram.', 'Falta un permiso de Meta: vuelve a conectar Instagram.'],
  META_TOKEN_EXPIRED: ['Accesso Meta scaduto: ricollega Instagram.', 'Acceso de Meta caducado: vuelve a conectar Instagram.'],
};

async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    return typeof body?.error === 'string' ? body.error : typeof body?.code === 'string' ? body.code : 'REQUEST_FAILED';
  } catch {
    return 'REQUEST_FAILED';
  }
}

export function InstagramProfileSearch({ initialUsername = '' }: { initialUsername?: string }) {
  const { t, locale } = useI18n();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState(initialUsername);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<DiscoveredProfile | null>(null);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [clientId, setClientId] = useState('');
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/records?kind=client', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: ClientRecord[]) => setClients(Array.isArray(rows) ? rows : []))
      .catch(() => setClients([]));
  }, []);

  const errorText = (code: string) => {
    const known = ERRORS[code];
    return known ? t(known[0], known[1]) : t('Ricerca non riuscita: ', 'Búsqueda fallida: ') + code;
  };

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!username.trim()) return;
    setLoading(true); setError(null); setProfile(null); setLinked(null);
    try {
      const response = await fetch(`/api/social/instagram/lookup?username=${encodeURIComponent(username.trim())}`, { credentials: 'same-origin' });
      if (!response.ok) { setError(await readError(response)); return; }
      const found: DiscoveredProfile = await response.json();
      setProfile(found);
      const match = clients.find((c) => c.instagram === found.username);
      if (match) setClientId(match.id);
    } catch {
      setError('META_API_UNAVAILABLE');
    } finally {
      setLoading(false);
    }
  };

  const linkToClient = async () => {
    const client = clients.find((c) => c.id === clientId);
    if (!client || !profile) return;
    setLinking(true); setError(null);
    try {
      const response = await fetch(`/api/records/${encodeURIComponent(client.id)}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...client, instagram: profile.username }),
      });
      if (!response.ok) { setError(await readError(response)); return; }
      const saved: ClientRecord = await response.json();
      setClients((list) => list.map((c) => (c.id === saved.id ? saved : c)));
      setLinked(client.title);
      await queryClient.invalidateQueries();
    } catch {
      setError('REQUEST_FAILED');
    } finally {
      setLinking(false);
    }
  };

  const fmt = (n: number | null) => (n === null ? '—' : n.toLocaleString(locale));

  return (
    <section className="mt-4 rounded-md border border-border bg-card/70 p-4" data-testid="instagram-profile-search">
      <h3 className="text-sm font-medium">{t('Cerca profilo Instagram', 'Buscar perfil de Instagram')}</h3>
      <p className="mt-1 text-xs text-muted-foreground">
        {t('Nome utente esatto di un account Business o Creator. I profili personali non sono consultabili tramite Meta.',
          'Nombre de usuario exacto de una cuenta Business o Creator. Los perfiles personales no se pueden consultar con Meta.')}
      </p>
      <form className="mt-3 flex gap-2" onSubmit={search}>
        <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="@nomeutente" maxLength={200}
          data-testid="input-instagram-search" />
        <Button type="submit" size="sm" disabled={loading || !username.trim()} data-testid="button-instagram-search">
          {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        </Button>
      </form>
      {error && <p className="mt-2 text-xs text-destructive" role="alert">{errorText(error)}</p>}
      {profile && (
        <div className="mt-3 border-t border-border pt-3" data-testid="instagram-search-result">
          <div className="flex items-center gap-3">
            {profile.profilePictureUrl && <img src={profile.profilePictureUrl} alt="" className="h-12 w-12 rounded-full object-cover" referrerPolicy="no-referrer" />}
            <div className="min-w-0">
              <a href={`https://www.instagram.com/${profile.username}/`} target="_blank" rel="noreferrer"
                className="flex items-center gap-1 text-sm font-medium hover:underline">
                @{profile.username} <ExternalLink className="h-3 w-3" />
              </a>
              {profile.name && <div className="text-xs text-muted-foreground">{profile.name}</div>}
            </div>
          </div>
          {profile.biography && <p className="mt-2 whitespace-pre-line text-xs">{profile.biography}</p>}
          {profile.website && <a href={profile.website} target="_blank" rel="noreferrer" className="mt-1 block break-all text-xs text-primary hover:underline">{profile.website}</a>}
          <dl className="mt-2 grid grid-cols-3 gap-2">
            {([[t('Follower', 'Seguidores'), profile.followers], [t('Seguiti', 'Seguidos'), profile.following], [t('Post', 'Publicaciones'), profile.mediaCount]] as const).map(([label, value]) => (
              <div key={label} className="rounded border border-border p-2">
                <dt className="text-[10px] text-muted-foreground">{label}</dt>
                <dd className="font-mono text-sm">{fmt(value)}</dd>
              </div>
            ))}
          </dl>
          {profile.recentMedia.length > 0 && (
            <ul className="mt-3 space-y-1">
              {profile.recentMedia.map((media, index) => (
                <li key={media.permalink ?? index} className="text-xs">
                  {media.permalink
                    ? <a href={media.permalink} target="_blank" rel="noreferrer" className="hover:underline">{media.caption?.slice(0, 90) || t('Post', 'Publicación')}</a>
                    : media.caption?.slice(0, 90)}
                  <span className="ml-1 text-muted-foreground">
                    {media.timestamp ? new Date(media.timestamp).toLocaleDateString(locale) : ''} · ♥ {fmt(media.likes)} · 💬 {fmt(media.comments)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select className="h-9 min-w-[12rem] flex-1 rounded-md border border-border bg-background px-2 text-sm"
              value={clientId} onChange={(e) => { setClientId(e.target.value); setLinked(null); }} data-testid="select-instagram-client">
              <option value="">{t('Scegli un cliente…', 'Elige un cliente…')}</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.title}{c.instagram ? ` (@${c.instagram})` : ''}</option>)}
            </select>
            <Button size="sm" variant="secondary" disabled={!clientId || linking} onClick={linkToClient} data-testid="button-instagram-link-client">
              {linking && <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {t('Collega al cliente', 'Vincular al cliente')}
            </Button>
          </div>
          {linked && <p className="mt-2 text-xs text-primary">{t('Profilo collegato a ', 'Perfil vinculado a ')}{linked}.</p>}
        </div>
      )}
    </section>
  );
}
