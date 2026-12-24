//! The scan of a JSON text, the one scanner behind every JSON file an operator writes. In
//! [`Mode::Strict`] it accepts RFC 8259 JSON, as an agent's settings are. In [`Mode::Comments`] it
//! also accepts `//` and `/* */` comments and a comma after the last item of an object or an array,
//! as tsconfig reads its files. The scan is hand-written so a text that does not parse names the
//! first character it cannot accept, or the end of a text that ends early, and so a caller that
//! edits the text knows where each value sits.

/// What a scan accepts beyond strict JSON.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mode {
    /// RFC 8259 JSON alone.
    #[cfg_attr(not(feature = "installation"), allow(dead_code))]
    Strict,
    /// JSON with comments and trailing commas.
    #[cfg_attr(not(feature = "config"), allow(dead_code))]
    Comments,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Space,
    Comment,
    String,
    Number,
    Literal,
    Punctuation,
}

/// One token of the text: its kind, its source, and the byte offset it starts at.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Token<'a> {
    pub(crate) kind: Kind,
    pub(crate) text: &'a str,
    pub(crate) start: usize,
}

impl Token<'_> {
    /// The byte offset right after the token.
    pub(crate) fn end(&self) -> usize {
        self.start + self.text.len()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Container {
    Array,
    Object,
}

/// One part of the document, in the text's order.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Part<'a> {
    /// A container opens; the byte offset of its bracket.
    Open(
        Container,
        #[cfg_attr(not(feature = "installation"), allow(dead_code))] usize,
    ),
    /// The innermost container closes; the byte offset right after its bracket.
    Close(#[cfg_attr(not(feature = "installation"), allow(dead_code))] usize),
    /// The name of the member whose value comes next.
    Key(Token<'a>),
    /// A string, a number, `true`, `false`, or `null`.
    Scalar(Token<'a>),
}

/// Where a token ends when one of its kind starts at `at`, or `None`.
fn space(bytes: &[u8], at: usize) -> Option<usize> {
    let length = bytes[at..]
        .iter()
        .take_while(|byte| matches!(byte, b' ' | b'\t' | b'\n' | b'\r'))
        .count();
    (length > 0).then_some(at + length)
}

fn comment(text: &str, at: usize) -> Option<usize> {
    let rest = &text[at..];
    if let Some(line) = rest.strip_prefix("//") {
        let length = line.find(['\n', '\r']).unwrap_or(line.len());
        return Some(at + 2 + length);
    }
    let block = rest.strip_prefix("/*")?;
    block.find("*/").map(|close| at + 2 + close + 2)
}

/// The end of a string's valid start: its opening quote and every character or escape its body
/// holds, up to the first that breaks it or the closing quote.
fn string_body(text: &str, at: usize) -> usize {
    let bytes = text.as_bytes();
    let mut index = at + 1;
    while index < bytes.len() {
        match bytes[index] {
            b'"' | 0x00..=0x1f => return index,
            b'\\' => {
                let escape = bytes.get(index + 1).copied();
                match escape {
                    Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't') => index += 2,
                    Some(b'u')
                        if bytes
                            .get(index + 2..index + 6)
                            .is_some_and(|digits| digits.iter().all(u8::is_ascii_hexdigit)) =>
                    {
                        index += 6;
                    }
                    _ => return index,
                }
            }
            _ => index += 1,
        }
    }
    index
}

fn string(text: &str, at: usize) -> Option<usize> {
    if text.as_bytes().get(at) != Some(&b'"') {
        return None;
    }
    let end = string_body(text, at);
    (text.as_bytes().get(end) == Some(&b'"')).then_some(end + 1)
}

fn digits(bytes: &[u8], at: usize) -> usize {
    bytes[at..]
        .iter()
        .take_while(|byte| byte.is_ascii_digit())
        .count()
}

/// `-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?`, each optional part taken only when whole.
fn number(bytes: &[u8], at: usize) -> Option<usize> {
    let mut index = at;
    if bytes.get(index) == Some(&b'-') {
        index += 1;
    }
    match bytes.get(index) {
        Some(b'0') => index += 1,
        Some(b'1'..=b'9') => index += digits(bytes, index),
        _ => return None,
    }
    if bytes.get(index) == Some(&b'.') {
        let fraction = digits(bytes, index + 1);
        if fraction > 0 {
            index += 1 + fraction;
        }
    }
    if let Some(sign) = exponent_mark(bytes, index) {
        let exponent = digits(bytes, sign);
        if exponent > 0 {
            index = sign + exponent;
        }
    }
    Some(index)
}

/// Where an exponent's digits start when `e` or `E` and an optional sign stand at `at`.
fn exponent_mark(bytes: &[u8], at: usize) -> Option<usize> {
    matches!(bytes.get(at), Some(b'e' | b'E'))
        .then(|| at + 1 + usize::from(matches!(bytes.get(at + 1), Some(b'+' | b'-'))))
}

fn literal(text: &str, at: usize) -> Option<usize> {
    ["true", "false", "null"]
        .iter()
        .find(|word| text[at..].starts_with(*word))
        .map(|word| at + word.len())
}

/// The token at a byte offset, or `None` where nothing matches.
fn token_at(text: &str, at: usize, mode: Mode) -> Option<Token<'_>> {
    let bytes = text.as_bytes();
    let (kind, end) = space(bytes, at)
        .map(|end| (Kind::Space, end))
        .or_else(|| {
            (mode == Mode::Comments)
                .then(|| comment(text, at))
                .flatten()
                .map(|end| (Kind::Comment, end))
        })
        .or_else(|| string(text, at).map(|end| (Kind::String, end)))
        .or_else(|| number(bytes, at).map(|end| (Kind::Number, end)))
        .or_else(|| literal(text, at).map(|end| (Kind::Literal, end)))
        .or_else(|| {
            matches!(bytes[at], b'{' | b'}' | b'[' | b']' | b':' | b',')
                .then_some((Kind::Punctuation, at + 1))
        })?;
    Some(Token {
        kind,
        text: &text[at..end],
        start: at,
    })
}

/// Where a strict scan finds a number cut short: a point or an exponent with no digit after it.
/// The token holds the longest valid number, so the digit is missing where the next character
/// starts one.
fn cut_short(bytes: &[u8], token: &Token<'_>) -> Option<usize> {
    let end = token.end();
    if token.text.contains(['e', 'E']) {
        return None;
    }
    if !token.text.contains('.') && bytes.get(end) == Some(&b'.') {
        return Some(end + 1);
    }
    exponent_mark(bytes, end)
}

/// What the scan expects next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Expect {
    Value,
    Item,
    Member,
    Colon,
    After,
    End,
}

