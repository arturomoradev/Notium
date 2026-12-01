**English** | [Español](Vaults-papelera-y-copias-de-seguridad)

# Vaults, Trash and Backups

## Multiple vaults

Keep several vaults (for example *Work* and *Personal*) and switch between them from the vault menu. Deleting a vault asks for confirmation first.

## Trash

Deleted notes go to the **Trash** (ribbon or **Settings → Trash**) and remember their original folder.

- **Restore** puts the note back where it was.
- **Delete permanently** removes it right away.
- Each note is purged automatically **30 days** after it was deleted.

With [[Cloud Sync]] the trash is shared: deleting, restoring or purging on one device does the same on the others and on the web.

## Export and import

The vault menu's **Backup / Portability** option exports the whole vault (notes and attachments) to a single `.notium.json` file and imports it back on any device.

Because notes are plain `.md` files, on desktop you can also back up the vault folder with any tool you like.

## Editing outside Notium

On desktop, Notium watches the vault folder: notes changed by another editor, a script or a file-sync tool are re-indexed automatically and, with Cloud Sync on, uploaded on the next sync. On mobile, changes are picked up when the app returns to the foreground.
