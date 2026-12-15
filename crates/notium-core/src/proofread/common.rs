//! Common writing errors and diacritic accents, batch 2 (docs/SPELLCHECK_PLAN.md
//! §3.4): "tu eres" → "tú eres", "¿Que tal?" → "¿Qué tal?", "haber si" → "a
//! ver si", "pienso de que" → "pienso que"…
//!
//! Each rule is a short pattern over the words of one Spanish sentence, with
//! lists of words around it. Precision over coverage: a pattern is only here if
//! the wrong form can't be right in that context.

use super::lang::{self, Lang};
use super::rules::MASK;
use super::{Fix, Issue, Kind};

/// One word of the line, with what separates it from the next one.
struct Tok {
    /// Character range in the line.
    from: usize,
    to: usize,
    text: String,
    lower: String,
    /// Characters between this word and the next one (or the line end).
    after: String,
    /// Inside `¿…?` / `¡…!`.
    question: bool,
    exclamation: bool,
    /// First word after `¿`/`¡` (or after a preposition that follows it).
    opens: bool,
    /// First word of its sentence.
    starts: bool,
    /// No word after it in the line.
    last: bool,
}

impl Tok {
    fn is(&self, words: &[&str]) -> bool {
        words.contains(&self.lower.as_str())
    }
    /// Separated from the next word by spaces only.
    fn joined(&self) -> bool {
        // A line break inside a paragraph is a soft wrap: still the same phrase.
        !self.after.is_empty()
            && self
                .after
                .chars()
                .all(|c| matches!(c, ' ' | '\u{a0}' | '\n'))
    }
    /// Followed by a closing mark or the end of the text: `. , ; : ? ! …` or nothing.
    fn ends_phrase(&self) -> bool {
        let rest = self.after.trim_start_matches([' ', '\u{a0}', '\n']);
        (rest.is_empty() && self.last)
            || rest.starts_with(['.', ',', ';', ':', '?', '!', '…', ')', '»', '”'])
    }
    /// Followed by `. ? ! …`, a line break or nothing: the sentence ends here.
    fn ends_sentence(&self) -> bool {
        let rest = self.after.trim_start_matches([' ', '\u{a0}', '\n']);
        (rest.is_empty() && self.last) || rest.starts_with(['.', '?', '!', '…'])
    }
}

/// Words of `text` (letters only; masked spans break the sequence).
fn tokens(c: &[char]) -> Vec<Tok> {
    let mut out: Vec<Tok> = Vec::new();
    let (mut question, mut exclamation) = (false, false);
    let mut opens_next = false;
    let mut starts_next = true;
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        if ch.is_alphabetic() {
            let from = i;
            while i < c.len() && c[i].is_alphabetic() {
                i += 1;
            }
            let text: String = c[from..i].iter().collect();
            let lower = text.to_lowercase();
            // "¿Por qué…", "¿De dónde…": the question word comes after the preposition.
            let opens = opens_next;
            opens_next = opens && PREPOSITIONS.contains(&lower.as_str());
            out.push(Tok {
                from,
                to: i,
                text,
                lower,
                after: String::new(),
                question,
                exclamation,
                opens,
                starts: starts_next,
                last: false,
            });
            starts_next = false;
            continue;
        }
        if let Some(last) = out.last_mut() {
            if last.to <= i {
                last.after.push(ch);
            }
        }
        match ch {
            '¿' => (question, opens_next, starts_next) = (true, true, false),
            '¡' => (exclamation, opens_next, starts_next) = (true, true, false),
            '?' => (question, opens_next, starts_next) = (false, false, true),
            '!' => (exclamation, opens_next, starts_next) = (false, false, true),
            '.' | '…' => {
                (question, exclamation, opens_next) = (false, false, false);
                starts_next = true;
            }
            // A masked span ends the run: `after` no longer is only spaces.
            MASK => opens_next = false,
            _ => {}
        }
        i += 1;
    }
    if let Some(last) = out.last_mut() {
        last.last = true;
    }
    out
}

