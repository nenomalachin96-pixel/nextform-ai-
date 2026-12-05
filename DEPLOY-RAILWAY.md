# Despliegue en Railway

Un solo servicio: la API Express sirve también el frontend compilado (`/api/*` → API, el resto → SPA).
La configuración vive en los ajustes del servicio en Railway (config-as-code `railway.json` está obsoleto y deja de leerse el 1-1-2027):

| Ajuste (Configuración) | Valor |
|---|---|
| Constructor | Railpack |
| Comando de compilación | `pnpm run build:deploy` |
| Comando de pre-despliegue | `pnpm run db:push` |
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

`PORT` lo pone Railway automáticamente. El resto de variables opcionales está en `.env.example`.

## 3. Dominio
*Settings → Networking → Generate Domain* (p. ej. `nextform-xxxx.up.railway.app`).

## 4. Después del primer despliegue
- **CORS de R2**: añadir `https://<dominio-railway>` a `AllowedOrigins` del bucket (además de `http://localhost:5173`).
- **OAuth** (Microsoft, Google, Meta, TikTok): las URLs de redirección pasan a `https://<dominio-railway>/api/...`.
- Abrir el dominio → crear la cuenta propietaria (pantalla de setup).
- Recuperar contraseña: `pnpm auth:reset-token -- <email>` desde la shell del servicio en Railway.

## Notas
- Pre-deploy `pnpm run db:push` = drizzle-kit push; si un cambio de esquema pide confirmación, el deploy falla en lugar de borrar datos.
- Con `NODE_ENV=production` se activan los workers de webhooks y de sincronización Outlook.