/// The scan's state: what it expects, the open containers, and whether a comma was just read.
struct Scanner {
    mode: Mode,
    expect: Expect,
    open: Vec<Container>,
    comma: bool,
}

impl Scanner {
    fn follows(&mut self, expected: &[Expect], next: Expect) -> bool {
        if !expected.contains(&self.expect) {
            return false;
        }
        self.expect = next;
        true
    }

    fn after_value(&self) -> Expect {
        if self.open.is_empty() {
            Expect::End
        } else {
            Expect::After
        }
    }

    /// Whether a value may stand at the scan's place.
    fn takes_value(&self) -> bool {
        matches!(self.expect, Expect::Value | Expect::Item)
    }

    /// Reads one token that is not space or a comment: the part it stands for, `None` within for a
    /// comma or a colon, and `None` when it may not stand there.
    fn read<'a>(&mut self, token: Token<'a>) -> Option<Option<Part<'a>>> {
        let trailing = std::mem::take(&mut self.comma) && self.mode == Mode::Strict;
        match token.text {
            "[" | "{" => {
                let (container, next) = if token.text == "[" {
                    (Container::Array, Expect::Item)
                } else {
                    (Container::Object, Expect::Member)
                };
                if !self.follows(&[Expect::Value, Expect::Item], next) {
                    return None;
                }
                self.open.push(container);
                Some(Some(Part::Open(container, token.start)))
            }
            "]" | "}" => {
                let closed = if token.text == "]" {
                    Container::Array
                } else {
                    Container::Object
                };
                if self.open.last() != Some(&closed)
                    || trailing
                    || !self.follows(
                        &[Expect::After, Expect::Item, Expect::Member],
                        Expect::After,
                    )
                {
                    return None;
                }
                self.open.pop();
                self.expect = self.after_value();
                Some(Some(Part::Close(token.end())))
            }
            "," => {
                let next = match self.open.last()? {
                    Container::Array => Expect::Item,
                    Container::Object => Expect::Member,
                };
                self.comma = self.follows(&[Expect::After], next);
                self.comma.then_some(None)
            }
            ":" => self
                .follows(&[Expect::Colon], Expect::Value)
                .then_some(None),
            _ if token.kind == Kind::String && self.expect == Expect::Member => {
                self.expect = Expect::Colon;
                Some(Some(Part::Key(token)))
            }
            _ => {
                let next = self.after_value();
                self.follows(&[Expect::Value, Expect::Item], next)
                    .then_some(Some(Part::Scalar(token)))
            }
        }
    }

    /// Where the text breaks at an offset no token matches. A comments scan judges a broken string
    /// inside it and any other character where it stands. A strict scan reads as RFC 8259's grammar
    /// does: it enters a string or a number only where one may stand.
    fn unmatched(&self, text: &str, at: usize) -> usize {
        let strict = self.mode == Mode::Strict;
        match text.as_bytes()[at] {
            b'"' if !strict || self.takes_value() || self.expect == Expect::Member => {
                string_body(text, at)
            }
            b'-' if strict && self.takes_value() => at + 1,
            _ => at,
        }
    }
}

