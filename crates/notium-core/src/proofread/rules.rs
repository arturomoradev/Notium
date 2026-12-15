//! Punctuation and typography rules, batch 1 (docs/SPELLCHECK_PLAN.md §3.4).
//!
//! Each rule reads one line of prose where everything that is not prose
//! (code, links, LaTeX…) was replaced by `MASK` characters of the same UTF-16
//! length, so offsets stay valid. Precision over coverage: every rule skips
//! the cases it can't be sure about.

use super::lang::{self, Lang};
use super::{Fix, Issue, Kind};

/// What the editor puts in place of non-prose (`src/lib/proofread/prose.ts`).
pub const MASK: char = '\0';

/// Abbreviations that end in a period without ending the sentence.
const ABBREVIATIONS: &[&str] = &[
    "etc", "ej", "pág", "págs", "aprox", "sr", "sra", "srta", "sres", "dr", "dra", "ud", "uds",
    "vd", "vs", "núm", "tel", "art", "cap", "vol", "min", "máx", "mín", "admón", "dpto", "avda",
    "c", "cf", "fig", "approx", "mr", "mrs", "ms", "st", "no", "nº", "ed", "eds", "op", "cit",
    "ibid", "id", "aa", "ee", "uu", "ss", "pp", "ca", "inc", "ltd", "co",
];

/// Words that are fine twice in a row ("no no", "ja ja", "had had").
const REPEAT_OK: &[&str] = &[
    "no", "sí", "si", "ja", "je", "ji", "jo", "ju", "ha", "he", "hi", "ho", "bla", "muy", "mucho",
    "poco", "tan", "más", "ay", "oh", "ah", "eh", "bye", "very", "so", "that", "had", "is", "do",
    "ya", "pa", "tic", "tac", "toc", "din", "don", "pum", "pim", "pam", "tras", "chao", "bueno",
    "vale", "corre", "dale", "nada", "uy", "ok",
];

/// Characters of a line with their UTF-16 offsets.
struct Line {
    c: Vec<char>,
    /// `u16[i]` = UTF-16 offset of `c[i]`; one extra entry for the end.
    u16: Vec<usize>,
    /// First character of the content after Markdown block markers.
    start: usize,
    /// Language set by the user for this text (`None`: detect per sentence).
    forced: Option<Lang>,
}

impl Line {
    fn new(text: &str, forced: Option<Lang>) -> Line {
        let c: Vec<char> = text.chars().collect();
        let mut u16 = Vec::with_capacity(c.len() + 1);
        let mut pos = 0;
        for ch in &c {
            u16.push(pos);
            pos += ch.len_utf16();
        }
        u16.push(pos);
        let start = content_start(&c);
        Line {
            c,
            u16,
            start,
            forced,
        }
    }

    fn at(&self, i: usize) -> char {
        self.c.get(i).copied().unwrap_or('\n')
    }

    fn issue(&self, from: usize, to: usize, rule: &'static str, kind: Kind) -> Issue {
        Issue {
            from: self.u16[from],
            to: self.u16[to],
            rule,
            kind,
            fixes: Vec::new(),
        }
    }

    fn fix(&self, from: usize, to: usize, insert: impl Into<String>) -> Fix {
        Fix {
            from: self.u16[from],
            to: self.u16[to],
            insert: insert.into(),
        }
    }

    fn text(&self, from: usize, to: usize) -> String {
        self.c[from..to].iter().collect()
    }

    /// The word (letters only) that ends right before `i`.
    fn word_before(&self, i: usize) -> String {
        let mut j = i;
        while j > 0 && self.c[j - 1].is_alphabetic() {
            j -= 1;
        }
        self.text(j, i).to_lowercase()
    }
}

