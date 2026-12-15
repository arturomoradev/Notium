//! Writing profile: what the proofreader learns from the user, shared by every
//! device through sync (docs/SPELLCHECK_PLAN.md §4).
//!
//! Each entry carries a stamp and a deleted flag (a last-writer-wins set), so
//! two devices that change it at the same time merge without conflicts:
//! `merge` is commutative, associative and idempotent.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Note id of the profile in the sync journal. Like `folder:` ops, it is never
/// a note: clients merge its content into their stored profile.
pub const PROFILE_OP_ID: &str = "profile:writing";

/// When and where an entry last changed. Compared as `(ms, device)`.
#[derive(Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Stamp {
    /// Wall clock of the device in milliseconds.
    pub ms: u64,
    /// Tie-break between devices.
    pub dev: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub at: Stamp,
    /// Removed (kept as a tombstone so the removal reaches other devices).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub del: bool,
    /// Value for entries that have one (text shortcuts: the expansion).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub to: String,
}

impl Entry {
    /// Total order for merging: the stamp, then the content, so equal stamps
    /// (never made by one device) still resolve the same way everywhere.
    fn order(&self) -> (&Stamp, bool, &str) {
        (&self.at, self.del, &self.to)
    }
}

/// Which list of the profile an entry belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum List {
    /// Personal dictionary (keys lower-cased).
    Words,
    /// Rules turned off (`es.punct.space_before`, `spell`…).
    Muted,
    /// Text shortcuts: key → `to`, replaced as you type.
    Shortcuts,
    /// App preferences that follow the vault rather than the browser or
    /// device (`toolbar.web` → the web client's toolbar, as JSON).
    Prefs,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Profile {
    #[serde(default)]
    pub words: BTreeMap<String, Entry>,
    #[serde(default)]
    pub muted: BTreeMap<String, Entry>,
    #[serde(default)]
    pub shortcuts: BTreeMap<String, Entry>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub prefs: BTreeMap<String, Entry>,
}

/// Longest key or value kept: the profile travels whole in every op.
const MAX_TEXT: usize = 200;
/// Longest preference value (a toolbar layout is a JSON list of ids).
const MAX_PREF: usize = 4000;

impl Profile {
    /// Parse a stored or received profile; anything unreadable is empty.
    pub fn from_json(json: &str) -> Profile {
        serde_json::from_str(json).unwrap_or_default()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".to_string())
    }

    /// How a list stores a key: trimmed, and lower-cased for words.
    fn key(list: List, key: &str) -> String {
        let key = key.trim();
        if list == List::Words {
            key.to_lowercase()
        } else {
            key.to_string()
        }
    }