/// Hands each part of a JSON text to `read` in the text's order, or answers the byte offset where
/// the text breaks, by when `read` has the parts before it.
pub(crate) fn scan<'a>(
    text: &'a str,
    mode: Mode,
    mut read: impl FnMut(Part<'a>),
) -> Result<(), usize> {
    let mut scanner = Scanner {
        mode,
        expect: Expect::Value,
        open: Vec::new(),
        comma: false,
    };
    let mut index = 0;
    while index < text.len() {
        let token = token_at(text, index, mode).ok_or_else(|| scanner.unmatched(text, index))?;
        index = token.end();
        if matches!(token.kind, Kind::Space | Kind::Comment) {
            continue;
        }
        let part = scanner.read(token).ok_or(token.start)?;
        if mode == Mode::Strict
            && token.kind == Kind::Number
            && let Some(offset) = cut_short(text.as_bytes(), &token)
        {
            return Err(offset);
        }
        if let Some(part) = part {
            read(part);
        }
    }
    if scanner.expect == Expect::End {
        Ok(())
    } else {
        Err(text.len())
    }
}

/// A number token's value as `JSON.parse` reads it: a 64-bit float, which an overflowing literal
/// turns into an infinity.
pub(crate) fn number_of(source: &str) -> f64 {
    source.parse().unwrap_or(f64::NAN)
}

/// A string token's text, its escapes decoded. A surrogate escape pairs with the next one; a lone
/// surrogate, which Rust's strings cannot hold, reads as U+FFFD.
pub(crate) fn decode_string(source: &str) -> String {
    let body = &source[1..source.len() - 1];
    let mut decoded = String::with_capacity(body.len());
    let mut units: Vec<u16> = Vec::new();
    let mut characters = body.chars();
    let flush = |units: &mut Vec<u16>, decoded: &mut String| {
        decoded.extend(char::decode_utf16(units.drain(..)).map(|unit| unit.unwrap_or('\u{fffd}')));
    };
    while let Some(character) = characters.next() {
        if character != '\\' {
            flush(&mut units, &mut decoded);
            decoded.push(character);
            continue;
        }
        let escaped = match characters.next() {
            Some('b') => '\u{8}',
            Some('f') => '\u{c}',
            Some('n') => '\n',
            Some('r') => '\r',
            Some('t') => '\t',
            Some('u') => {
                let hex: String = characters.by_ref().take(4).collect();
                units.push(u16::from_str_radix(&hex, 16).unwrap_or(0xfffd));
                continue;
            }
            Some(other) => other,
            None => break,
        };
        flush(&mut units, &mut decoded);
        decoded.push(escaped);
    }
    flush(&mut units, &mut decoded);
    decoded
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The byte offset where a strict scan breaks, or `None` for strict JSON.
    fn broken(text: &str) -> Option<usize> {
        scan(text, Mode::Strict, |_| {}).err()
    }

    #[test]
    fn a_strict_scan_accepts_json_alone() {
        for text in [
            "{}",
            " [1, -0.5e+3, \"x\\n\", true, null]\n",
            "{\"a\": {\"b\": []}}",
        ] {
            assert_eq!(broken(text), None, "{text:?}");
        }
        for (text, offset) in [
            ("", 0),
            ("{\n  // mine\n}", 4),
            ("[1,]", 3),
            ("{\"a\": 1,}", 8),
            ("[1 /* one */]", 3),
        ] {
            assert_eq!(broken(text), Some(offset), "{text:?}");
        }
    }

    #[test]
    fn a_strict_scan_breaks_where_the_grammar_needs_another_character() {
        for (text, offset) in [
            // A number that ends early lacks the digit after its sign, point, or exponent.
            ("[-]", 2),
            ("[1.]", 3),
            ("[1.x]", 3),
            ("[1e]", 3),
            ("[1.5E+]", 6),
            ("[1e5.2]", 4),
            ("[01]", 2),
            // A string is entered only where one may stand.
            ("[\"a\\x\"]", 3),
            ("[1 \"a\\x\"]", 3),
            ("{\"a\" \"b", 5),
            ("[\"a", 3),
        ] {
            assert_eq!(broken(text), Some(offset), "{text:?}");
        }
    }
}