/// Skip leading indentation and Markdown block markers: `#`, `>`, list
/// bullets and numbers, task boxes.
fn content_start(c: &[char]) -> usize {
    let mut i = 0;
    loop {
        while i < c.len() && c[i].is_whitespace() {
            i += 1;
        }
        let rest: String = c[i..c.len().min(i + 8)].iter().collect();
        let skip = if rest.starts_with('#') {
            let n = c[i..].iter().take_while(|&&x| x == '#').count();
            if c.get(i + n) == Some(&' ') {
                n + 1
            } else {
                0
            }
        } else if rest.starts_with("> ") || rest == ">" {
            1
        } else if rest.starts_with("- [") || rest.starts_with("* [") || rest.starts_with("+ [") {
            if rest.len() >= 6 && rest.chars().nth(4) == Some(']') {
                5
            } else {
                2
            }
        } else if rest.starts_with("- ") || rest.starts_with("* ") || rest.starts_with("+ ") {
            2
        } else {
            let n = c[i..].iter().take_while(|x| x.is_ascii_digit()).count();
            if n > 0
                && matches!(c.get(i + n), Some('.') | Some(')'))
                && c.get(i + n + 1) == Some(&' ')
            {
                n + 2
            } else {
                0
            }
        };
        if skip == 0 {
            return i;
        }
        i += skip;
    }
}

fn is_space(c: char) -> bool {
    c == ' ' || c == '\t' || c == '\u{a0}'
}

/// All batch 1 rules on one line, detecting the language of each sentence.
pub fn check_line(text: &str) -> Vec<Issue> {
    check_line_in(text, None)
}

/// All batch 1 rules on one line written in `forced` (`None`: detect it).
pub fn check_line_in(text: &str, forced: Option<Lang>) -> Vec<Issue> {
    let l = Line::new(text, forced);
    let mut out = Vec::new();
    space_before(&l, &mut out);
    space_after(&l, &mut out);
    double_space(&l, &mut out);
    opening_marks(&l, &mut out);
    period_after_mark(&l, &mut out);
    capital_after_period(&l, &mut out);
    repeated_punct(&l, &mut out);
    repeated_word(&l, &mut out);
    unbalanced(&l, &mut out);
    comma_before_pero(&l, &mut out);
    out.sort_by_key(|i| (i.from, i.to));
    out
}

/// "hola , mundo" → "hola, mundo".
fn space_before(l: &Line, out: &mut Vec<Issue>) {
    for i in l.start + 1..l.c.len() {
        let p = l.c[i];
        if !matches!(p, ',' | '.' | ';' | ':' | '?' | '!' | ')') || !is_space(l.c[i - 1]) {
            continue;
        }
        // " ..." opens an omission; " :)" and " ;)" are smileys.
        if p == '.' && l.at(i + 1) == '.' {
            continue;
        }
        // " :smile:" shortcodes too.
        if matches!(p, ':' | ';')
            && (matches!(l.at(i + 1), ')' | '(' | '-') || l.at(i + 1).is_alphanumeric())
        {
            continue;
        }
        let mut j = i - 1;
        while j > l.start && is_space(l.c[j - 1]) {
            j -= 1;
        }
        if j == l.start {
            continue;
        }
        let mut issue = l.issue(j, i + 1, "es.punct.space_before", Kind::Punct);
        issue.fixes.push(l.fix(j, i, ""));
        out.push(issue);
    }
}

