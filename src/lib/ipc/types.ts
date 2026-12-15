// IPC DTOs — mirror src-tauri/src/dto.rs (serde snake_case output).

export interface VaultInfoDto {
  root: string;
  name: string;
  notes: number;
  attachments: number;
  folders: number;
  opened: boolean;
  is_first_run?: boolean;
  /** The chosen vault could not be reached; the private vault opened instead. */
  unavailable_vault?: string;
}

export interface VaultMoveResultDto {
  info: VaultInfoDto;
  old_root: string;
  /** Copied to another drive (true) or renamed in place (false). */
  copied: boolean;
  /** False when some file of the original folder could not be deleted. */
  original_removed: boolean;
}

export interface VaultProfileDto {
  name: string;
  path: string;
  active: boolean;
}

export interface VaultBackupEntryDto {
  rel_path: string;
  /** Base64. Bundles exported by older versions carry a number array instead. */
  bytes: string | number[];
}

export interface VaultBackupBundleDto {
  vault_name: string;
  exported_at: string;
  entries: VaultBackupEntryDto[];
}

export interface FolderDto {
  path: string;
}

export interface NoteSummaryDto {
  note_id: string;
  title: string;
  format: "markdown";
  path: string;
  updated_at: string | null;
  tags: string[];
  /** `notium_kind` from frontmatter (e.g. `checklist`): synced, picks the tree icon. */
  kind?: string | null;
}

export interface NoteContentDto {
  note: NoteSummaryDto;
  content: string;
  rev: number;
}

export interface SaveResultDto {
  rev: number;
  note: NoteSummaryDto;
}

export interface BacklinkDto {
  source_id: string;
  source_title: string;
  link_text: string;
  kind: string;
  snippet: string;
}

export interface OutlinkDto {
  target_raw: string;
  link_text: string;
  kind: string;
  is_attachment: boolean;
  target_id: string | null;
  target_title: string | null;
  target_path: string | null;
  is_resolved: boolean;
}

/** One note in the graph view. */
export interface GraphNodeDto {
  id: string;
  title: string;
  path: string;
}

/** Every live note and each resolved note-to-note link once, as `[source, target]`. */
export interface GraphDto {
  nodes: GraphNodeDto[];
  edges: [string, string][];
}

export interface LinkReferenceDto {
  note_id: string;
  title: string;
  path: string;
  count: number;
}

export interface LinkRepairResultDto {
  affected_notes_count: number;
  updated_links_count: number;
}

export interface SearchHitDto {
  note_id: string;
  title: string;
  path: string;
  format: string;
}

export interface TitleSuggestionDto {
  note_id: string;
  title: string;
  format: string;
}

export interface TrashItemDto {
  trash_id: string;
  note_id: string | null;
  title: string;
  deleted_at: number;
  days_remaining: number;
  size: number;
}

export interface SettingsDto {
  source_mode: boolean;
  /** `"system"` follows the device's light/dark setting. */
  theme: "dark" | "light" | "system";
  font_size: number;
  /** Resolution new image attachments are scaled down to. */
  image_quality: ImageQuality;
}

export type ImageQuality = "720p" | "1080p" | "1440p";

export interface RebuildReportDto {
  scanned: number;
  adopted: number;
  updated: number;
  tombstoned: number;
}

export interface AttachmentNoteRefDto {
  note_id: string;
  title: string;
}

export interface AttachmentItemDto {
  att_id: string;
  path: string;
  filename: string;
  file_size: number;
  content_hash: string;
  is_orphan: boolean;
  referencing_notes: AttachmentNoteRefDto[];
}

export interface SyncConfigDto {
  server_url: string;
  auth_token: string;
  device_id: string;
  vault_id?: string;
  enabled: boolean;
  auto_sync: boolean;
  interval_secs: number;
  /** Attachments wait for Wi-Fi (Android); notes sync on any network. */
  attachments_wifi_only?: boolean;
}

export type SyncState = "synced" | "syncing" | "offline" | "error" | "paused";

export interface SyncStatusDto {
  enabled: boolean;
  server_url: string;
  device_id: string;
  vault_id: string;
  state: SyncState;
  last_synced_at: number | null;
  pending_ops: number;
  last_error: string | null;
  attachments_wifi_only?: boolean;
}

/** One entry of the proofreader's writing profile (notium-core `proofread::profile`). */
export interface ProfileEntryDto {
  at: { ms: number; dev: string };
  /** Removed (a tombstone, so the removal reaches other devices). */
  del?: boolean;
  /** Text shortcuts: the expansion. */
  to?: string;
}

/** Writing profile, synced between devices. Keys of `words` are lower-case. */
export interface WritingProfileDto {
  words?: Record<string, ProfileEntryDto>;
  muted?: Record<string, ProfileEntryDto>;
  shortcuts?: Record<string, ProfileEntryDto>;
  /** App preferences that follow the vault (`toolbar.web`: the web toolbar, as JSON). */
  prefs?: Record<string, ProfileEntryDto>;
}

export type ProfileListName = "words" | "muted" | "shortcuts" | "prefs";

export interface ProfileChangeDto {
  list: ProfileListName;
  key: string;
  to?: string;
  /** false removes the entry. */
  present: boolean;
}
