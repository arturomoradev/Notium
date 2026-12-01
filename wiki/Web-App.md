**English** | [Español](Aplicación-web)

# Web App

Notium Web is the same interface running in a browser, with nothing to install. It talks to your [[Cloud Sync]] server as one more device: edits made on the web reach your PC and phone on their next sync.

## Deploy

The web app is a second Worker (`server/notium-web`) that serves the static files and forwards `/sync/*` to your sync Worker.

One-time setup:

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

Then build and deploy:

```bash
npm run cloud:deploy:web
```

**Protect it with Cloudflare Access.** In the Cloudflare dashboard go to **Workers & Pages → notium-web → Settings → Domains & Routes**, enable Access on the `workers.dev` route and allow only your own email. Do **not** put Access on the sync Worker, or the desktop and mobile apps can't reach it.

## Signing in

Enter your sync token and vault ID. Tick **Remember on this device** to keep the session and a copy of the notes in the browser (IndexedDB); otherwise everything is cleared when you close the tab.

## What works

Editing, creating, deleting, search, `[[` suggestions, backlinks, link repair, attachments, renaming and moving notes and folders, and the shared trash.

## Not supported yet

- Deleting folders or moving them to another vault
- Multiple vaults
- Frontmatter aliases in link resolution
- Merging in the browser (a conflicting web edit is merged by the next native device that syncs)
