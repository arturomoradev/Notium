//! WebAssembly bindings for the web build (src/web/core.ts wraps them).
//!
//! Only notium-core's pure modules are exposed, so the browser derives titles,
//! tags, links, hashes and merges exactly like the native app. Structured
//! results cross the boundary as JSON strings to keep the bindings dependency-free.

use notium_core::extract::{self, EditorKind, OutLink};
use notium_core::{frontmatter, hash, links, paths, sync::merge};
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// The parts of `ExtractedDocument` the web client uses.
#[derive(Serialize)]
struct Extracted<'a> {
    title: &'a str,
    tags: &'a [String],
    plain_text: &'a str,
    out_links: &'a [OutLink],
    attachment_refs: &'a [String],
    kind: Option<&'a str>,
}

/// Extract a Markdown note: JSON `{ title, tags, plain_text, out_links, attachment_refs, kind }`.
#[wasm_bindgen]
pub fn extract_markdown(note_id: &str, text: &str) -> Result<String, JsError> {
    let doc = extract::extract(EditorKind::Markdown, note_id, text.as_bytes())
        .map_err(|e| JsError::new(&e.to_string()))?;
    Ok(serde_json::to_string(&Extracted {
        title: &doc.title,
        tags: &doc.tags,
        plain_text: &doc.plain_text,
        out_links: &doc.out_links,
        attachment_refs: &doc.attachment_refs,
        kind: doc.meta.kind.as_deref(),
    })?)
}

/// BLAKE3 hex hash, as used for attachment blobs.
#[wasm_bindgen]
pub fn content_hash(bytes: &[u8]) -> String {
    hash::content_hash(bytes)
}

/// JSON `[prefix, body]`: the frontmatter block with its delimiters, and the body.
#[wasm_bindgen]
pub fn split_doc(text: &str) -> Result<String, JsError> {
    let body = frontmatter::split(text).1;
    let prefix = &text[..text.len() - body.len()];
    Ok(serde_json::to_string(&(prefix, body))?)
}

#[wasm_bindgen]
pub fn inject_notium_id(text: &str, id: &str) -> String {
    frontmatter::inject_notium_id(text, id)
}

#[wasm_bindgen]
pub fn upsert_field(text: &str, key: &str, val: &str) -> String {
    frontmatter::upsert_field(text, key, val)
}

#[wasm_bindgen]
pub fn sanitize_title(title: &str) -> String {
    paths::sanitize_title(title)
}

