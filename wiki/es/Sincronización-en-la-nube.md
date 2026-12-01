[English](Cloud-Sync) | **Español**

# Sincronización en la nube

La sincronización es opcional. Si la activas, el PC, el móvil y la [[Aplicación web]] se mantienen al día mediante un pequeño servidor **que despliegas en tu propia cuenta de Cloudflare** (basta con el plan gratuito). Nadie más aloja tus notas.

## Cómo funciona

- Cada cambio se convierte en una operación de un journal, ordenada con relojes lógicos híbridos (HLC).
- Los dispositivos suben sus operaciones y descargan las de los demás cada cierto tiempo, justo después de guardar y al volver a la app.
- Si dos dispositivos editan la misma nota, Notium fusiona los cambios línea a línea. Si no puede, la versión más reciente se queda en la nota y la otra se guarda como **copia de conflicto**, que aparece en el panel derecho.
- También se sincronizan los renombrados, los movimientos, los borrados y la papelera. Se admiten adjuntos de hasta 15 MB y notas de hasta 5 MB.

El servidor es un Cloudflare Worker (`server/cloudflare-sync`) con una base de datos D1 para el journal y un bucket R2 para los adjuntos y las notas grandes.

## Despliega tu servidor

Necesitas Node.js, una copia de este repositorio y una cuenta de Cloudflare.

```bash
npm install
npm run cloud:login      # wrangler login
npm run cloud:setup      # crea la base de datos D1 "notium-db"
```

Copia el `database_id` que imprime en `server/cloudflare-sync/wrangler.jsonc` y después:

```bash
cd server/cloudflare-sync
npx wrangler r2 bucket create notium-attachments
npx wrangler d1 execute notium-db --remote --file=./schema.sql
npx wrangler secret put AUTH_TOKEN    # elige un token largo y aleatorio
npx wrangler deploy
```

Sin `AUTH_TOKEN` el Worker rechaza todas las peticiones, así que tu Vault nunca queda expuesto por error.

## Conecta tus dispositivos

En cada dispositivo abre **Ajustes → Cloud Sync** y rellena:

| Campo | Valor |
|---|---|
| URL del Servidor | `https://notium-sync.<tu-subdominio>.workers.dev` (se exige HTTPS; HTTP solo para `localhost`) |
| Token | el `AUTH_TOKEN` que configuraste |
| ID del Vault | cualquier id que cumpla `[a-z0-9_-]{1,64}` (por defecto `default`). Usa el mismo id en todos los dispositivos que compartan un Vault, y uno distinto para cada Vault. |

Pulsa **Guardar configuración** y **Sincronizar ahora**. El icono de la nube en la cabecera muestra el estado: sincronizado, sincronizando, sin conexión, error o en pausa.

## API del servidor

| Endpoint | Para qué sirve |
|---|---|
| `GET /sync/health` | Comprobar que el servidor responde |
| `POST /sync/push` | Subir operaciones |
| `GET /sync/pull?since=<cursor>&vault_id=<id>` | Descargar operaciones nuevas |
| `POST` / `GET` / `DELETE /sync/blob/<hash>` | Adjuntos |
| `/sync/content/<nota>/<hash>` | Contenido de las notas de más de 1 MB |

Todas las peticiones necesitan `Authorization: Bearer <AUTH_TOKEN>`. Un cron diario borra el historial de las notas que llevan más de 30 días en la papelera.
