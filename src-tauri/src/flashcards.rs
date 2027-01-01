//! A self-contained sheet. Only text fields can cross into the HTML template.
pub struct Card<'a> {
    pub word: &'a str,
    pub gloss: &'a str,
    pub definition: &'a str,
    pub example: &'a str,
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

// Dictionary responses start with the lemma and /IPA/. A saved inflection may
// differ from the lemma. Leave unrecognized first lines on the answer side.
fn split_definition<'a>(word: &str, definition: &'a str) -> (&'a str, &'a str) {
    let definition = definition.trim();
    let (head, body) = definition.split_once('\n').unwrap_or((definition, ""));
    let head = head.trim();
    if let Some((lemma, ipa)) = head.strip_suffix('/').and_then(|s| s.rsplit_once('/')) {
        if (lemma.is_empty() || lemma.ends_with(char::is_whitespace)) && !ipa.trim().is_empty() {
            return (&head[lemma.len()..], body.trim());
        }
    }
    if !body.is_empty() && head.eq_ignore_ascii_case(word.trim()) {
        return ("", body.trim());
    }
    ("", definition)
}

const STYLE: &str = r#"
* { box-sizing: border-box; }
body { margin: 1.5rem; color: #18202e; font: 1rem/1.45 system-ui, sans-serif; }
h1 { font-size: 1.1rem; margin: 0 0 1rem; break-after: avoid; }
main { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 34rem), 1fr)); gap: 1rem; }
article { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid #525b69; }
section { padding: 1rem; overflow-wrap: anywhere; }
section + section { border-left: 1px dashed #525b69; }
small { display: block; font-size: .75em; color: #475569; }
p { margin: .55em 0 0; white-space: pre-wrap; }
.front { text-align: center; background: #f1f5f9; }
.front strong { font-size: 1.45em; }
.example { font-style: italic; }
@page { margin: 12mm; }
@media print {
  body { margin: 0; font-size: 10pt; color: black; }
  main { display: block; }
  article { min-height: 48mm; margin-bottom: 4mm; page-break-inside: avoid; break-inside: avoid; }
  section { padding: 4mm; }
  .front { background: none; }
}
"#;

pub fn render<'a>(
    date: &str,
    lang: &str,
    labels: &[String; 3],
    cards: impl Iterator<Item = Card<'a>>,
) -> (String, String) {
    // The caller derives date from the numeric queue timestamp, never a supplied path.
    let name = format!("Glance-flashcards-{date}.html");
    let lang = match lang {
        "zh-CN" | "zh-TW" => lang,
        _ => "en",
    };
    let [title, front, back] = labels.each_ref().map(|s| escape(s));
    let heading = format!("Glance · {title} · {} UTC", escape(date));
    let mut html = format!(
        r#"<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{heading}</title><style>{STYLE}</style></head>
<body><h1>{heading}</h1><main>"#
    );
    for card in cards {
        let (ipa, body) = split_definition(card.word, card.definition);
        let gloss = card.gloss.trim();
        let example = card.example.trim();
        html.push_str(&format!(
            r#"<article><section class="front"><small>{front}</small><p dir="auto"><strong>{}</strong></p>"#,
            escape(card.word)
        ));
        if !ipa.is_empty() {
            html.push_str(&format!("<p>{}</p>", escape(ipa)));
        }
        html.push_str(&format!(
            r#"</section><section class="back"><small>{back}</small>"#
        ));
        if !gloss.is_empty() && !body.lines().any(|line| line.trim() == gloss) {
            html.push_str(&format!(r#"<p dir="auto">{}</p>"#, escape(gloss)));
        }
        if !body.is_empty() {
            html.push_str(&format!(r#"<p dir="auto">{}</p>"#, escape(body)));
        }
        if !example.is_empty() && example != gloss && !body.contains(example) {
            html.push_str(&format!(
                r#"<p class="example" dir="auto">{}</p>"#,
                escape(example)
            ));
        }
        html.push_str("</section></article>\n");
    }
    html.push_str("</main></body></html>\n");
    (name, html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dated_foldable_sheet_preserves_order_and_offline_print_styles() {
        let cards = [
            Card {
                word: "went",
                gloss: "移动",
                definition: "go  /ɡəʊ/\r\nv. move\r\n\r\nWe went home.",
                example: "We went home.",
            },
            Card {
                word: "手",
                gloss: "hand",
                definition: "hand",
                example: "Raise your hand.",
            },
            Card {
                word: "空",
                gloss: "",
                definition: "",
                example: "",
            },
        ];
        let labels = ["今日複習閃卡".into(), "正面".into(), "背面".into()];
        let (name, html) = render("2024-02-29", "zh-TW", &labels, cards.into_iter());
        assert_eq!(name, "Glance-flashcards-2024-02-29.html");
        assert!(html.starts_with("<!doctype html>\n<html lang=\"zh-TW\">"));
        assert!(html.ends_with("</main></body></html>\n"));
        for expected in [
            "今日複習閃卡",
            "正面",
            "背面",
            "default-src 'none'",
            "@media print",
            "display: grid",
            "page-break-inside: avoid",
            "break-inside: avoid",
        ] {
            assert!(html.contains(expected), "{expected}");
        }
        assert!(!html.contains("src=") && !html.contains("href="));
        let articles: Vec<_> = html.split("<article>").skip(1).collect();
        assert_eq!(articles.len(), 3);
        let (front, back) = articles[0].split_once("</section>").unwrap();
        assert!(front.contains("went") && front.contains("/ɡəʊ/"));
        assert!(!front.contains("移动"));
        assert!(back.contains("移动") && back.contains("v. move"));
        assert_eq!(back.matches("We went home.").count(), 1);
        assert!(articles[1].contains("手") && articles[1].contains("Raise your hand."));
        assert_eq!(articles[1].matches(">hand<").count(), 1);
        assert!(articles[2].contains("空") && !articles[2].contains("example"));
    }

    #[test]
    fn escapes_every_field_and_keeps_non_dictionary_text() {
        let attack = "<img onerror=\"x\">&'";
        let card = Card {
            word: attack,
            gloss: attack,
            definition: "lemma /<x>&/\n</style><script>bad()</script>",
            example: "</section><a href='x'>",
        };
        let labels = [attack.into(), attack.into(), attack.into()];
        let (_, html) = render("2026-12-31", attack, &labels, std::iter::once(card));
        assert!(html.contains("<html lang=\"en\">"));
        assert!(!html.contains("<img") && !html.contains("<script") && !html.contains("<a "));
        assert_eq!(
            html.matches("&lt;img onerror=&quot;x&quot;&gt;&amp;&#39;")
                .count(),
            6
        );
        assert!(html.contains("/&lt;x&gt;&amp;/"));
        assert!(html.contains("&lt;/style&gt;&lt;script&gt;bad()&lt;/script&gt;"));
        assert!(html.contains("&lt;/section&gt;&lt;a href=&#39;x&#39;&gt;"));
        assert_eq!(split_definition("w", "a/b/c/\ntext"), ("", "a/b/c/\ntext"));
        assert_eq!(split_definition("w", "W\ntext"), ("", "text"));
    }
}