const PREPOSITIONS: &[&str] = &[
    "a", "ante", "con", "contra", "de", "desde", "en", "entre", "hacia", "hasta", "para", "por",
    "según", "sin", "sobre", "tras",
];

/// Question words that take an accent in direct and indirect questions.
const INTERROGATIVES: &[(&str, &str)] = &[
    ("que", "qué"),
    ("quien", "quién"),
    ("quienes", "quiénes"),
    ("como", "cómo"),
    ("cuando", "cuándo"),
    ("donde", "dónde"),
    ("adonde", "adónde"),
    ("cual", "cuál"),
    ("cuales", "cuáles"),
    ("cuanto", "cuánto"),
    ("cuanta", "cuánta"),
    ("cuantos", "cuántos"),
    ("cuantas", "cuántas"),
];

/// Second person present forms that follow the pronoun "tú".
const TU_VERBS: &[&str] = &[
    "eres",
    "estás",
    "estas",
    "tienes",
    "puedes",
    "sabes",
    "quieres",
    "haces",
    "vas",
    "dices",
    "crees",
    "has",
    "sientes",
    "piensas",
    "vienes",
    "debes",
    "necesitas",
    "conoces",
    "entiendes",
    "ves",
    "das",
    "pones",
    "sales",
    "llegas",
    "hablas",
    "vives",
    "trabajas",
    "estabas",
    "eras",
    "tenías",
    "podías",
    "sabías",
    "querías",
    "fuiste",
    "dijiste",
    "hiciste",
    "tuviste",
    "pudiste",
    "estuviste",
    "serás",
    "tendrás",
    "podrás",
    "harás",
    "irás",
    "también",
    "tampoco",
];

/// Finite verbs (third person) that follow the pronoun "él".
const EL_VERBS: &[&str] = &[
    "es", "está", "tiene", "puede", "sabe", "quiere", "hace", "va", "dice", "cree", "ha", "siente",
    "piensa", "viene", "debe", "necesita", "conoce", "fue", "era", "estaba", "tenía", "podía",
    "sabía", "quería", "dijo", "hizo", "tuvo", "pudo", "estuvo", "será", "tendrá", "podrá",
    "había", "habría", "sería", "también", "tampoco",
];

/// Past participles common after "haber" (to tell "ha/haber" from "a/a ver").
const PARTICIPLES: &[&str] = &[
    "sido",
    "estado",
    "tenido",
    "hecho",
    "dicho",
    "visto",
    "ido",
    "venido",
    "llegado",
    "comido",
    "hablado",
    "terminado",
    "acabado",
    "escrito",
    "vuelto",
    "podido",
    "salido",
    "leído",
    "trabajado",
    "querido",
    "pensado",
    "llamado",
    "encontrado",
    "conseguido",
    "empezado",
];

/// Verbs that take "que" without "de" (dequeísmo: "pienso de que").
const DEQUEISMO: &[&str] = &[
    "pienso",
    "piensa",
    "piensas",
    "pensaba",
    "pensé",
    "creo",
    "cree",
    "crees",
    "creía",
    "creí",
    "creemos",
    "opino",
    "opina",
    "considero",
    "considera",
    "supongo",
    "supone",
    "imagino",
    "imagina",
    "digo",
    "dice",
    "dijo",
    "dijeron",
    "afirmo",
    "afirma",
    "afirmó",
    "comentó",
    "parece",
    "parecía",
    "resulta",
    "resultó",
    "sé",
    "sabemos",
    "espero",
];

/// Prepositions before "mí" / "ti" / "él" as a pronoun.
const PRONOUN_PREPOSITIONS: &[&str] = &[
    "a", "ante", "con", "contra", "de", "desde", "en", "hacia", "hasta", "para", "por", "según",
    "sin", "sobre", "tras",
];

