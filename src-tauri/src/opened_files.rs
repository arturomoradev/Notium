//! Markdown files the OS asks Notium to open ("Open with" / double click): the paths arrive on
//! the command line at launch or, on desktop, from a second launch through the single-instance
//! plugin. They wait here until the frontend takes them (Android passes files through its
//! JavaScript bridge instead).
//!
//! A file outside every vault is edited where it is: only paths handed over here (by the OS)
//! may be written back through `opened_file_save`, never an arbitrary path from the web layer.

use crate::error::CommandError;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

static PENDING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
/// Paths the OS opened with Notium in this run: the only ones `opened_file_save` writes.
static WRITABLE: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

#[derive(Serialize, Debug)]
pub struct OpenedFileDto {
    pub path: String,
    pub name: String,
    pub content: String,
    /// False when the file is not valid UTF-8: writing the decoded text back would corrupt it.
    pub writable: bool,
}

fn is_markdown(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// Markdown paths in `args` (argv without the executable), resolved against `cwd`.
fn markdown_args(args: &[String], cwd: &Path) -> Vec<PathBuf> {
    args.iter()
        .map(|a| cwd.join(a))
        .filter(|p| is_markdown(p))
        .collect()
}

/// Queues the Markdown files in a full argv (executable first); true when any was queued.
pub fn queue_from_argv(argv: &[String], cwd: &Path) -> bool {
    let found = markdown_args(argv.get(1..).unwrap_or_default(), cwd);
    if found.is_empty() {
        return false;
    }
    if let Ok(mut q) = PENDING.lock() {
        q.extend(found);
    }
    true
}

#[tauri::command]
pub async fn take_opened_files() -> Vec<OpenedFileDto> {
    let paths = PENDING
        .lock()
        .map(|mut q| std::mem::take(&mut *q))
        .unwrap_or_default();
    paths
        .into_iter()
        .filter_map(|p| match std::fs::read(&p) {
            Ok(bytes) => {
                let writable = std::str::from_utf8(&bytes).is_ok();
                if writable {
                    if let Ok(mut w) = WRITABLE.lock() {
                        w.get_or_insert_with(HashSet::new).insert(p.clone());
                    }
                }
                Some(OpenedFileDto {
                    name: p
                        .file_stem()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_default(),
                    path: p.to_string_lossy().to_string(),
                    content: String::from_utf8_lossy(&bytes).into_owned(),
                    writable,
                })
            }
            Err(e) => {
                log::warn!("Cannot read opened file {}: {e}", p.display());
                None
            }
        })
        .collect()
}

fn is_writable(path: &Path) -> bool {
    WRITABLE
        .lock()
        .map(|w| w.as_ref().is_some_and(|set| set.contains(path)))
        .unwrap_or(false)
}

/// Writes edits back to a file the OS opened with Notium (standalone mode, outside the vault).
#[tauri::command]
pub async fn opened_file_save(path: String, content: String) -> Result<(), CommandError> {
    let path = PathBuf::from(path);
    if !is_writable(&path) {
        return Err(CommandError::Io(format!(
            "{} was not opened with Notium",
            path.display()
        )));
    }
    tauri::async_runtime::spawn_blocking(move || {
        notium_core::vault::atomic_write(&path, content.as_bytes())
    })
    .await
    .map_err(|e| CommandError::Io(e.to_string()))?
    .map_err(|e| CommandError::Io(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_markdown_and_resolves_relative_paths() {
        let cwd = Path::new("/work");
        let args: Vec<String> = ["notes.MD", "/abs/b.markdown", "c.txt", "--flag"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            markdown_args(&args, cwd),
            vec![cwd.join("notes.MD"), PathBuf::from("/abs/b.markdown")]
        );
    }

    #[test]
    fn saves_only_files_the_os_opened() {
        let dir = std::env::temp_dir().join(format!("notium-opened-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let opened = dir.join("opened.md");
        let other = dir.join("other.md");
        std::fs::write(&opened, "a").unwrap();
        std::fs::write(&other, "b").unwrap();
        queue_from_argv(&["notium".into(), opened.to_string_lossy().into()], &dir);
        let taken = tauri::async_runtime::block_on(take_opened_files());
        assert!(taken.iter().any(|f| f.content == "a" && f.writable));
        let save = |p: &Path| {
            tauri::async_runtime::block_on(opened_file_save(
                p.to_string_lossy().into(),
                "edited".into(),
            ))
        };
        assert!(save(&opened).is_ok());
        assert!(save(&other).is_err());
        assert_eq!(std::fs::read_to_string(&opened).unwrap(), "edited");
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "b");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