/// Clean a folder path relative to `notes/markdown`; rejects `.`/`..` segments.
#[wasm_bindgen]
pub fn sanitize_folder_path(folder: &str) -> Result<String, JsError> {
    paths::sanitize_folder_path(folder).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
pub fn title_from_path(rel_path: &str) -> String {
    paths::title_from_path(rel_path)
}

#[wasm_bindgen]
pub fn is_safe_note_rel_path(path: &str) -> bool {
    paths::is_safe_note_rel_path(path)
}

#[wasm_bindgen]
pub fn normalize_title(s: &str) -> String {
    links::normalize_title(s)
}

/// JSON `[content, count]`.
#[wasm_bindgen]
pub fn rewrite_wikilink_targets(
    content: &str,
    old_title: &str,
    new_title: &str,
) -> Result<String, JsError> {
    Ok(serde_json::to_string(&links::rewrite_wikilink_targets(
        content, old_title, new_title,
    ))?)
}

/// JSON `[merged, conflict]`.
#[wasm_bindgen]
pub fn merge_md(base: &str, mine: &str, theirs: &str) -> Result<String, JsError> {
    Ok(serde_json::to_string(&merge::merge_md(base, mine, theirs))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_doc_keeps_prefix_and_body() {
        let doc = "---\nnotium_id: n1\n---\n\n# Hola\n";
        let (prefix, body): (String, String) =
            serde_json::from_str(&split_doc(doc).unwrap()).unwrap();
        assert_eq!(prefix + &body, doc);
        assert_eq!(body, "\n# Hola\n");
    }

    #[test]
    fn extract_reports_title_and_links() {
        let json = extract_markdown("n1", "# Título\n\nVer [[Otra nota]] #tag\n").unwrap();
        assert!(json.contains("\"title\":\"Título\""));
        assert!(json.contains("\"target\":\"Otra nota\""));
        assert!(json.contains("\"tag\""));
    }
}

/// Notium's own spell checker (docs/SPELLCHECK_PLAN.md), for the editor's Web Worker.
#[wasm_bindgen]
pub struct Speller(notium_core::proofread::spell::Speller);

#[wasm_bindgen]
impl Speller {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Speller {
        Speller(notium_core::proofread::spell::Speller::new())
    }

    /// Load a language from its Hunspell `.aff` and `.dic` texts.
    pub fn add_language(&mut self, code: &str, aff: &str, dic: &str) -> Result<(), JsError> {
        self.0
            .add_language(code, aff, dic)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    pub fn add_personal(&mut self, word: &str) {
        self.0.add_personal(word);
    }

    pub fn remove_personal(&mut self, word: &str) {
        self.0.remove_personal(word);
    }

    pub fn clear_personal(&mut self) {
        self.0.clear_personal();
    }

    /// Accept every word of a bundled list (one per line, `#` comments).
    pub fn add_word_list(&mut self, list: &str) {
        self.0.add_word_list(list);
    }

    pub fn check_word(&self, word: &str) -> bool {
        self.0.check_word(word)
    }

    /// JSON `[{ from, to, word }]` with UTF-16 offsets.
    pub fn check_text(&self, text: &str) -> Result<String, JsError> {
        Ok(serde_json::to_string(&self.0.check_text(text))?)
    }

    /// Spelling and punctuation issues of each line: `lines`, `muted` and
    /// `langs` are JSON arrays of strings (`langs[i]` is "es", "en" or "" for
    /// automatic; missing entries are automatic); returns a JSON array (one
    /// per line) of `[{ from, to, rule, kind, fixes: [{ from, to, insert }] }]`,
    /// UTF-16 offsets.
    pub fn proofread_lines(
        &self,
        lines: &str,
        muted: &str,
        langs: &str,
    ) -> Result<String, JsError> {
        use notium_core::proofread::lang::Lang;
        let lines: Vec<String> = serde_json::from_str(lines)?;
        let muted: Vec<String> = serde_json::from_str(muted)?;
        let langs: Vec<String> = serde_json::from_str(langs).unwrap_or_default();
        let out: Vec<_> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| {
                let forced = langs.get(i).and_then(|c| Lang::from_code(c));
                notium_core::proofread::check_line_in(&self.0, l, &muted, forced)
            })
            .collect();
        Ok(serde_json::to_string(&out)?)
    }

    /// JSON array of up to `max` suggestions, only in language `lang` ("es",
    /// "en") unless it is empty.
    pub fn suggest(&self, word: &str, max: usize, lang: &str) -> Result<String, JsError> {
        let only = Some(lang).filter(|l| !l.is_empty());
        Ok(serde_json::to_string(&self.0.suggest_in(word, max, only))?)
    }
}

impl Default for Speller {
    fn default() -> Self {
        Self::new()
    }
}

fn profile_list(list: &str) -> Result<notium_core::proofread::profile::List, JsError> {
    use notium_core::proofread::profile::List;
    match list {
        "words" => Ok(List::Words),
        "muted" => Ok(List::Muted),
        "shortcuts" => Ok(List::Shortcuts),
        "prefs" => Ok(List::Prefs),
        _ => Err(JsError::new(&format!("unknown profile list: {list}"))),
    }
}

/// Writing profile (notium-core `proofread::profile`): add or remove one entry,
/// stamped `ms` on device `dev`. Returns `{"profile": …, "delta": …}` (JSON
/// strings), `delta` holding only the changed entry (`null` when nothing
/// changed): it is what a sync op carries.
#[wasm_bindgen]
pub fn profile_set(
    profile: &str,
    list: &str,
    key: &str,
    to: &str,
    present: bool,
    ms: f64,
    dev: &str,
) -> Result<String, JsError> {
    use notium_core::proofread::profile::{Profile, Stamp};
    let list = profile_list(list)?;
    let mut p = Profile::from_json(profile);
    let at = Stamp {
        ms: ms as u64,
        dev: dev.to_string(),
    };
    let delta = p.set(list, key, to, present, at).then(|| {
        let mut delta = Profile::default();
        delta.copy_entry(&p, list, key);
        delta.to_json()
    });
    let out = serde_json::json!({ "profile": p.to_json(), "delta": delta });
    Ok(out.to_string())
}

/// Merge two writing profiles (JSON). Returns the merged profile JSON.
#[wasm_bindgen]
pub fn profile_merge(mine: &str, theirs: &str) -> String {
    use notium_core::proofread::profile::Profile;
    let mut p = Profile::from_json(mine);
    p.merge(&Profile::from_json(theirs));
    p.to_json()
}