/// "Hola" stays "Hola", "HOLA" stays upper case.
fn with_case(original: &str, replacement: &str) -> String {
    let mut chars = original.chars();
    let first_upper = chars.next().is_some_and(char::is_uppercase);
    let all_upper = original.chars().count() > 1 && original.chars().all(char::is_uppercase);
    if all_upper {
        replacement.to_uppercase()
    } else if first_upper {
        let mut r = replacement.chars();
        r.next()
            .map(|f| f.to_uppercase().chain(r).collect())
            .unwrap_or_default()
    } else {
        replacement.to_string()
    }
}

struct Out<'a> {
    u16: &'a [usize],
    issues: Vec<Issue>,
}

impl Out<'_> {
    /// Replace the characters `from..to` with `insert`.
    fn push(&mut self, from: usize, to: usize, rule: &'static str, insert: String) {
        self.issues.push(Issue {
            from: self.u16[from],
            to: self.u16[to],
            rule,
            kind: Kind::Grammar,
            fixes: vec![Fix {
                from: self.u16[from],
                to: self.u16[to],
                insert,
            }],
        });
    }
    /// Replace one word, keeping its case.
    fn word(&mut self, t: &Tok, rule: &'static str, replacement: &str) {
        self.push(t.from, t.to, rule, with_case(&t.text, replacement));
    }
}

/// All batch 2 rules on one masked line, detecting the language of each sentence.
pub fn check_line(text: &str) -> Vec<Issue> {
    check_line_in(text, None)
}

/// All batch 2 rules on one masked line written in `forced` (`None`: detect it).
pub fn check_line_in(text: &str, forced: Option<Lang>) -> Vec<Issue> {
    let c: Vec<char> = text.chars().collect();
    let mut u16 = Vec::with_capacity(c.len() + 1);
    let mut pos = 0;
    for ch in &c {
        u16.push(pos);
        pos += ch.len_utf16();
    }
    u16.push(pos);
    let toks = tokens(&c);
    let mut out = Out {
        u16: &u16,
        issues: Vec::new(),
    };
    // Spanish rules only on sentences that are not English.
    let mut spanish = vec![false; toks.len()];
    let mut start = 0;
    for i in 0..toks.len() {
        if i + 1 == toks.len() || toks[i + 1].starts {
            let from = toks[start].from;
            let to = toks[i].to;
            let s: String = c[from..to].iter().collect();
            let es = match forced {
                Some(l) => l == Lang::Es,
                None => lang::detect(&s) != Lang::En,
            };
            spanish[start..=i].fill(es);
            start = i + 1;
        }
    }
    for (i, es) in spanish.iter().enumerate() {
        if *es {
            check_at(&toks, i, &mut out);
        }
    }
    out.issues.sort_by_key(|i| (i.from, i.to));
    out.issues.dedup_by_key(|i| (i.from, i.to));
    out.issues
}

