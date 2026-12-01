//! POSIX locale selection and CLDR canonicalization for the language phrasebooks match.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;

use super::Env;

const ENGLISH: &str = "en";

/// Resolves the first nonempty `LC_ALL`, `LC_MESSAGES`, or `LANG` as a canonical locale tag.
/// The default and any invalid value read as `en`.
#[must_use]
pub fn resolve_locale(env: &Env) -> String {
    ["LC_ALL", "LC_MESSAGES", "LANG"]
        .into_iter()
        .filter_map(|name| env.get(name))
        .find(|value| !value.is_empty())
        .map_or_else(|| ENGLISH.to_owned(), |value| posix_locale(value))
}

pub(crate) fn handle_locale(locale: Option<&str>, env: &Env) -> String {
    match locale.filter(|value| !value.is_empty()) {
        Some(locale) => posix_locale(locale),
        None => resolve_locale(env),
    }
}

fn posix_locale(value: &str) -> String {
    let mut parts = value.split('@');
    let base = parts
        .next()
        .unwrap_or_default()
        .split('.')
        .next()
        .unwrap_or_default();
    if matches!(base, "C" | "POSIX") {
        return ENGLISH.to_owned();
    }
    let modifier = parts.next().unwrap_or_default().to_ascii_lowercase();
    let base = base.replace('_', "-");
    let (language, rest) = base.split_once('-').unwrap_or((&base, ""));
    let tag = match modifier.as_str() {
        "latin" | "cyrillic" | "devanagari" => {
            let script = match modifier.as_str() {
                "latin" => "Latn",
                "cyrillic" => "Cyrl",
                _ => "Deva",
            };
            if base.contains('-') {
                format!("{language}-{script}-{rest}")
            } else {
                format!("{language}-{script}")
            }
        }
        "valencia" => format!("{base}-valencia"),
        _ => base,
    };
    canonical_locale(&tag).unwrap_or_else(|| ENGLISH.to_owned())
}

pub(crate) fn language(locale: &str) -> &str {
    locale.split('-').next().unwrap_or_default()
}

pub(crate) fn is_language_shape(key: &str) -> bool {
    matches!(key.len(), 2 | 3) && key.bytes().all(|byte| byte.is_ascii_lowercase())
}

type AliasTable = BTreeMap<&'static str, BTreeMap<&'static str, &'static str>>;

fn alias(kind: &str, key: &str) -> Option<&'static str> {
    static ALIASES: OnceLock<AliasTable> = OnceLock::new();
    let table = ALIASES.get_or_init(|| {
        let mut tables = AliasTable::new();
        for line in include_str!("locale_aliases.tsv")
            .lines()
            .filter(|line| !line.starts_with('#'))
        {
            let mut columns = line.split('\t');
            if let (Some(section), Some(key), Some(value)) =
                (columns.next(), columns.next(), columns.next())
            {
                tables.entry(section).or_default().insert(key, value);
            }
        }
        tables
    });
    table.get(kind)?.get(key).copied()
}

fn letters(tag: &str) -> bool {
    tag.bytes().all(|byte| byte.is_ascii_alphabetic())
}

fn digits(tag: &str) -> bool {
    tag.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_script(tag: &str) -> bool {
    tag.len() == 4 && letters(tag)
}

fn is_region(tag: &str) -> bool {
    (tag.len() == 2 && letters(tag)) || (tag.len() == 3 && digits(tag))
}

fn is_variant(tag: &str) -> bool {
    (5..=8).contains(&tag.len()) || (tag.len() == 4 && tag.as_bytes()[0].is_ascii_digit())
}

#[derive(Clone)]
struct LocaleBase<'a> {
    language: &'a str,
    script: Option<&'a str>,
    region: Option<&'a str>,
    variants: BTreeSet<&'a str>,
}

