//! Rough language of a sentence, so Spanish-only rules (¿ ¡, "pero") never
//! fire on English text. Counts frequent function words; accents, ñ, ¿ and ¡
//! count for Spanish.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    Es,
    En,
    Unknown,
}

const ES: &[&str] = &[
    "de", "la", "que", "el", "en", "y", "los", "se", "del", "las", "un", "por", "con", "no", "una",
    "su", "para", "es", "al", "lo", "como", "más", "pero", "sus", "le", "ya", "o", "este", "sí",
    "porque", "esta", "entre", "cuando", "muy", "sin", "sobre", "también", "me", "hay", "donde",
    "quien", "desde", "todo", "nos", "durante", "todos", "uno", "les", "ni", "contra", "otros",
    "ese", "eso", "ante", "ellos", "e", "esto", "mí", "antes", "algunos", "qué", "unos", "yo",
    "otro", "otras", "otra", "él", "tanto", "esa", "estos", "mucho", "quienes", "nada", "muchos",
    "cual", "poco", "ella", "estar", "estas", "algunas", "algo", "nosotros", "mi", "mis", "tú",
    "te", "ti", "tu", "tus", "ellas", "vosotros", "está", "están", "son", "fue", "ser", "hace",
    "tengo", "tiene", "puedo", "puede", "vamos", "voy", "cómo", "dónde", "cuándo", "hola",
    "gracias", "bien", "aquí", "hoy", "mañana",
];

const EN: &[&str] = &[
    "the", "of", "and", "to", "in", "is", "you", "that", "it", "he", "was", "for", "on", "are",
    "as", "with", "his", "they", "i", "at", "be", "this", "have", "from", "or", "one", "had", "by",
    "but", "not", "what", "all", "were", "we", "when", "your", "can", "said", "there", "use", "an",
    "each", "which", "she", "do", "how", "their", "if", "will", "up", "about", "out", "many",
    "then", "them", "these", "so", "some", "her", "would", "make", "like", "him", "into", "has",
    "look", "two", "more", "write", "go", "see", "no", "way", "could", "my", "than", "first",
    "been", "who", "its", "now", "did", "get", "made", "may", "does", "should", "where", "why",
    "are", "isn't", "don't", "it's", "i'm", "hello", "thanks",
];

impl Lang {
    /// "es" / "en" as stored in `notium_lang` and paragraph marks; anything else is `None` (automatic).
    pub fn from_code(code: &str) -> Option<Lang> {
        match code.trim().to_ascii_lowercase().as_str() {
            "es" | "spa" | "spanish" | "español" => Some(Lang::Es),
            "en" | "eng" | "english" | "inglés" => Some(Lang::En),
            _ => None,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Lang::Es => "es",
            Lang::En => "en",
            Lang::Unknown => "",
        }
    }
}

/// The language the user set for the text, or else the detected one.
pub fn decide(text: &str, forced: Option<Lang>) -> Lang {
    forced.unwrap_or_else(|| detect(text))
}

/// Language of `text` by its words; `Unknown` when there is too little to tell.
pub fn detect(text: &str) -> Lang {
    let (mut es, mut en) = (0i32, 0i32);
    if text.contains(['¿', '¡', 'ñ', 'Ñ']) {
        es += 2;
    }
    for word in text
        .split(|c: char| !(c.is_alphabetic() || c == '\''))
        .filter(|w| !w.is_empty())
    {
        let w = word.to_lowercase();
        if w.chars().any(|c| "áéíóú".contains(c)) {
            es += 1;
        }
        let in_es = ES.contains(&w.as_str());
        let in_en = EN.contains(&w.as_str());
        if in_es && !in_en {
            es += 1;
        } else if in_en && !in_es {
            en += 1;
        }
    }
    match es - en {
        d if d >= 1 && es >= 1 => Lang::Es,
        d if d <= -1 && en >= 1 => Lang::En,
        _ => Lang::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_spanish_from_english() {
        assert_eq!(detect("Qué tal estás hoy"), Lang::Es);
        assert_eq!(detect("¿Vienes"), Lang::Es);
        assert_eq!(detect("How are you doing today"), Lang::En);
        assert_eq!(detect("Mira el frontend del deploy"), Lang::Es);
        assert_eq!(detect("Notium"), Lang::Unknown);
    }
}