/// Rules that start at word `i`.
fn check_at(toks: &[Tok], i: usize, out: &mut Out) {
    let t = &toks[i];
    // Next word only when nothing but spaces sits in between.
    let next = toks.get(i + 1).filter(|_| t.joined());
    let next2 = next.and_then(|n| toks.get(i + 2).filter(|_| n.joined()));
    let prev = i
        .checked_sub(1)
        .map(|p| &toks[p])
        .filter(|p| p.joined() && !t.starts);
    let w = t.lower.as_str();

    // ¿Que tal? ¡Que bien! ¿De donde vienes? → qué, dónde…
    if t.opens && (t.question || t.exclamation) {
        if let Some((_, accented)) = INTERROGATIVES.iter().find(|(plain, _)| *plain == w) {
            out.word(t, "es.dia.interrogative", accented);
        }
        // ¿Porque no vienes? → ¿Por qué…?
        if w == "porque" && t.question {
            out.word(t, "es.conf.porque", "por qué");
        }
        if w == "por" && t.question && next.is_some_and(|n| n.lower == "que") {
            let n = next.unwrap();
            out.word(n, "es.dia.interrogative", "qué");
        }
    }

    // "No sé que hacer", "no sé (bien) donde está" → qué, dónde.
    if (w == "sé" || w == "se") && prev.is_some_and(|p| p.lower == "no") {
        // "bien" in between: "no sé bien cómo".
        let (next, next2) = if next.is_some_and(|n| n.lower == "bien") {
            let n2 = next2;
            (n2, n2.and_then(|n| toks.get(i + 3).filter(|_| n.joined())))
        } else {
            (next, next2)
        };
        if let Some(n) = next {
            if let Some((_, accented)) = INTERROGATIVES
                .iter()
                .find(|(plain, _)| *plain == n.lower && *plain != "cual" && *plain != "cuales")
            {
                // "que" only before an infinitive or a pronoun: "no sé que decir".
                let ok = n.lower != "que"
                    || next2.is_some_and(|n2| {
                        n2.lower.ends_with("ar")
                            || n2.lower.ends_with("er")
                            || n2.lower.ends_with("ir")
                            || n2.is(&[
                                "me", "te", "le", "lo", "la", "nos", "os", "les", "hacer", "pasa",
                                "pasó", "es", "era", "hay",
                            ])
                    });
                if ok && !n.question {
                    out.word(n, "es.dia.interrogative", accented);
                }
            }
        }
    }

    // "No se si…", "no se.", "lo se" → sé.
    if w == "se" {
        let after_no = prev.is_some_and(|p| p.lower == "no");
        let after_lo = prev.is_some_and(|p| p.lower == "lo") && t.ends_phrase();
        let after_bien = if next.is_some_and(|n| n.lower == "bien") {
            next2
        } else {
            next
        };
        let knowing = t.ends_phrase()
            || after_bien.is_some_and(|n| {
                n.is(&[
                    "si", "qué", "que", "dónde", "donde", "cómo", "como", "cuándo", "cuando",
                    "quién", "quien", "nada", "cuál", "por",
                ])
            });
        // "no se que" + noun ("no se que haya…") is rare; "no se por qué" too.
        let por_que = next.is_some_and(|n| n.lower == "por")
            && next2.is_some_and(|n2| n2.is(&["qué", "que"]));
        let por_ok = next.is_none_or(|n| n.lower != "por") || por_que;
        if (after_no && knowing && por_ok) || after_lo {
            out.word(t, "es.dia.se_sé", "sé");
        }
    }

    // "tu eres", "y tu?", "para tu." → tú.
    if w == "tu" {
        let verb = next.is_some_and(|n| n.is(TU_VERBS));
        let alone = t.ends_phrase()
            && prev.is_some_and(|p| p.is(&["y", "o", "que", "como", "sino", "ni"]))
            || t.ends_phrase() && t.starts
            || t.ends_phrase() && prev.is_some_and(|p| p.is(PRONOUN_PREPOSITIONS));
        if verb || alone {
            out.word(t, "es.dia.tu_tú", "tú");
        }
    }

    // "el es", "para el." → él.
    if w == "el" {
        let verb = next.is_some_and(|n| n.is(EL_VERBS));
        let alone = t.ends_phrase()
            && prev.is_some_and(|p| {
                p.is(PRONOUN_PREPOSITIONS) || p.is(&["y", "o", "que", "como", "ni"])
            });
        if verb || alone {
            out.word(t, "es.dia.el_él", "él");
        }
    }

    // "para mi.", "a mi me gusta" → mí.
    if w == "mi" && prev.is_some_and(|p| p.is(PRONOUN_PREPOSITIONS)) {
        let pronoun = t.ends_phrase()
            || next.is_some_and(|n| n.is(&["me", "mismo", "misma", "no", "también", "tampoco"]));
        if pronoun {
            out.word(t, "es.dia.mi_mí", "mí");
        }
    }

    // "creo que si.", "Si, claro", "eso si," → sí.
    if w == "si" {
        let end = t.ends_sentence();
        let comma = t.after.trim_start().starts_with(',')
            && (t.starts
                || prev.is_some_and(|p| {
                    p.is(&[
                        "eso", "que", "pues", "claro", "ahora", "ahí", "esto", "también",
                    ])
                }));
        if (end && (prev.is_some() || t.starts)) || comma {
            out.word(t, "es.dia.si_sí", "sí");
        }
    }

    // "lo mas importante", "mas grande" → más (the adversative "mas" follows a comma).
    if w == "mas" && !t.starts && prev.is_some() {
        out.word(t, "es.dia.mas_más", "más");
    }

    // "el porque", "el por qué" → el porqué (the noun).
    if w == "el" {
        if let Some(n) = next {
            if n.lower == "porque" {
                out.word(n, "es.conf.porque", "porqué");
            } else if n.lower == "por" && next2.is_some_and(|n2| n2.is(&["qué", "que"])) {
                let n2 = next2.unwrap();
                out.push(
                    n.from,
                    n2.to,
                    "es.conf.porque",
                    with_case(&n.text, "porqué"),
                );
            }
        }
    }

    // "haber si viene" → a ver si.
    if w == "haber"
        && next.is_some_and(|n| n.lower == "si")
        && !prev.is_some_and(|p| {
            p.is(&[
                "va", "puede", "debe", "debería", "podría", "suele", "tiene", "tendría", "de",
                "sin", "por", "para",
            ])
        })
    {
        out.word(t, "es.conf.haber_a_ver", "a ver");
    }
    // "a ver sido" → haber sido; "a sido" → ha sido.
    if w == "a" {
        if let Some(n) = next {
            if n.lower == "ver" && next2.is_some_and(|n2| n2.is(PARTICIPLES)) {
                out.push(
                    t.from,
                    n.to,
                    "es.conf.haber_a_ver",
                    with_case(&t.text, "haber"),
                );
            } else if n.is(PARTICIPLES)
                && n.lower != "hecho"
                && prev.is_some_and(|p| {
                    p.is(&[
                        "me", "te", "se", "le", "lo", "la", "nos", "os", "les", "él", "ella",
                        "usted", "quien", "que", "no", "ya", "nunca", "siempre", "también",
                    ])
                })
            {
                out.word(t, "es.conf.haber_a_ver", "ha");
            }
        }
    }
    // "va haber" → va a haber.
    if w == "va" && next.is_some_and(|n| n.lower == "haber") {
        let n = next.unwrap();
        out.push(
            t.from,
            n.to,
            "es.conf.haber_a_ver",
            with_case(&t.text, "va a haber"),
        );
    }

    // "he echo", "de echo" → hecho.
    if w == "echo"
        && prev.is_some_and(|p| {
            p.is(&[
                "he",
                "has",
                "ha",
                "hemos",
                "habéis",
                "han",
                "había",
                "habías",
                "habíamos",
                "habían",
                "haber",
                "habría",
                "hubiera",
                "de",
                "lo",
            ])
        })
    {
        out.word(t, "es.conf.echo_hecho", "hecho");
    }

    // "ay que ir" → hay que; "por hay" → por ahí.
    if w == "ay"
        && next.is_some_and(|n| n.lower == "que")
        && next2.is_some_and(|n2| is_infinitive(&n2.lower))
    {
        out.word(t, "es.conf.ay_hay_ahí", "hay");
    }
    if w == "hay"
        && prev.is_some_and(|p| p.is(&["por", "de", "desde", "hasta", "allí", "aquí"]))
        && t.ends_phrase()
    {
        out.word(t, "es.conf.ay_hay_ahí", "ahí");
    }
    if w == "ahí"
        && next.is_some_and(|n| n.lower == "que")
        && next2.is_some_and(|n2| is_infinitive(&n2.lower))
    {
        out.word(t, "es.conf.ay_hay_ahí", "hay");
    }

    // "que halla sido" → haya.
    if (w == "halla" || w == "aya") && next.is_some_and(|n| n.is(PARTICIPLES)) {
        out.word(t, "es.conf.haya_halla", "haya");
    }

    // "¡Valla!", "que te valla bien" → vaya.
    if w == "valla" {
        let interjection = t.opens && t.exclamation;
        let verb = prev.is_some_and(|p| {
            p.is(&[
                "que", "se", "me", "te", "le", "nos", "os", "les", "no", "ya",
            ])
        });
        if interjection || verb {
            out.word(t, "es.conf.vaya_valla", "vaya");
        }
    }

    // "pienso de que" → pienso que.
    if t.is(DEQUEISMO)
        && next.is_some_and(|n| n.lower == "de")
        && next2.is_some_and(|n2| n2.lower == "que")
    {
        let n = next.unwrap();
        let n2 = next2.unwrap();
        out.push(n.from, n2.from, "es.style.dequeismo", String::new());
    }

    // "me acuerdo que", "me di cuenta que", "a pesar que" → … de que.
    if w == "que" {
        let queismo = prev.is_some_and(|p| {
            let pp = i.checked_sub(2).map(|k| &toks[k]).filter(|k| k.joined());
            match p.lower.as_str() {
                "acuerdo" | "acuerdas" | "acuerda" | "acordé" | "acordaba" | "alegro"
                | "alegra" | "olvidé" | "olvidó" | "enteré" | "enteró" | "entero" => {
                    pp.is_some_and(|k| k.is(&["me", "te", "se", "nos", "os"]))
                }
                "cuenta" => pp.is_some_and(|k| {
                    k.is(&[
                        "di", "dio", "diste", "dimos", "dieron", "doy", "das", "da", "dan",
                        "damos", "dado", "dar",
                    ])
                }),
                "seguro" | "segura" | "seguros" | "seguras" => pp.is_some_and(|k| {
                    k.is(&[
                        "estoy", "estás", "está", "estamos", "están", "estaba", "estaban",
                        "estuve", "estaré",
                    ])
                }),
                "pesar" => pp.is_some_and(|k| k.lower == "a"),
                "caso" => pp.is_some_and(|k| k.lower == "en"),
                _ => false,
            }
        });
        if queismo {
            out.push(t.from, t.from, "es.style.queismo", "de ".to_string());
        }
    }

    // "si no que" (no comma) → sino que.
    if w == "si"
        && next.is_some_and(|n| n.lower == "no")
        && next2.is_some_and(|n2| n2.lower == "que")
    {
        let n = next.unwrap();
        out.push(t.from, n.to, "es.conf.sino", with_case(&t.text, "sino"));
    }
}

