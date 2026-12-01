**English** | [Español](Preguntas-frecuentes)

# FAQ

**Where are my notes stored?**
In your vault folder, as ordinary `.md` files. Attachments are in `attachments/`. Notium's index and sync data live in the hidden `.app/` folder.

**Can I open my existing Obsidian vault?**
Yes, on desktop open the folder as a vault. Notium uses the same wikilink, embed, tag and callout syntax. Obsidian plugins and settings are ignored.

**Do I need an account?**
No. Notium works fully offline. Sync uses a server you deploy yourself (see [[Cloud Sync]]).

**Is sync end-to-end encrypted?**
No. Traffic uses HTTPS and every request needs your token, but notes are stored readable in your own Cloudflare account.

**A note appeared twice, one marked as a conflict.**
Two devices edited the same lines before syncing. Open both, keep what you want and delete the copy. Conflicts are listed in the right panel.

**Search or links look wrong.**
Run **Settings → General → Rebuild index**.

**Can I sync with Dropbox, Syncthing or Git instead?**
On desktop, yes: the vault is a normal folder and external changes are detected. Don't sync the `.app/` folder between devices, and don't combine a file-sync tool with Cloud Sync on the same vault.

**How do I report a bug or request a feature?**
Open an [issue](https://github.com/arturomoradev/notium/issues).
