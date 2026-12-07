# Despliegue en Railway

Un solo servicio: la API Express sirve también el frontend compilado (`/api/*` → API, el resto → SPA).
La configuración vive en los ajustes del servicio en Railway (config-as-code `railway.json` está obsoleto y deja de leerse el 1-1-2027):

| Ajuste (Configuración) | Valor |
|---|---|
| Constructor | Railpack |
| Comando de compilación | `pnpm run build:deploy` |
| Comando de pre-despliegue | `pnpm run db:migrate` |
| Comando de inicio | `pnpm run start` |
| Ruta de comprobación de salud | `/api/healthz` |
| Directorio raíz | vacío (raíz del repo) — un único servicio, no uno por paquete |

## 1. Proyecto
1. railway.com → **New Project → Deploy from GitHub repo** → `nextform-ai-`.
2. En el mismo proyecto: **+ New → Database → PostgreSQL**.

## 2. Variables del servicio (pestaña *Variables*)
| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (referencia a la base de Railway) |
| `SESSION_SECRET` | cadena aleatoria larga (`openssl rand -hex 32`). No cambiarla después. |
| `PRIVATE_OBJECT_DIR` | `nextform-documentos` |
| `S3_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | token R2 (lectura y escritura de objetos) |
| `OPENAI_API_KEY` | opcional; sin ella las funciones de IA quedan desactivadas |
| `APP_BASE_URL` | `https://<dominio-railway>` (enlace del correo de recuperación de contraseña) |

`PORT` lo pone Railway automáticamente. El resto de variables opcionales está en `.env.example`.

## 3. Dominio
*Settings → Networking → Generate Domain* (p. ej. `nextform-xxxx.up.railway.app`).

## 4. Después del primer despliegue
- **CORS de R2**: añadir `https://<dominio-railway>` a `AllowedOrigins` del bucket (además de `http://localhost:5173`).
- **OAuth** (Microsoft, Google, Meta, TikTok): las URLs de redirección pasan a `https://<dominio-railway>/api/...`.
- Abrir el dominio → crear la cuenta propietaria (pantalla de setup).
- Recuperar contraseña: con Outlook conectado (Conexiones, permiso de envío `Mail.Send`), enlace «¿Has olvidado la contraseña?» en el acceso; el correo sale desde tu Outlook con un enlace de 15 minutos. Sin Outlook: `pnpm auth:reset-token -- <email>` desde la shell del servicio en Railway.

## Notas
- Pre-deploy `pnpm run db:migrate` aplica las migraciones SQL de `lib/db/migrations`. Si una falla, el deploy se detiene (exit 1) y la versión anterior sigue en marcha.
- **No usar `db:push` contra producción**: drizzle-kit 0.31 lee mal las claves primarias compuestas `(user_id, id)`, intenta recrearlas, Postgres lo rechaza, se deshace todo y aun así termina con éxito, así que los cambios reales no se aplicarían.

## Cambios de esquema (a partir de ahora)
1. Editar `lib/db/src/schema/*.ts`.
2. `pnpm run db:generate --name <descripcion>` (sin `--` intermedio: pnpm 10 lo pasaría literal) → crea `lib/db/migrations/000N_<descripcion>.sql`. Revisar el SQL.
3. Probar en local: `pnpm run db:migrate` (con `DATABASE_URL` de la base local).
4. Commit del esquema **y** de la carpeta `migrations/` juntos; Railway la aplica en el siguiente despliegue.

Bases creadas antes de las migraciones (producción, la local): la primera ejecución detecta el esquema existente y registra `0000_baseline` como aplicada sin ejecutarla.
- Con `NODE_ENV=production` se activan los workers de webhooks y de sincronización Outlook.

## Optional: Google Places

Set `GOOGLE_PLACES_API_KEY` (Google Cloud project with billing, *Places API (New)* enabled, key restricted to that API) to enable the "Google Places" mode in the Business Scraper. Each search is a billed Text Search request (up to 2 pages); results are not cached, per Google Maps Platform terms.
