// "Export as Markdown" for a single note.
import { t } from "../i18n";
import { exportFileName, toPortableMarkdown } from "./portableMarkdown";
import { pickSaveTarget, type SaveOutcome } from "./saveFile";

const MIME = "text/markdown";

/** Saves a note as portable Markdown. The picker opens first, while the click still counts. */
export async function exportNoteAsMarkdown(title: string, content: string): Promise<SaveOutcome> {
  const target = await pickSaveTarget(exportFileName(title, "md"), MIME, t("export.md.fileType"));
  if (!target) return "cancelled";
  const markdown = toPortableMarkdown(content, t("export.md.attachment"));
  return target.write(new Blob([markdown], { type: MIME }));
}
