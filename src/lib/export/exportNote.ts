// "Export as Markdown" for a single note (prototype of the export feature).
import { call, readAttachment } from "../ipc/commands";
import { t } from "../i18n";
import { exportFileName, toPortableMarkdown, type ImageMode } from "./portableMarkdown";
import { saveExportedFile, type SaveOutcome } from "./saveFile";

export async function exportNoteAsMarkdown(
  noteId: string,
  mode: ImageMode = "inline",
): Promise<SaveOutcome> {
  const { note, content } = await call("note_read", { noteId });
  const { markdown } = await toPortableMarkdown(content, mode, readAttachment);
  const blob = new Blob([markdown], { type: "text/markdown" });
  return saveExportedFile(exportFileName(note.title, "md"), blob, t("export.md.fileType"));
}