impl<'a> LocaleBase<'a> {
    fn parse(parts: &mut &[&'a str]) -> Option<Self> {
        let (language, rest) = parts.split_first()?;
        if !matches!(language.len(), 2 | 3 | 5..=8) || !letters(language) {
            return None;
        }
        *parts = rest;
        let script = take_if(parts, is_script);
        let region = take_if(parts, is_region);
        let mut variants = BTreeSet::new();
        while let Some(variant) = take_if(parts, is_variant) {
            if !variants.insert(variant) {
                return None;
            }
        }
        Some(Self {
            language,
            script,
            region,
            variants,
        })
    }

    fn canonicalize(&mut self) {
        if self.script.is_none()
            && let Some(region) = self.region
            && let Some(replacement) =
                alias("[language-prefix]", &format!("{}-{region}", self.language))
        {
            self.language = replacement;
            self.region = None;
        }
        // The data contains only acyclic replacements. Look again after an alias changes the
        // base because the replacement can itself contain a script, region, or variant alias.
        loop {
            if self.replace_language() {
                continue;
            }
            if let Some(region) = self.region
                && let Some(targets) = alias("[region]", region)
            {
                let likely = self.likely_region();
                self.region = targets
                    .split(',')
                    .find(|target| Some(*target) == likely)
                    .or_else(|| targets.split(',').next());
                continue;
            }
            if let Some(script) = self.script.and_then(|script| alias("[script]", script)) {
                self.script = Some(script);
                continue;
            }
            if let Some((variant, replacement)) = self.variants.iter().find_map(|variant| {
                alias("[variant]", variant).map(|replacement| (*variant, replacement))
            }) {
                self.variants.remove(variant);
                self.variants.insert(replacement);
                if variant == "heploc" {
                    self.variants.remove("hepburn");
                }
                continue;
            }
            break;
        }
    }

    fn likely_region(&self) -> Option<&'static str> {
        self.script
            .and_then(|script| alias("[likely-region]", &format!("{}-{script}", self.language)))
            .or_else(|| alias("[likely-region]", self.language))
    }

    fn replace_language(&mut self) -> bool {
        // CLDR checks the most specific language/region/variant key first, then tries a
        // language-independent variant. Script is preserved when the input supplied one.
        let Some((region, variant, replacement)) = self.language_alias() else {
            return false;
        };
        let segments: Vec<_> = replacement.split('-').collect();
        let mut remaining = segments.as_slice();
        let Some(replaced) = Self::parse(&mut remaining) else {
            return false;
        };
        if replaced.language != "und" {
            self.language = replaced.language;
        }
        self.script = self.script.or(replaced.script);
        self.region = if region {
            replaced.region
        } else {
            self.region.or(replaced.region)
        };
        if let Some(variant) = variant {
            self.variants.remove(variant);
        }
        self.variants.extend(replaced.variants);
        true
    }

    fn language_alias(&self) -> Option<(bool, Option<&'a str>, &'static str)> {
        if let Some(region) = self.region {
            let base = format!("{}-{region}", self.language);
            for variant in &self.variants {
                if let Some(replacement) = alias("[language]", &format!("{base}-{variant}")) {
                    return Some((true, Some(variant), replacement));
                }
            }
            if let Some(replacement) = alias("[language]", &base) {
                return Some((true, None, replacement));
            }
        }
        for variant in &self.variants {
            if let Some(replacement) = alias("[language]", &format!("{}-{variant}", self.language))
            {
                return Some((false, Some(variant), replacement));
            }
        }
        if let Some(replacement) = alias("[language]", self.language) {
            return Some((false, None, replacement));
        }
        self.variants.iter().find_map(|variant| {
            alias("[language]", &format!("und-{variant}"))
                .map(|replacement| (false, Some(*variant), replacement))
        })
    }

    fn write(&self) -> String {
        let mut result = self.language.to_owned();
        if let Some(script) = self.script {
            let mut script = script.to_owned();
            script[..1].make_ascii_uppercase();
            append(&mut result, &script);
        }
        if let Some(region) = self.region {
            append(&mut result, &region.to_ascii_uppercase());
        }
        for variant in &self.variants {
            append(&mut result, variant);
        }
        result
    }

    // ICU writes the POSIX variant as a Unicode keyword when it is the only variant.
    fn take_posix(&mut self) -> bool {
        self.variants.len() == 1 && self.variants.remove("posix")
    }
}

fn take_if<'a>(parts: &mut &[&'a str], accepts: impl FnOnce(&str) -> bool) -> Option<&'a str> {
    let (&part, rest) = parts.split_first()?;
    if !accepts(part) {
        return None;
    }
    *parts = rest;
    Some(part)
}

fn append(tag: &mut String, subtag: &str) {
    if !tag.is_empty() {
        tag.push('-');
    }
    tag.push_str(subtag);
}

