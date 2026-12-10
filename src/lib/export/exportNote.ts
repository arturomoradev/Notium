// "Export as Markdown" for a single note (prototype of the export feature).
import { call } from "../ipc/commands";
import { t } from "../i18n";
import { exportFileName, toPortableMarkdown } from "./portableMarkdown";
import { saveExportedFile, type SaveOutcome } from "./saveFile";

export async function exportNoteAsMarkdown(noteId: string): Promise<SaveOutcome> {
  const { note, content } = await call("note_read", { noteId });
  const markdown = toPortableMarkdown(content, t("export.md.attachment"));
  const blob = new Blob([markdown], { type: "text/markdown" });
  return saveExportedFile(exportFileName(note.title, "md"), blob, t("export.md.fileType"));
}
