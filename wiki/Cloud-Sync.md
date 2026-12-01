**English** | [Español](Sincronización-en-la-nube)

# Cloud Sync

Sync is optional. When on, your PC, phone and the [[Web App]] stay in step through a small server **you deploy to your own Cloudflare account** (the free tier is enough). Nobody else hosts your notes.

## How it works

- Every change becomes an operation in a journal, ordered with hybrid logical clocks.
- Devices push their operations and pull everyone else's periodically, right after saving, and when the app returns to the foreground.
- If two devices edit the same note, Notium merges the changes line by line. When it can't, the newest version stays in the note and the other is saved as a **conflict copy**, listed in the right panel.
- Renames, moves, deletions and the trash sync too. Attachments up to 15 MB and notes up to 5 MB are supported.

The server is a Cloudflare Worker (`server/cloudflare-sync`) with a D1 database for the journal and an R2 bucket for attachments and large notes.

## Deploy your server

You need Node.js, a clone of this repository and a Cloudflare account.

```bash
npm install
npm run cloud:login      # wrangler login
npm run cloud:setup      # creates the D1 database "notium-db"
```

Copy the `database_id` it prints into `server/cloudflare-sync/wrangler.jsonc`, then:

```bash
cd server/cloudflare-sync
npx wrangler r2 bucket create notium-attachments
npx wrangler d1 execute notium-db --remote --file=./schema.sql
npx wrangler secret put AUTH_TOKEN    # choose a long random token
npx wrangler deploy
```

Without `AUTH_TOKEN` the Worker refuses every request, so your vault is never exposed by accident.

## Connect your devices

On each device open **Settings → Cloud Sync** and fill in:

| Field | Value |
|---|---|
| Server URL | `https://notium-sync.<your-subdomain>.workers.dev` (HTTPS required; plain HTTP only for `localhost`) |
| Token | the `AUTH_TOKEN` you set |
| Vault ID | any id matching `[a-z0-9_-]{1,64}` (default `default`). Use the same id on every device that shares a vault, and a different one per vault. |

Then **Save** and **Sync now**. The cloud icon in the header shows the state: Synced, Syncing…, Offline, Error or Paused.

## Server API

| Endpoint | Purpose |
|---|---|
| `GET /sync/health` | Health check |
| `POST /sync/push` | Upload operations |
| `GET /sync/pull?since=<cursor>&vault_id=<id>` | Download new operations |
| `POST` / `GET` / `DELETE /sync/blob/<hash>` | Attachments |
| `/sync/content/<note>/<hash>` | Content of notes over 1 MB |

Every request needs `Authorization: Bearer <AUTH_TOKEN>`. A daily cron erases the history of notes that have been in the trash for over 30 days.