fn is_infinitive(w: &str) -> bool {
    w == "ir"
        || w.chars().count() > 3 && (w.ends_with("ar") || w.ends_with("er") || w.ends_with("ir"))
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
    fn question_words() {
        assert_eq!(fixed("¿Que tal estás?"), "¿Qué tal estás?");
        assert_eq!(fixed("¿De donde vienes?"), "¿De dónde vienes?");
        assert_eq!(fixed("¡Que bien!"), "¡Qué bien!");
        assert_eq!(fixed("¿Por que no vienes?"), "¿Por qué no vienes?");
        assert_eq!(fixed("¿Porque no vienes?"), "¿Por qué no vienes?");
        assert_eq!(fixed("No sé que hacer."), "No sé qué hacer.");
        assert_eq!(fixed("No sé donde está."), "No sé dónde está.");
        assert!(rules("¿Vienes cuando puedas?").is_empty());
        assert!(rules("Dice que viene cuando pueda.").is_empty());
        assert!(rules("Lo hago porque quiero.").is_empty());
    }

    #[test]
    fn accents_that_tell_words_apart() {
        assert_eq!(fixed("No se si vendrá."), "No sé si vendrá.");
        assert_eq!(fixed("Ya lo se."), "Ya lo sé.");
        assert_eq!(fixed("No se."), "No sé.");
        assert_eq!(
            fixed("No se bien como hacerlo."),
            "No sé bien cómo hacerlo."
        );
        assert!(rules("No se lleva bien con nadie.").is_empty());
        assert_eq!(fixed("Tu eres el mejor."), "Tú eres el mejor.");
        assert_eq!(fixed("¿Y tu?"), "¿Y tú?");
        assert_eq!(fixed("Esto es para tu."), "Esto es para tú.");
        assert_eq!(fixed("El es mi hermano."), "Él es mi hermano.");
        assert_eq!(fixed("Se lo di a el."), "Se lo di a él.");
        assert_eq!(fixed("A mi me gusta."), "A mí me gusta.");
        assert_eq!(fixed("Es para mi."), "Es para mí.");
        assert_eq!(fixed("Creo que si."), "Creo que sí.");
        assert_eq!(fixed("Si, claro."), "Sí, claro.");
        assert_eq!(fixed("Es lo mas importante."), "Es lo más importante.");
        assert!(rules("Tu casa es mi casa y el coche es tuyo.").is_empty());
        assert!(rules("No se mueve. Se lo dije. Si vienes, avisa.").is_empty());
        assert!(rules("Lo intentó, mas no pudo.").is_empty());
        assert!(rules("Para mi hermano y de mi casa.").is_empty());
        assert!(rules("Dime si.").len() == 1);
    }

    #[test]
    fn confused_words() {
        assert_eq!(fixed("Haber si vienes."), "A ver si vienes.");
        assert_eq!(fixed("Debe de a ver sido él."), "Debe de haber sido él.");
        assert_eq!(fixed("Ya a llegado."), "Ya ha llegado.");
        assert_eq!(fixed("Va haber problemas."), "Va a haber problemas.");
        assert_eq!(fixed("Lo he echo yo."), "Lo he hecho yo.");
        assert_eq!(fixed("De echo, no."), "De hecho, no.");
        assert_eq!(fixed("Ay que ir."), "Hay que ir.");
        assert_eq!(fixed("Está por hay."), "Está por ahí.");
        assert_eq!(fixed("Ojalá que halla venido."), "Ojalá que haya venido.");
        assert_eq!(fixed("¡Valla día!"), "¡Vaya día!");
        assert_eq!(fixed("Que te valla bien."), "Que te vaya bien.");
        assert_eq!(fixed("El por qué de todo."), "El porqué de todo.");
        assert_eq!(
            fixed("No es eso, si no que llueve."),
            "No es eso, sino que llueve."
        );
        assert!(rules("Hay que ir a ver la valla. Echo de menos el mar.").is_empty());
        assert!(rules("Voy a ver si viene. Puede haber si acaso dos.").is_empty());
        assert!(rules("Ahí hay un perro y ¡ay, qué dolor!").is_empty());
    }

    #[test]
    fn que_with_and_without_de() {
        assert_eq!(fixed("Pienso de que es así."), "Pienso que es así.");
        assert_eq!(fixed("Me acuerdo que llovía."), "Me acuerdo de que llovía.");
        assert_eq!(
            fixed("Me di cuenta que era tarde."),
            "Me di cuenta de que era tarde."
        );
        assert_eq!(
            fixed("Estoy seguro que vendrá."),
            "Estoy seguro de que vendrá."
        );
        assert_eq!(fixed("A pesar que llovía."), "A pesar de que llovía.");
        assert!(
            rules("Me alegro de que vengas. Seguro que viene. Antes de que llegue.").is_empty()
        );
    }

    #[test]
    fn english_and_masked_text_are_left_alone() {
        assert!(rules("Tu is not a word. El Paso is a city. If you see mas, skip it.").is_empty());
        assert!(rules("Usa \0\0\0 si \0\0 no.").is_empty());
    }

    #[test]
    fn a_language_set_by_the_user_wins_over_detection() {
        assert!(check_line_in("Tu eres el mejor.", Some(Lang::En)).is_empty());
        assert_eq!(
            check_line_in("Si, ok.", Some(Lang::Es))[0].rule,
            "es.dia.si_sí"
        );
    }

    #[test]
    fn case_is_kept() {
        assert_eq!(fixed("¿QUE pasa?"), "¿QUÉ pasa?");
    }
}
