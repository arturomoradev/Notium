//! Bilingual spelling on Hunspell dictionaries (`spellbook`).
//!
//! A word is correct when any loaded dictionary or the personal word list
//! accepts it: Arturo writes in Spanish and English and mixes both.

use std::collections::HashSet;

use spellbook::Dictionary;

/// One loaded Hunspell dictionary.
struct Lang {
    code: String,
    dict: Dictionary,
}

/// A misspelled word in a text, with UTF-16 offsets (what CodeMirror uses).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Misspelling {
    pub from: usize,
    pub to: usize,
    pub word: String,
}

/// Error loading a dictionary.
#[derive(Debug, thiserror::Error)]
#[error("diccionario «{code}» no válido: {reason}")]
pub struct DictError {
    pub code: String,
    pub reason: String,
}

/// Spell checker over one or more languages plus personal words.
#[derive(Default)]
pub struct Speller {
    langs: Vec<Lang>,
    /// Personal words and extra word lists, lower-cased: they are accepted in any case.
    personal: HashSet<String>,
    /// Words from bundled lists (`add_word_list`), kept apart so removing a
    /// personal word never removes one of these.
    extra: HashSet<String>,
}

impl Speller {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a language from its `.aff` and `.dic` contents. Order matters for
    /// suggestions: the first language's come first.
    pub fn add_language(&mut self, code: &str, aff: &str, dic: &str) -> Result<(), DictError> {
        let dict = Dictionary::new(aff, dic).map_err(|e| DictError {
            code: code.to_string(),
            reason: e.to_string(),
        })?;
        self.langs.retain(|l| l.code != code);
        self.langs.push(Lang {
            code: code.to_string(),
            dict,
        });
        Ok(())
    }

    /// Codes of the loaded languages, in suggestion order.
    pub fn languages(&self) -> Vec<&str> {
        self.langs.iter().map(|l| l.code.as_str()).collect()
    }

    /// Accept `word` from now on (personal dictionary).
    pub fn add_personal(&mut self, word: &str) {
        let w = normalize(word).to_lowercase();
        if !w.is_empty() {
            self.personal.insert(w);
        }
    }

    /// Accept every word of a bundled list: one per line, `#` starts a comment.
    pub fn add_word_list(&mut self, list: &str) {
        for line in list.lines() {
            let w = line.split('#').next().unwrap_or("").trim();
            if !w.is_empty() {
                self.extra.insert(normalize(w).to_lowercase());
            }
        }
    }

    /// Forget every personal word (before loading them again from the profile).
    pub fn clear_personal(&mut self) {
        self.personal.clear();
    }

    pub fn remove_personal(&mut self, word: &str) {
        self.personal.remove(&normalize(word).to_lowercase());
    }

    /// Whether `word` is spelled correctly in any language.
    pub fn check_word(&self, word: &str) -> bool {
        let w = normalize(word);
        if w.is_empty() || self.known(&w) {
            return true;
        }
        if self.langs.iter().any(|l| l.dict.check(&w)) {
            return true;
        }
        // A hyphenated compound is fine when each part is ("e-mail", "físico-químico").
        w.contains('-')
            && w.split('-')
                .filter(|p| !p.is_empty())
                .all(|p| self.known(p) || self.langs.iter().any(|l| l.dict.check(p)))
    }

    /// In the personal dictionary or a bundled list.
    fn known(&self, word: &str) -> bool {
        let lower = word.to_lowercase();
        self.personal.contains(&lower) || self.extra.contains(&lower)
    }

    /// Up to `max` suggestions without duplicates. Hunspell's own order is
    /// kept, except that fixes typical of Spanish come first: the same word
    /// with its accents ("accion" → "acción"), then a sound-alike spelling
    /// (b/v, ll/y, a missing h: "funcionava" → "funcionaba").
    pub fn suggest(&self, word: &str, max: usize) -> Vec<String> {
        self.suggest_in(word, max, None)
    }

    /// Like `suggest`, only from the dictionary of language `only` ("es",
    /// "en") when given and loaded.
    pub fn suggest_in(&self, word: &str, max: usize, only: Option<&str>) -> Vec<String> {
        let w = normalize(word);
        let mut all: Vec<String> = Vec::new();
        let mut buf = Vec::new();
        let picked = only.filter(|code| self.langs.iter().any(|l| l.code == *code));
        for lang in self
            .langs
            .iter()
            .filter(|l| picked.is_none_or(|code| l.code == code))
        {
            buf.clear();
            lang.dict.suggest(&w, &mut buf);
            for s in buf.drain(..) {
                if !all.contains(&s) {
                    all.push(s);
                }
            }
        }
        let (accent, sound) = (fold_accents(&w), fold_sound(&w));
        // Stable sort: Hunspell's order stays within each rank.
        all.sort_by_key(|s| {
            if fold_accents(s) == accent {
                0
            } else if fold_sound(s) == sound {
                1
            } else {
                2
            }
        });
        all.truncate(max);
        all
    }

    /// Misspelled words of a prose fragment. Words with digits, acronyms in
    /// capitals and mixed-case identifiers (`iPhone`, `camelCase`) are skipped.
    pub fn check_text(&self, text: &str) -> Vec<Misspelling> {
        words(text)
            .into_iter()
            .filter(|w| should_check(&w.word) && !self.check_word(&w.word))
            .collect()
    }
}

/// Typographic apostrophes as ASCII, as the dictionaries spell them.
fn normalize(word: &str) -> String {
    word.trim().replace(['\u{2019}', '\u{2018}'], "'")
}

/// Lower case without accents or diaeresis ("Acción" → "accion"); ñ stays.
fn fold_accents(word: &str) -> String {
    word.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            c => c,
        })
        .collect()
}