/// "hola,mundo" → "hola, mundo"; "Fin.Otra" → "Fin. Otra".
fn space_after(l: &Line, out: &mut Vec<Issue>) {
    for i in l.start + 1..l.c.len().saturating_sub(1) {
        let (prev, p, next) = (l.c[i - 1], l.c[i], l.c[i + 1]);
        let next_starts_word = next.is_alphabetic() || matches!(next, '¿' | '¡');
        let flag = match p {
            ',' | ';' => prev.is_alphabetic() && next_starts_word,
            ':' => {
                // ":smile:" shortcodes.
                let shortcode = l.c[i + 1..]
                    .iter()
                    .take_while(|c| c.is_alphanumeric() || **c == '_')
                    .count();
                prev.is_alphabetic() && next_starts_word && l.at(i + 1 + shortcode) != ':'
            }
            '.' => {
                // "Fin.Otra", not "S.A.", "e.g." or "v1.Two".
                prev.is_lowercase()
                    && l.word_before(i).chars().count() >= 2
                    && next.is_uppercase()
                    && l.at(i + 2).is_lowercase()
            }
            '?' | '!' => prev.is_alphabetic() && next_starts_word,
            _ => false,
        };
        if flag {
            let mut issue = l.issue(i, i + 2, "es.punct.space_after", Kind::Punct);
            issue.fixes.push(l.fix(i + 1, i + 1, " "));
            out.push(issue);
        }
    }
}

/// "dos  espacios" → "dos espacios" (not indentation nor a trailing line break).
fn double_space(l: &Line, out: &mut Vec<Issue>) {
    let mut i = l.start;
    while i < l.c.len() {
        if !is_space(l.c[i]) {
            i += 1;
            continue;
        }
        let j = i;
        while i < l.c.len() && is_space(l.c[i]) {
            i += 1;
        }
        // Not indentation after a soft line break, nor a hard break ("  \n").
        let edge = l.c[j - 1] == '\n' || l.at(i) == '\n';
        if i - j >= 2
            && j > l.start
            && i < l.c.len()
            && !edge
            && l.c[j..i].iter().all(|&c| c == ' ')
        {
            let mut issue = l.issue(j, i, "es.punct.double_space", Kind::Punct);
            issue.fixes.push(l.fix(j, i, " "));
            out.push(issue);
        }
    }
}

/// "Vienes?" → "¿Vienes?" and "Qué bien!" → "¡Qué bien!", in Spanish sentences.
fn opening_marks(l: &Line, out: &mut Vec<Issue>) {
    let mut sentence = l.start;
    let (mut open_q, mut open_e) = (false, false);
    let mut i = l.start;
    while i < l.c.len() {
        let c = l.c[i];
        match c {
            '¿' => open_q = true,
            '¡' => open_e = true,
            '?' | '!' => {
                // Treat "?!", "!!!" as one mark.
                let mut end = i + 1;
                while matches!(l.at(end), '?' | '!') {
                    end += 1;
                }
                let has_q = l.c[i..end].contains(&'?');
                let has_e = l.c[i..end].contains(&'!');
                let start = first_word(l, sentence, i);
                let span = l.text(start, end);
                let spanish = lang::decide(&span, l.forced) == Lang::Es;
                if spanish && start < i {
                    let missing = match (has_q && !open_q, has_e && !open_e) {
                        (true, true) if !open_q && !open_e => Some(("¿", "es.punct.open_question")),
                        (true, _) if !open_e => Some(("¿", "es.punct.open_question")),
                        (_, true) if !open_q => Some(("¡", "es.punct.open_exclamation")),
                        _ => None,
                    };
                    if let Some((mark, rule)) = missing {
                        let mut issue = l.issue(start, end, rule, Kind::Punct);
                        issue.fixes.push(l.fix(start, start, mark));
                        out.push(issue);
                    }
                }
                open_q = false;
                open_e = false;
                sentence = end;
                i = end;
                continue;
            }
            '.' | '…' if is_space(l.at(i + 1)) || l.at(i + 1) == '\n' => {
                sentence = i + 1;
                open_q = false;
                open_e = false;
            }
            _ => {}
        }
        i += 1;
    }
}

/// First letter or digit of the sentence that starts at `from`, before `to`.
fn first_word(l: &Line, from: usize, to: usize) -> usize {
    (from..to)
        .find(|&k| l.c[k].is_alphanumeric() || matches!(l.c[k], '¿' | '¡'))
        .unwrap_or(to)
}