    fn list(&self, list: List) -> &BTreeMap<String, Entry> {
        match list {
            List::Words => &self.words,
            List::Muted => &self.muted,
            List::Shortcuts => &self.shortcuts,
            List::Prefs => &self.prefs,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.words.is_empty()
            && self.muted.is_empty()
            && self.shortcuts.is_empty()
            && self.prefs.is_empty()
    }

    /// Copy one entry of `from` (as `set` stored it) into this profile: builds
    /// the small profile a sync op carries.
    pub fn copy_entry(&mut self, from: &Profile, list: List, key: &str) {
        let key = Self::key(list, key);
        if let Some(e) = from.list(list).get(&key) {
            self.list_mut(list).insert(key, e.clone());
        }
    }

    fn list_mut(&mut self, list: List) -> &mut BTreeMap<String, Entry> {
        match list {
            List::Words => &mut self.words,
            List::Muted => &mut self.muted,
            List::Shortcuts => &mut self.shortcuts,
            List::Prefs => &mut self.prefs,
        }
    }

    /// Add (or change) or remove one entry on this device, stamped `at`. A
    /// local change always wins: its stamp moves past the entry's if the clock
    /// is behind. Returns whether the profile changed.
    pub fn set(&mut self, list: List, key: &str, to: &str, present: bool, mut at: Stamp) -> bool {
        let key = Self::key(list, key);
        let max_to = if list == List::Prefs {
            MAX_PREF
        } else {
            MAX_TEXT
        };
        if key.is_empty() || key.len() > MAX_TEXT || to.len() > max_to {
            return false;
        }
        let to = if present {
            to.to_string()
        } else {
            String::new()
        };
        let map = self.list_mut(list);
        if let Some(old) = map.get(&key) {
            if old.del == !present && old.to == to {
                return false;
            }
            if old.at >= at {
                at.ms = old.at.ms + 1;
            }
        }
        map.insert(
            key,
            Entry {
                at,
                del: !present,
                to,
            },
        );
        true
    }

    /// Combine with another device's profile: per entry, the newer stamp wins.
    pub fn merge(&mut self, other: &Profile) -> bool {
        let mut changed = false;
        for (mine, theirs) in [
            (&mut self.words, &other.words),
            (&mut self.muted, &other.muted),
            (&mut self.shortcuts, &other.shortcuts),
            (&mut self.prefs, &other.prefs),
        ] {
            for (key, entry) in theirs {
                if mine.get(key).is_none_or(|m| m.order() < entry.order()) {
                    mine.insert(key.clone(), entry.clone());
                    changed = true;
                }
            }
        }
        changed
    }

    /// Keys of a list that are present (not removed).
    pub fn active(&self, list: List) -> Vec<&str> {
        self.list(list)
            .iter()
            .filter(|(_, e)| !e.del)
            .map(|(k, _)| k.as_str())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn at(ms: u64, dev: &str) -> Stamp {
        Stamp {
            ms,
            dev: dev.to_string(),
        }
    }

    #[test]
    fn set_and_remove_words() {
        let mut p = Profile::default();
        assert!(p.set(List::Words, "Notium", "", true, at(1, "pc")));
        assert_eq!(p.active(List::Words), ["notium"]);
        assert!(p.set(List::Words, "notium", "", false, at(2, "pc")));
        assert!(p.active(List::Words).is_empty());
        // A local change wins even with a clock behind; a remote older one loses.
        assert!(p.set(List::Words, "notium", "", true, at(1, "pc")));
        assert_eq!(p.active(List::Words), ["notium"]);
        let mut old = Profile::default();
        old.set(List::Words, "notium", "", false, at(2, "movil"));
        assert!(!p.merge(&old));
        assert_eq!(p.active(List::Words), ["notium"]);
    }

    #[test]
    fn concurrent_changes_merge_without_conflict() {
        let mut pc = Profile::default();
        let mut phone = Profile::default();
        pc.set(List::Words, "tauri", "", true, at(10, "pc"));
        phone.set(List::Words, "gboard", "", true, at(11, "movil"));
        phone.set(List::Shortcuts, "q", "que", true, at(12, "movil"));
        pc.set(
            List::Muted,
            "es.punct.comma_before_pero",
            "",
            true,
            at(13, "pc"),
        );
        let mut a = pc.clone();
        a.merge(&phone);
        let mut b = phone.clone();
        b.merge(&pc);
        assert_eq!(a, b);
        assert_eq!(a.active(List::Words), ["gboard", "tauri"]);
        assert_eq!(a.shortcuts["q"].to, "que");
    }

    #[test]
    fn removal_and_readd_last_writer_wins() {
        let mut pc = Profile::default();
        pc.set(List::Words, "x", "", true, at(1, "pc"));
        let mut phone = pc.clone();
        phone.set(List::Words, "x", "", false, at(5, "movil"));
        pc.merge(&phone);
        assert!(pc.active(List::Words).is_empty(), "the later removal wins");
        pc.set(List::Words, "x", "", true, at(7, "pc"));
        phone.merge(&pc);
        assert_eq!(
            phone.active(List::Words),
            ["x"],
            "and adding it again wins later"
        );
    }

    #[test]
    fn json_roundtrip_and_garbage() {
        let mut p = Profile::default();
        p.set(List::Shortcuts, "xq", "porque", true, at(3, "pc"));
        assert_eq!(Profile::from_json(&p.to_json()), p);
        assert_eq!(Profile::from_json("no es json"), Profile::default());
    }

    #[test]
    fn prefs_hold_long_values_and_last_writer_wins() {
        let layout = format!("[{}]", vec!["\"bold\""; 100].join(","));
        assert!(layout.len() > MAX_TEXT);
        let mut web = Profile::default();
        assert!(web.set(List::Prefs, "toolbar.web", &layout, true, at(1, "web")));
        let mut other = Profile::default();
        assert!(other.set(List::Prefs, "toolbar.web", "[]", true, at(2, "web2")));
        web.merge(&other);
        assert_eq!(web.prefs["toolbar.web"].to, "[]");
        // A profile without prefs still reads, and an empty list is not written.
        assert_eq!(
            Profile::default().to_json(),
            r#"{"words":{},"muted":{},"shortcuts":{}}"#
        );
        assert!(!web.is_empty());
    }

    fn arb_profile() -> impl Strategy<Value = Profile> {
        let entry = (
            0u64..20,
            prop::sample::select(vec!["pc", "movil", "web"]),
            any::<bool>(),
        )
            .prop_map(|(ms, dev, del)| Entry {
                at: at(ms, dev),
                del,
                to: String::new(),
            });
        prop::collection::btree_map(prop::sample::select(vec!["a", "b", "c", "d"]), entry, 0..4)
            .prop_map(|m| Profile {
                words: m.into_iter().map(|(k, v)| (k.to_string(), v)).collect(),
                ..Profile::default()
            })
    }

    proptest! {
        #[test]
        fn merge_is_a_join(a in arb_profile(), b in arb_profile(), c in arb_profile()) {
            let mut ab = a.clone(); ab.merge(&b);
            let mut ba = b.clone(); ba.merge(&a);
            prop_assert_eq!(&ab, &ba);
            let mut ab_c = ab.clone(); ab_c.merge(&c);
            let mut bc = b.clone(); bc.merge(&c);
            let mut a_bc = a.clone(); a_bc.merge(&bc);
            prop_assert_eq!(ab_c, a_bc);
            let mut aa = a.clone(); aa.merge(&a);
            prop_assert_eq!(aa, a);
        }
    }
}
