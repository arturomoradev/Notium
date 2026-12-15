//! Notium's own proofreader (docs/SPELLCHECK_PLAN.md).
//!
//! Pure Rust, so it compiles to WebAssembly and runs the same in the desktop,
//! Android and web builds: spelling (`spell`) and punctuation rules (`rules`)
//! over one line of prose at a time.

pub mod common;
pub mod lang;
pub mod profile;
pub mod rules;
pub mod spell;

use serde::Serialize;

/// What kind of problem an issue is; the editor colours them apart.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Spell,
    Punct,
    /// Common errors and diacritic accents (batch 2).
    Grammar,
}

/// One way to fix an issue: replace `from..to` with `insert` (UTF-16 offsets).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Fix {
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

/// A problem in a line: UTF-16 range, stable rule id (what gets muted) and fixes.
/// Spelling issues carry no fixes: suggestions are computed when asked.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Issue {
    pub from: usize,
    pub to: usize,
    pub rule: &'static str,
    pub kind: Kind,
    pub fixes: Vec<Fix>,
}

/// Rule id of spelling issues.
pub const SPELL_RULE: &str = "spell";

/// Spelling and punctuation issues of one masked line, sorted by position.
/// Rules in `muted` are skipped.
pub fn check_line(speller: &spell::Speller, text: &str, muted: &[String]) -> Vec<Issue> {
    check_line_in(speller, text, muted, None)
}

/// Like `check_line`, for text the user marked as written in `forced`: the
/// rules of that language only. Words of both languages are still accepted
/// (Arturo mixes them, plan §18).
pub fn check_line_in(
    speller: &spell::Speller,
    text: &str,
    muted: &[String],
    forced: Option<lang::Lang>,
) -> Vec<Issue> {
    let mut out: Vec<Issue> = Vec::new();
    if !muted.iter().any(|m| m == SPELL_RULE) {
        out.extend(speller.check_text(text).into_iter().map(|m| Issue {
            from: m.from,
            to: m.to,
            rule: SPELL_RULE,
            kind: Kind::Spell,
            fixes: Vec::new(),
        }));
    }
    out.extend(
        rules::check_line_in(text, forced)
            .into_iter()
            .chain(common::check_line_in(text, forced))
            .filter(|i| !muted.iter().any(|m| m == i.rule)),
    );
    out.sort_by_key(|i| (i.from, i.to));
    out
}