/// "¿Vienes?." → "¿Vienes?".
fn period_after_mark(l: &Line, out: &mut Vec<Issue>) {
    for i in l.start + 1..l.c.len() {
        if l.c[i] == '.' && matches!(l.c[i - 1], '?' | '!') && l.at(i + 1) != '.' {
            let mut issue = l.issue(i - 1, i + 1, "es.punct.period_after_mark", Kind::Punct);
            issue.fixes.push(l.fix(i, i + 1, ""));
            out.push(issue);
        }
    }
}

/// "Fin. otra frase" → "Fin. Otra frase".
fn capital_after_period(l: &Line, out: &mut Vec<Issue>) {
    for i in l.start + 1..l.c.len().saturating_sub(2) {
        if l.c[i] != '.' || l.c[i - 1] == '.' || !l.c[i - 1].is_alphabetic() {
            continue;
        }
        if !is_space(l.c[i + 1]) || !l.c[i + 2].is_lowercase() {
            continue;
        }
        let prev = l.word_before(i);
        if prev.chars().count() < 2 || ABBREVIATIONS.contains(&prev.as_str()) {
            continue;
        }
        // The word must be a real one (not "e.g", "a.m").
        let before = i - prev.chars().count();
        if before > 0 && l.c[before - 1] == '.' {
            continue;
        }
        let mut end = i + 2;
        while end < l.c.len() && l.c[end].is_alphabetic() {
            end += 1;
        }
        let word = l.text(i + 2, end);
        // iOS, eBay: brand names keep their case.
        if word.chars().skip(1).any(char::is_uppercase) || l.at(end).is_uppercase() {
            continue;
        }
        let mut cap = word.chars();
        let upper: String = cap
            .next()
            .into_iter()
            .flat_map(char::to_uppercase)
            .chain(cap)
            .collect();
        let mut issue = l.issue(i + 2, end, "es.punct.capital_after_period", Kind::Punct);
        issue.fixes.push(l.fix(i + 2, end, upper));
        out.push(issue);
    }
}

/// ",," → "," and ".." → "." or "...".
fn repeated_punct(l: &Line, out: &mut Vec<Issue>) {
    let mut i = l.start;
    while i + 1 < l.c.len() {
        let p = l.c[i];
        if matches!(p, ',' | ';' | '.') && l.c[i + 1] == p {
            let mut end = i + 1;
            while l.at(end) == p {
                end += 1;
            }
            let n = end - i;
            if !(p == '.' && n >= 3) && (i == 0 || l.c[i - 1] != p) {
                let mut issue = l.issue(i, end, "es.punct.repeated", Kind::Punct);
                issue.fixes.push(l.fix(i, end, p.to_string()));
                if p == '.' {
                    issue.fixes.push(l.fix(i, end, "..."));
                }
                out.push(issue);
            }
            i = end;
            continue;
        }
        i += 1;
    }
}

/// "el el coche" → "el coche".
fn repeated_word(l: &Line, out: &mut Vec<Issue>) {
    let mut prev: Option<(usize, usize, String)> = None;
    let mut i = l.start;
    while i < l.c.len() {
        if !l.c[i].is_alphabetic() {
            i += 1;
            continue;
        }
        let start = i;
        while i < l.c.len() && (l.c[i].is_alphabetic() || l.c[i] == '\'') {
            i += 1;
        }
        let word = l.text(start, i).to_lowercase();
        if let Some((_, pend, pword)) = &prev {
            let gap = &l.c[*pend..start];
            if *pword == word
                && gap.len() == 1
                && gap[0] == ' '
                && !REPEAT_OK.contains(&word.as_str())
                && (i == l.c.len() || !l.c[i].is_alphanumeric())
            {
                let mut issue = l.issue(*pend, i, "es.typo.repeated_word", Kind::Punct);
                issue.fixes.push(l.fix(*pend, i, ""));
                out.push(issue);
            }
        }
        // A word followed by anything but one space can't start a repetition.
        prev = Some((start, i, word));
    }
}

