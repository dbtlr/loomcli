//! The unit files the plugin writes: a systemd unit on Linux and a launchd property list on macOS,
//! for a user or for an account of the system. Each is the contract's text with its values
//! substituted, ending in one newline. What a system unit names is read back from that text.

use std::num::NonZeroU64;

use loomcli_core::Env;

const MILLISECONDS_PER_SECOND: u64 = 1_000;

/// The resolved values for either manager's unit file.
pub(super) struct UnitValues<'a> {
    pub(super) label: &'a str,
    pub(super) words: &'a [String],
    pub(super) working_directory: &'a str,
    /// The account a system service runs as, `None` for a user service.
    pub(super) account: Option<&'a str>,
    pub(super) description: &'a str,
    pub(super) environment: &'a [(String, String)],
    pub(super) output: Option<&'a str>,
    pub(super) stop_timeout: Option<NonZeroU64>,
}

/// What a unit says of the account it runs as, the file its output goes to, and the variables it
/// sets.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct UnitNames {
    pub(super) account: Option<String>,
    pub(super) output: Option<String>,
    /// The variables the unit sets.
    pub(super) environment: Env,
}

/// A value systemd expands no specifier in: every `%` doubled.
fn without_specifiers(value: &str) -> String {
    value.replace('%', "%%")
}

/// One quoted systemd item with its backslashes, quotes, and specifiers escaped.
fn systemd_word(word: &str) -> String {
    let escaped = word.replace('\\', "\\\\").replace('"', "\\\"");
    format!("\"{}\"", without_specifiers(&escaped))
}

/// `ExecStart` also expands dollar signs.
fn exec_word(word: &str) -> String {
    systemd_word(&word.replace('$', "$$"))
}

/// An environment assignment uses C-style whitespace escapes and literal dollar signs.
fn environment_line(name: &str, value: &str) -> String {
    let assignment = systemd_word(&format!("{name}={value}"))
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t");
    format!("Environment={assignment}")
}

/// The systemd unit that runs the words from the working directory and always restarts them.
pub(super) fn systemd_unit(values: &UnitValues<'_>) -> String {
    let words: Vec<String> = values.words.iter().map(|word| exec_word(word)).collect();
    let mut lines = vec![
        "[Unit]".to_owned(),
        format!("Description={}", without_specifiers(values.description)),
        "StartLimitIntervalSec=0".to_owned(),
        String::new(),
        "[Service]".to_owned(),
        format!("ExecStart={}", words.join(" ")),
    ];
    if let Some(account) = values.account {
        lines.push(format!("User={}", without_specifiers(account)));
    }
    lines.extend([
        format!(
            "WorkingDirectory={}",
            without_specifiers(values.working_directory)
        ),
        "Restart=always".to_owned(),
        "RestartSec=10".to_owned(),
        "SuccessExitStatus=130 143".to_owned(),
    ]);
    lines.extend(
        values
            .environment
            .iter()
            .map(|(name, value)| environment_line(name, value)),
    );
    if let Some(output) = values.output {
        // `append:` takes the rest of the line as a path and preserves quotes and backslashes.
        let path = without_specifiers(output);
        lines.push(format!("StandardOutput=append:{path}"));
        lines.push(format!("StandardError=append:{path}"));
    }
    if let Some(timeout) = values.stop_timeout {
        lines.push(format!("TimeoutStopSec={timeout}ms"));
    }
    let target = match values.account {
        Some(_) => "multi-user.target",
        None => "default.target",
    };
    lines.extend([
        String::new(),
        "[Install]".to_owned(),
        format!("WantedBy={target}"),
        String::new(),
    ]);
    lines.join("\n")
}

/// A property list value with `&`, `<`, `>`, `"`, and `'` written as XML entities.
fn xml_text(value: &str) -> String {
    let mut text = String::with_capacity(value.len());
    for character in value.chars() {
        match character {
            '"' => text.push_str("&quot;"),
            '&' => text.push_str("&amp;"),
            '\'' => text.push_str("&apos;"),
            '<' => text.push_str("&lt;"),
            '>' => text.push_str("&gt;"),
            other => text.push(other),
        }
    }
    text
}