/// `fold_accents` plus the letters Spanish pronounces alike: v/w → b,
/// ll → y and the silent h dropped (seseo is not folded).
fn fold_sound(word: &str) -> String {
    fold_accents(word)
        .replace("ll", "y")
        .replace(['v', 'w'], "b")
        .chars()
        .filter(|&c| c != 'h')
        .collect()
}

fn should_check(word: &str) -> bool {
    if word.chars().any(|c| c.is_numeric()) {
        return false;
    }
    let letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
    if letters.len() < 2 {
        return false;
    }
    // ADSL, NASA: acronyms are not checked.
    if letters.iter().all(|c| c.is_uppercase()) {
        return false;
    }
    // iPhone, camelCase, McDonald: a capital after the first letter.
    !letters[1..].iter().any(|c| c.is_uppercase())
}

fn is_joiner(c: char) -> bool {
    matches!(c, '\'' | '\u{2019}' | '-')
}

/// Split `text` into words: runs of letters and digits, with apostrophes and
/// hyphens kept only between two of them. Offsets are UTF-16.
pub fn words(text: &str) -> Vec<Misspelling> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut utf16 = 0usize;
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if !c.is_alphanumeric() {
            utf16 += c.len_utf16();
            i += 1;
            continue;
        }
        let from = utf16;
        let mut word = String::new();
        while i < chars.len() {
            let c = chars[i];
            let joins = is_joiner(c)
                && !word.is_empty()
                && chars.get(i + 1).is_some_and(|n| n.is_alphanumeric());
            if !(c.is_alphanumeric() || joins || is_mark(c)) {
                break;
            }
            word.push(c);
            utf16 += c.len_utf16();
            i += 1;
        }
        out.push(Misspelling {
            from,
            to: utf16,
            word,
        });
    }
    out
}

/// Combining marks (a decomposed "á") stay inside the word.
fn is_mark(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AFF: &str = "SET UTF-8\nSFX S Y 1\nSFX S 0 s .\n";
    const DIC_ES: &str = "4\ncasa/S\nárbol\nhola\nqué\n";
    const DIC_EN: &str = "3\nhouse/S\ntree\ndeploy\n";

    fn speller() -> Speller {
        let mut s = Speller::new();
        s.add_language("es", AFF, DIC_ES).unwrap();
        s.add_language("en", AFF, DIC_EN).unwrap();
        s
    }

    #[test]
    fn accepts_words_of_any_language() {
        let s = speller();
        assert!(s.check_word("casas"));
        assert!(s.check_word("houses"));
        assert!(s.check_word("Árbol"));
        assert!(!s.check_word("cassa"));
    }

    #[test]
    fn suggestions_of_one_language() {
        let s = speller();
        assert!(s.suggest("hause", 5).contains(&"house".to_string()));
        assert!(s
            .suggest_in("hause", 5, Some("es"))
            .iter()
            .all(|w| w != "house"));
        assert!(s
            .suggest_in("hause", 5, Some("en"))
            .contains(&"house".to_string()));
        // An unknown language falls back to all of them.
        assert!(s
            .suggest_in("hause", 5, Some("fr"))
            .contains(&"house".to_string()));
    }

    #[test]
    fn finds_misspellings_with_utf16_offsets() {
        let s = speller();
        let found = s.check_text("¿qué árbol? 🌳 cassa deploy");
        assert_eq!(found.len(), 1);
        let m = &found[0];
        assert_eq!(m.word, "cassa");
        let utf16: Vec<u16> = "¿qué árbol? 🌳 cassa deploy".encode_utf16().collect();
        assert_eq!(String::from_utf16(&utf16[m.from..m.to]).unwrap(), "cassa");
    }

    #[test]
    fn skips_acronyms_numbers_and_identifiers() {
        let s = speller();
        assert!(s.check_text("ADSL h2o iPhone camelCase 2026").is_empty());
    }

    #[test]
    fn spanish_typical_fixes_rank_first() {
        let mut s = Speller::new();
        let dic = "5\nacciona\nacción\naccione\nfuncionaba\nfuncionara\n";
        s.add_language("es", "SET UTF-8\nTRY aeiouáéíóúbcdfgnrv\n", dic)
            .unwrap();
        assert_eq!(
            s.suggest("accion", 5).first().map(String::as_str),
            Some("acción")
        );
        assert_eq!(
            s.suggest("funcionava", 5).first().map(String::as_str),
            Some("funcionaba")
        );
        assert_eq!(fold_sound("Hollín"), "oyin");
    }

    #[test]
    fn personal_words_are_accepted_in_any_case() {
        let mut s = speller();
        assert!(!s.check_word("Notium"));
        s.add_personal("notium");
        assert!(s.check_word("Notium"));
        s.remove_personal("Notium");
        assert!(!s.check_word("notium"));
    }

    #[test]
    fn word_lists_survive_personal_removal() {
        let mut s = speller();
        s.add_word_list("# tech terms\nfrontend\nbackend  # comment\n\n");
        assert!(s.check_word("Frontend") && s.check_word("backend"));
        s.remove_personal("frontend");
        assert!(s.check_word("frontend"));
        assert!(s.check_word("frontend-backend"));
    }

    #[test]
    fn hyphenated_compounds_check_each_part() {
        let s = speller();
        assert!(s.check_word("casa-árbol"));
        assert!(!s.check_word("casa-arbl"));
    }

    #[test]
    fn apostrophes_and_hyphens_join_only_inside_words() {
        let w: Vec<String> = words("- don't 'hola' co-op -x")
            .into_iter()
            .map(|m| m.word)
            .collect();
        assert_eq!(w, ["don't", "hola", "co-op", "x"]);
    }
}