/// "(sin cerrar" and "«sin cerrar".
fn unbalanced(l: &Line, out: &mut Vec<Issue>) {
    for (open, close, rule) in [
        ('(', ')', "es.punct.unbalanced"),
        ('«', '»', "es.punct.unbalanced"),
    ] {
        let mut stack: Vec<usize> = Vec::new();
        for i in l.start..l.c.len() {
            let c = l.c[i];
            if c == open {
                stack.push(i);
            } else if c == close {
                // ":)" smileys and "a)" / "1)" enumerations close nothing.
                let smiley = open == '(' && i > 0 && matches!(l.c[i - 1], ':' | ';' | '-' | '=');
                let enumeration = open == '('
                    && i > 0
                    && l.c[i - 1].is_alphanumeric()
                    && (i < 2 || !l.c[i - 2].is_alphanumeric());
                if smiley || enumeration && stack.is_empty() {
                    continue;
                }
                if stack.pop().is_none() {
                    out.push(l.issue(i, i + 1, rule, Kind::Punct));
                }
            }
        }
        for i in stack {
            // "(" right before ":" opens a smiley like "):" rarely; keep it simple.
            out.push(l.issue(i, i + 1, rule, Kind::Punct));
        }
    }
}

/// "Es pobre pero honrado" → "Es pobre, pero honrado" (adversative "pero").
fn comma_before_pero(l: &Line, out: &mut Vec<Issue>) {
    let mut sentence = l.start;
    let mut words_in_sentence = 0;
    let mut i = l.start;
    while i < l.c.len() {
        let c = l.c[i];
        if matches!(c, '.' | '?' | '!' | '…' | ';' | ':') {
            sentence = i + 1;
            words_in_sentence = 0;
            i += 1;
            continue;
        }
        if !c.is_alphabetic() {
            i += 1;
            continue;
        }
        let start = i;
        while i < l.c.len() && l.c[i].is_alphabetic() {
            i += 1;
        }
        let word = l.text(start, i);
        if word == "pero" && words_in_sentence >= 2 && start >= 2 && l.c[start - 1] == ' ' {
            let before = l.c[start - 2];
            let prev = l.word_before(start - 1);
            let joined = matches!(
                prev.as_str(),
                "y" | "o" | "ni" | "que" | "sino" | "más" | "mas"
            );
            let end = (i..l.c.len())
                .find(|&k| matches!(l.c[k], '.' | '?' | '!' | ';'))
                .unwrap_or(l.c.len());
            if (before.is_alphabetic() || before == MASK)
                && !joined
                && lang::decide(&l.text(sentence, end), l.forced) == Lang::Es
            {
                let mut issue = l.issue(start - 1, i, "es.punct.comma_before_pero", Kind::Punct);
                issue.fixes.push(l.fix(start - 1, start - 1, ","));
                out.push(issue);
            }
        }
        words_in_sentence += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(text: &str) -> Vec<&'static str> {
        check_line(text).into_iter().map(|i| i.rule).collect()
    }

    /// Apply the first fix of every issue (right to left).
    fn fixed(text: &str) -> String {
        let mut issues = check_line(text);
        issues.sort_by_key(|i| std::cmp::Reverse(i.from));
        let mut utf16: Vec<u16> = text.encode_utf16().collect();
        for i in issues {
            if let Some(f) = i.fixes.first() {
                let insert: Vec<u16> = f.insert.encode_utf16().collect();
                utf16.splice(f.from..f.to, insert);
            }
        }
        String::from_utf16(&utf16).unwrap()
    }

    #[test]
    fn spaces_around_punctuation() {
        assert_eq!(fixed("Hola , mundo ."), "Hola, mundo.");
        assert_eq!(
            fixed("hola,mundo y fin.Otra frase"),
            "hola, mundo y fin. Otra frase"
        );
        assert_eq!(fixed("Dos  espacios aquí"), "Dos espacios aquí");
        assert!(rules("1,5 kg y 10:30 h, S.A. y e.g. Text").is_empty());
        assert!(rules("Sonrisa :) y guiño ;) y ... puntos").is_empty());
        assert!(rules("    sangría y salto final  ").is_empty());
        assert!(rules("Emoji :smile: aquí").is_empty());
    }

    #[test]
    fn opening_question_and_exclamation_marks() {
        assert_eq!(fixed("Qué tal estás?"), "¿Qué tal estás?");
        assert_eq!(fixed("Bien. Y tú qué haces?"), "Bien. ¿Y tú qué haces?");
        assert_eq!(fixed("Qué bien!"), "¡Qué bien!");
        assert_eq!(fixed("- [ ] Vienes mañana?"), "- [ ] ¿Vienes mañana?");
        assert!(rules("¿Vienes? ¡Claro! ¿En serio?!").is_empty());
        assert!(rules("How are you?").is_empty());
        assert!(rules("Si vienes, ¿me avisas?").is_empty());
    }

    #[test]
    fn marks_capitals_and_repeats() {
        assert_eq!(fixed("¿Vienes?."), "¿Vienes?");
        assert_eq!(
            fixed("Terminé el trabajo. luego salí"),
            "Terminé el trabajo. Luego salí"
        );
        assert!(rules("Compré pan, leche, etc. y luego fruta").is_empty());
        assert!(rules("Ver pág. siguiente y p. ej. esto").is_empty());
        assert_eq!(fixed("Uno,, dos"), "Uno, dos");
        assert_eq!(fixed("Fue el el mejor"), "Fue el mejor");
        assert!(rules("No no, ja ja y bla bla").is_empty());
    }

    #[test]
    fn unbalanced_pairs() {
        assert_eq!(rules("Texto (sin cerrar"), ["es.punct.unbalanced"]);
        assert_eq!(rules("Dijo «hola"), ["es.punct.unbalanced"]);
        assert!(rules("Opciones a) una y b) otra :) (bien)").is_empty());
    }

    #[test]
    fn comma_before_adversative_pero() {
        assert_eq!(fixed("Es pobre pero honrado."), "Es pobre, pero honrado.");
        assert!(rules("Pero no vino.").is_empty());
        assert!(rules("Lo quiero, pero no puedo.").is_empty());
        assert!(rules("The word is not used in the sentence the way pero is").is_empty());
    }

    #[test]
    fn sentence_ends_at_a_period_before_a_line_break() {
        assert!(rules("Es honrado.\nHow are you?").is_empty());
    }

    #[test]
    fn soft_wrapped_paragraphs() {
        assert!(rules("Texto (que sigue\n  en otra línea) y fin.").is_empty());
        assert!(rules("Salto duro  \nsiguiente").is_empty());
        assert!(rules("Está oculta. iOS y web no.").is_empty());
    }

    #[test]
    fn masked_spans_are_not_prose() {
        let masked = format!(
            "Usa {} para eso, y {} también.",
            "\0".repeat(6),
            "\0".repeat(4)
        );
        assert!(rules(&masked).is_empty());
    }

    #[test]
    fn a_language_set_by_the_user_wins_over_detection() {
        // Too short to detect: Spanish only when marked.
        assert!(rules("Sale?").is_empty());
        let es = check_line_in("Sale?", Some(Lang::Es));
        assert_eq!(es[0].rule, "es.punct.open_question");
        // Detected as Spanish, but marked English.
        assert!(check_line_in("Qué tal estás?", Some(Lang::En)).is_empty());
    }

    #[test]
    fn offsets_are_utf16() {
        let issues = check_line("🌳 Hola , mundo");
        assert_eq!(issues.len(), 1);
        assert_eq!((issues[0].from, issues[0].to), (7, 9));
    }
}