/// The launchd job that runs the words from the working directory and keeps them alive.
pub(super) fn launchd_plist(values: &UnitValues<'_>) -> String {
    let mut lines = vec![
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>".to_owned(),
        "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">".to_owned(),
        "<plist version=\"1.0\">".to_owned(),
        "<dict>".to_owned(),
        "  <key>Label</key>".to_owned(),
        format!("  <string>{}</string>", xml_text(values.label)),
        "  <key>ProgramArguments</key>".to_owned(),
        "  <array>".to_owned(),
    ];
    lines.extend(
        values
            .words
            .iter()
            .map(|word| format!("    <string>{}</string>", xml_text(word))),
    );
    lines.extend([
        "  </array>".to_owned(),
        "  <key>WorkingDirectory</key>".to_owned(),
        format!("  <string>{}</string>", xml_text(values.working_directory)),
    ]);
    if let Some(account) = values.account {
        lines.extend([
            "  <key>UserName</key>".to_owned(),
            format!("  <string>{}</string>", xml_text(account)),
            "  <key>InitGroups</key>".to_owned(),
            "  <true/>".to_owned(),
        ]);
    }
    lines.extend([
        "  <key>RunAtLoad</key>".to_owned(),
        "  <true/>".to_owned(),
        "  <key>KeepAlive</key>".to_owned(),
        "  <true/>".to_owned(),
        "  <key>ThrottleInterval</key>".to_owned(),
        "  <integer>10</integer>".to_owned(),
    ]);
    if !values.environment.is_empty() {
        lines.push("  <key>EnvironmentVariables</key>".to_owned());
        lines.push("  <dict>".to_owned());
        for (name, value) in values.environment {
            lines.push(format!("    <key>{}</key>", xml_text(name)));
            // An XML parser normalizes a literal carriage return to a line feed.
            let value = xml_text(value).replace('\r', "&#13;");
            lines.push(format!("    <string>{value}</string>"));
        }
        lines.push("  </dict>".to_owned());
    }
    if let Some(output) = values.output {
        let path = format!("  <string>{}</string>", xml_text(output));
        lines.extend([
            "  <key>StandardOutPath</key>".to_owned(),
            path.clone(),
            "  <key>StandardErrorPath</key>".to_owned(),
            path,
        ]);
    }
    if let Some(timeout) = values.stop_timeout {
        let seconds = timeout.get().div_ceil(MILLISECONDS_PER_SECOND);
        lines.push("  <key>ExitTimeOut</key>".to_owned());
        lines.push(format!("  <integer>{seconds}</integer>"));
    }
    lines.extend(["</dict>".to_owned(), "</plist>".to_owned(), String::new()]);
    lines.join("\n")
}

/// The characters around a systemd item, and around a directive's name and value.
const BLANK: [char; 2] = [' ', '\t'];

/// The first item of an `Environment` value that starts with one, quotes included, and the rest: a
/// whole item in quotes, or the text up to the next white space.
fn first_item(value: &str) -> (&str, &str) {
    let quote = value
        .chars()
        .next()
        .filter(|first| matches!(first, '"' | '\''));
    let mut is_escaped = false;
    let closing = quote.and_then(|quote| {
        value.char_indices().skip(1).find(|&(_, character)| {
            let closes = character == quote && !is_escaped;
            is_escaped = character == '\\' && !is_escaped;
            closes
        })
    });
    let end = match closing {
        Some((index, quote)) => index + quote.len_utf8(),
        None => value.find(BLANK).unwrap_or(value.len()),
    };
    value.split_at(end)
}

/// The text of one item without its quotes, each escape [`environment_line`] writes read back.
fn text_of_item(item: &str) -> String {
    let inner = ['"', '\'']
        .into_iter()
        .find_map(|quote| item.strip_prefix(quote)?.strip_suffix(quote))
        .unwrap_or(item);
    let mut text = String::with_capacity(inner.len());
    let mut characters = inner.chars();
    while let Some(character) = characters.next() {
        let escaped = (character == '\\').then(|| characters.next()).flatten();
        text.push(match escaped {
            None => character,
            Some('n') => '\n',
            Some('r') => '\r',
            Some('t') => '\t',
            Some(other) => other,
        });
    }
    text.replace("%%", "%")
}