pub(crate) fn canonical_locale(tag: &str) -> Option<String> {
    // Node's fast path preserves a few already-lowercase bare tags before ICU sees them.
    if let Some(bare) = alias("[bare-language]", tag) {
        return Some(bare.to_owned());
    }
    let tag = tag.to_ascii_lowercase();
    let parts: Vec<_> = tag.split('-').collect();
    if parts.iter().any(|part| {
        !(1..=8).contains(&part.len()) || !part.bytes().all(|byte| byte.is_ascii_alphanumeric())
    }) {
        return None;
    }
    let mut rest = parts.as_slice();
    let mut base = LocaleBase::parse(&mut rest)?;
    base.canonicalize();

    let mut extensions = BTreeMap::new();
    let mut private = None;
    while let Some(singleton) = take_if(&mut rest, |part| part.len() == 1) {
        if singleton == "x" {
            if rest.is_empty() {
                return None;
            }
            private = Some(rest.join("-"));
            rest = &[];
            break;
        }
        let end = rest
            .iter()
            .position(|part| part.len() == 1)
            .unwrap_or(rest.len());
        if end == 0 || extensions.insert(singleton, &rest[..end]).is_some() {
            return None;
        }
        rest = &rest[end..];
    }
    if !rest.is_empty() {
        return None;
    }

    let posix = base.take_posix();
    if posix {
        extensions.entry("u").or_default();
    }
    let mut canonical = base.write();
    for (key, parts) in extensions {
        let value = match key {
            "u" => unicode_extension(parts, posix)?,
            "t" => transformed_extension(parts)?,
            _ => parts.join("-"),
        };
        if !value.is_empty() {
            append(&mut canonical, key);
            append(&mut canonical, &value);
        }
    }
    if let Some(private) = private {
        append(&mut canonical, "x");
        append(&mut canonical, &private);
    }
    Some(canonical)
}

fn unicode_extension(mut parts: &[&str], posix: bool) -> Option<String> {
    let mut attributes = BTreeSet::new();
    while let Some(part) = take_if(&mut parts, |part| part.len() >= 3) {
        attributes.insert(part);
    }
    let mut keys = BTreeMap::new();
    while let Some((&key, rest)) = parts.split_first() {
        if key.len() != 2 || !key.as_bytes()[1].is_ascii_alphabetic() {
            return None;
        }
        let end = rest
            .iter()
            .position(|part| part.len() == 2)
            .unwrap_or(rest.len());
        keys.entry(key)
            .or_insert_with(|| extension_alias("u", key, &rest[..end]));
        parts = &rest[end..];
    }
    if posix {
        keys.entry("va").or_insert_with(|| "va-posix".to_owned());
    }
    Some(
        attributes
            .into_iter()
            .chain(keys.values().map(String::as_str))
            .collect::<Vec<_>>()
            .join("-"),
    )
}

fn is_transform_key(part: &str) -> bool {
    let bytes = part.as_bytes();
    bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1].is_ascii_digit()
}

fn transformed_extension(mut parts: &[&str]) -> Option<String> {
    let mut value = String::new();
    let mut posix = false;
    if parts.first().is_some_and(|part| !is_transform_key(part)) {
        let end = parts
            .iter()
            .position(|part| is_transform_key(part))
            .unwrap_or(parts.len());
        let mut prefix = &parts[..end];
        let mut base = LocaleBase::parse(&mut prefix)?;
        if !prefix.is_empty() {
            return None;
        }
        base.canonicalize();
        posix = base.take_posix();
        value = base.write().to_ascii_lowercase();
        parts = &parts[end..];
    }
    let mut fields = Vec::new();
    while let Some((&key, rest)) = parts.split_first() {
        if !is_transform_key(key) {
            return None;
        }
        let end = rest
            .iter()
            .position(|part| is_transform_key(part))
            .unwrap_or(rest.len());
        if end == 0 || rest[..end].iter().any(|part| part.len() < 3) {
            return None;
        }
        fields.push(extension_alias("t", key, &rest[..end]));
        parts = &rest[end..];
    }
    // ICU drops a transformed language with POSIX because its Unicode keyword cannot fit
    // inside the transformed extension. Still validate all the fields before dropping it.
    if posix {
        return Some(String::new());
    }
    fields.sort_unstable();
    for field in fields {
        append(&mut value, &field);
    }
    Some(value)
}

fn extension_alias(kind: &str, key: &str, parts: &[&str]) -> String {
    if parts.is_empty() || (kind == "u" && matches!(parts, ["true" | "yes"])) {
        return key.to_owned();
    }
    let field = format!("{key}-{}", parts.join("-"));
    let table = if kind == "u" { "[u]" } else { "[t]" };
    match alias(table, &field) {
        Some(canonical) => canonical.to_owned(),
        None => field,
    }
}