/// The variables of a unit's `Environment` directives: each holds assignments set apart by white
/// space, quoted whole or not, and an empty one clears those before it.
fn environment_in(directives: &[(&str, &str)]) -> Env {
    let mut environment = Env::new();
    for (_, value) in directives.iter().filter(|(name, _)| *name == "Environment") {
        if value.is_empty() {
            environment.clear();
        }
        let mut rest = *value;
        while !rest.is_empty() {
            let (item, after) = first_item(rest);
            if let Some((name, assigned)) = text_of_item(item).split_once('=')
                && !name.is_empty()
            {
                environment.insert(name.to_owned(), assigned.to_owned());
            }
            rest = after.trim_start_matches(BLANK);
        }
    }
    environment
}

/// What a systemd unit names, in the form `install` writes, one directive to a line: white space
/// around its name and its value does not count, the last assignment wins, and one outside the
/// `[Service]` sections, such as in the `[Install]` that ends the unit, is ignored. A line continued
/// with a backslash is read alone.
pub(super) fn named_in_unit(unit: &str) -> UnitNames {
    let mut in_service = false;
    let mut directives = Vec::new();
    for line in unit.lines().map(|line| line.trim_matches(BLANK)) {
        if line.starts_with('[') && line.ends_with(']') {
            in_service = line == "[Service]";
        } else if in_service && let Some((name, value)) = line.split_once('=') {
            directives.push((name.trim_matches(BLANK), value.trim_matches(BLANK)));
        }
    }
    let value_of = |directive: &str, prefix: &str| {
        let (_, value) = directives.iter().rfind(|(name, _)| *name == directive)?;
        let value = value.strip_prefix(prefix)?;
        (!value.is_empty()).then(|| value.replace("%%", "%"))
    };
    UnitNames {
        account: value_of("User", ""),
        output: value_of("StandardOutput", "append:"),
        environment: environment_in(&directives),
    }
}

/// The text an XML value holds, each entity [`xml_text`] writes and a carriage return read back, `&`
/// last so no entity is read out of another's text.
fn text_of_xml(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#13;", "\r")
        .replace("&amp;", "&")
}

/// What follows a key of a plist, after the white space XML allows there.
fn after_key<'a>(plist: &'a str, key: &str) -> Option<(&'a str, &'a str)> {
    let (before, after) = plist.split_once(&format!("<key>{key}</key>"))?;
    Some((before, after.trim_start_matches([' ', '\t', '\r', '\n'])))
}

/// The dictionary of the service's variables, and the plist without it, because their names are keys
/// too.
fn split_variables(plist: &str) -> Option<(&str, String)> {
    let (before, after) = after_key(plist, "EnvironmentVariables")?;
    let (variables, rest) = after.strip_prefix("<dict>")?.split_once("</dict>")?;
    Some((variables, format!("{before}{rest}")))
}

/// The variables of a plist's dictionary, each a key and the text that follows it.
fn variables_in(dictionary: &str) -> Env {
    let mut environment = Env::new();
    for pair in dictionary.split("<key>").skip(1) {
        if let Some((name, after)) = pair.split_once("</key>")
            && let Some(after) = after
                .trim_start_matches([' ', '\t', '\r', '\n'])
                .strip_prefix("<string>")
            && let Some((value, _)) = after.split_once("</string>")
        {
            environment.insert(text_of_xml(name), text_of_xml(value));
        }
    }
    environment
}

/// What a plist names, whatever white space sets its keys apart.
pub(super) fn named_in_plist(plist: &str) -> UnitNames {
    let (variables, keys) = split_variables(plist).unwrap_or_else(|| ("", plist.to_owned()));
    let value_of = |key: &str| {
        let (_, after) = after_key(&keys, key)?;
        let (value, _) = after.strip_prefix("<string>")?.split_once("</string>")?;
        Some(text_of_xml(value))
    };
    UnitNames {
        account: value_of("UserName"),
        output: value_of("StandardOutPath"),
        environment: variables_in(variables),
    }
}
