//! Rust source cases for the reference's voice reader.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use loomcli_voice::{
    Check, Pin, Plain, VoiceSinks, banned_words, documented_banned_words, sites, unpinned,
};

fn found(check: Check, files: &[(&str, &str)], sinks: VoiceSinks<'_>) -> Vec<String> {
    sites(files, &["presentation"], &sinks)
        .unwrap()
        .into_iter()
        .filter(|site| site.check == check)
        .map(|site| site.text)
        .collect()
}

fn wording(check: Check, source: &str) -> Vec<String> {
    found(
        check,
        &[("inputs/messages.rs", source)],
        VoiceSinks::default(),
    )
}

/// The sites of a message module whose every sentence is plain text.
fn plain_wording(check: Check, source: &str) -> Vec<String> {
    let plain = [Plain::file(
        "inputs/messages.rs",
        "Core escapes the sentence whole.",
    )];
    let sinks = VoiceSinks {
        plain: &plain,
        ..VoiceSinks::default()
    };
    found(check, &[("inputs/messages.rs", source)], sinks)
}

fn gathered(body: &str) -> Vec<String> {
    found(
        Check::Gathering,
        &[("inputs/pass.rs", &format!("fn run() {{ {body} }}"))],
        VoiceSinks::default(),
    )
}

fn outside(body: &str) -> Vec<String> {
    found(
        Check::OutsideText,
        &[("inputs/pass.rs", &format!("fn run() {{ {body} }}"))],
        VoiceSinks::default(),
    )
}

#[test]
fn banned_words_come_from_the_first_column_under_the_heading() {
    let page = r#"
## Voice

### Banned words

Some prose.

| Do not write | Write |
| --- | --- |
| `presentation` | view |
| `renderer` | view |

### Where messages live

| Do not write | Write |
| --- | --- |
| `later` | never read |
"#;
    assert_eq!(banned_words(page).unwrap(), ["presentation", "renderer"]);
}

#[test]
fn the_voice_page_bans_presentation() {
    assert_eq!(documented_banned_words().unwrap(), ["presentation"]);
}

#[test]
fn banned_words_match_the_start_of_words_in_strings_and_formats() {
    assert_eq!(
        wording(
            Check::BannedWords,
            r##"
            const FIRST: &str = r#"The Presentations failed."#;
            fn second(count: u64) -> String { format!("{count} presentational views failed.") }
            const THIRD: &str = "A representation is fine.";
        "##
        ),
        [
            r##"r#"The Presentations failed."#"##,
            r#""{count} presentational views failed.""#
        ]
    );
}

#[test]
fn comments_and_names_are_not_sentences() {
    assert!(
        wording(
            Check::BannedWords,
            r#"
        /// The presentation of a missing value.
        // presentation
        const presentation: &str = "A value is missing.";
    "#
        )
        .is_empty()
    );
}

#[test]
fn an_unescaped_capture_is_reported() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"fn unknown(name: &str) -> String {
            format!("Unknown command {name}. Supply {}.", quoted(name))
        }"#
        ),
        ["{name}"],
    );
}

#[test]
fn a_value_in_marked_text_passes_both_escapes() {
    let source = r#"
        use crate::style::escape_control_characters as shown;
        fn half(path: &str) -> String { format!("{} is gone.", shown(path)) }
        fn listed(paths: &[&str]) -> String { paths.iter().copied().map(shown).collect() }
        fn whole(path: &str) -> String { format!("{} is gone.", escape(&shown(path))) }
        fn styled(style: &Style, path: &str) -> String { style.escape(&shown(path)) }
    "#;
    assert_eq!(wording(Check::Escaping, source), ["shown(path)", "shown"]);
}

#[test]
fn a_sentence_that_repeats_plain_text_and_a_lane_message_are_marked_text() {
    let files = [
        (
            "config/messages.rs",
            r#"
            #[loomcli_core::messages(module = "config")]
            mod sentences {
                pub(super) fn issue(path: &str) -> String {
                    format!("{} is no folder.", escape_control_characters(path))
                }
                pub(super) fn skipped(path: &str) -> String { format!("Skipped: {}", issue(path)) }
            }"#,
        ),
        (
            "config/lookup.rs",
            r#"
            async fn run(out: &Out, log: &Log, line: &str) {
                out.warn(&escape_control_characters(line)).await;
                out.warn(&escape(&escape_control_characters(line))).await;
                log.warn(REFUSED, LogFields::new().field("line", escape_control_characters(line)));
            }"#,
        ),
    ];
    let reason = "An issue, which the view escapes whole.";
    let plain = [Plain::new(
        "config/messages.rs",
        &["issue", "moved"],
        reason,
    )];
    let sinks = VoiceSinks {
        plain: &plain,
        ..VoiceSinks::default()
    };
    assert_eq!(
        found(Check::Escaping, &files, sinks),
        [
            "issue(path)",
            "moved (plain text for no value)",
            "escape_control_characters(line)",
        ]
    );
}

#[test]
fn plain_text_with_escaping_helpers_message_calls_numbers_and_literals_passes() {
    assert!(plain_wording(Check::Escaping, r#"
        use crate::style::escape_control_characters as shown;
        fn plural(count: u64) -> &'static str { if count == 1 { "value" } else { "values" } }
        fn sentence(name: &str, count: u64) -> String {
            let escaped = quoted(name);
            format!("{escaped} takes {count} {}, or {1}, at {path}.",
                plural(count), count, path = shown(name))
        }
        fn nested(path: &str, count: f64) -> String {
            format!("{count:.2}{}", if path.is_empty() { String::new() } else { format!(" at {}", shown(path)) })
        }
    "#).is_empty());
}

#[test]
fn a_format_in_an_escaping_helpers_arguments_is_escaped_whole() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn plural(text: &str) -> String { text.to_owned() }
        fn attached(spelling: &str) -> String {
            format!("Attach it as {}, or {}.", quoted(&format!("{spelling}=<value>")), plural(&format!("{spelling}s")))
        }
    "#
        ),
        ["{spelling}"]
    );
}

#[test]
fn the_format_beside_an_escaping_call_still_repeats_raw_text() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn direct(name: &str) -> String { quoted(&format!("a {name}")) }
        fn beside(name: &str) -> String { [quoted(&format!("b {name}")), format!("c {name}")].join(" ") }
    "#
        ),
        ["{name}"]
    );
}

#[test]
fn banned_words_in_nested_arguments_are_reported_even_if_escaped() {
    assert_eq!(
        wording(
            Check::BannedWords,
            r#"
        fn counted(count: u64) -> String {
            quoted(&format!("{} failed.", if count > 1 { "presentations" } else { "one" }))
        }
    "#
        ),
        [r#""presentations""#]
    );
}

#[test]
fn a_binding_to_a_conversion_is_no_escaping_helper() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn named(name: &str) -> String {
            let shown = String::from;
            format!("Read {}.", shown(name))
        }
    "#
        ),
        ["{} => shown(name)"]
    );
}

#[test]
fn a_destructured_string_is_no_number() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn named((name, count): (&str, usize)) -> String { format!("Read {name} {count} times.") }
    "#
        ),
        ["{name}"]
    );
}

#[test]
fn both_conditional_branches_must_be_safe() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn either(name: &str, count: usize) -> String {
            format!("{} and {}.", if count > 1 { name } else { "none" }, if name.is_empty() { "empty" } else { name.trim() })
        }
    "#
        ),
        [
            r#"{} => if count > 1 { name } else { "none" }"#,
            r#"{} => if name.is_empty() { "empty" } else { name.trim() }"#,
        ]
    );
}

#[test]
fn style_escaping_passes_only_around_safe_text() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn warned(style: &Style, path: &str) -> String {
            format!("File {} and {}.", style.escape(escape_control_characters(path)), style.escape(path))
        }
    "#
        ),
        ["{} => style.escape(path)"]
    );
}

#[test]
fn only_a_declared_numeric_parameter_counts_as_a_number() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn counted(count: Option<u64>, label: &str) -> String {
            let total = 3;
            format!("{count:?} and {} and {total}.", String::from(label))
        }
    "#
        ),
        ["{count:?}", "{} => String::from(label)", "{total}"]
    );
}

#[test]
fn outside_text_in_a_message_module_is_reported() {
    assert_eq!(
        wording(
            Check::OutsideText,
            r#"
        fn failed(error: &Error, issue: &Issue) -> String {
            format!("It failed: {} {:?} {:?} {}.", error.message(), error.source(), error.cause(), issue.message)
        }
        fn shape() -> Issue { Issue { message: "Just a field name." } }
    "#
        ),
        [
            "error.message()",
            "error.source()",
            "error.cause()",
            "issue.message"
        ]
    );
}

#[test]
fn outside_text_is_reported_in_the_code_that_calls_a_message_function() {
    assert_eq!(
        outside(
            r#"
        InputError::new(cannot_read(path, error.message()));
        error.as_ref().and_then(|e| e.source());
        format!("{:?}", error.cause());
    "#
        ),
        ["error.message()", "e.source()", "error.cause()"]
    );
}

#[test]
fn indexing_keys_does_not_read_error_members() {
    assert_eq!(
        outside(
            r#"
        let keys = ["message", "source", "cause"];
        let selected = [value["message"], keys[0], error.message];
    "#
        ),
        ["error.message"]
    );
}

#[test]
fn a_pin_names_the_check_file_text_and_count() {
    let file = "inputs/pass.rs";
    let src = "fn run() { relay(error.message); relay(other.message); relay(error.message); }";
    let found = sites(&[(file, src)], &[], &VoiceSinks::default()).unwrap();
    assert_eq!(unpinned(&found, &[]).len(), 2);
    assert!(
        unpinned(
            &found,
            &[
                Pin::new(
                    Check::OutsideText,
                    file,
                    "error.message",
                    2,
                    "Relays the program's report."
                ),
                Pin::new(
                    Check::OutsideText,
                    file,
                    "other.message",
                    1,
                    "Relays the other program's report."
                ),
            ]
        )
        .is_empty()
    );
}

#[test]
fn assignments_write_a_member_but_comparisons_and_compound_updates_read_it() {
    assert_eq!(
        outside(
            r#"
        self.message = message;
        self.message += suffix;
        failure.message == "A comparison reads it.";
    "#
        ),
        ["self.message", "failure.message"]
    );
}

#[test]
fn rust_division_and_patterns_are_parsed_in_message_modules() {
    assert_eq!(
        wording(
            Check::BannedWords,
            r#"
        const HALF: usize = 4 / 2;
        fn category(input: char) -> &'static str {
            match input { '/' | '\\' => "presentation", _ => "other" }
        }
    "#
        ),
        [r#""presentation""#]
    );
}

#[test]
fn failure_constructors_take_their_literal_and_formatted_sentences() {
    assert_eq!(
        gathered(r#"InputError::new(format!("Option {name} is invalid."), problems);"#),
        [r#""Option {name} is invalid.""#]
    );
}

#[test]
fn failure_and_output_sinks_gather_converted_string_literals() {
    assert_eq!(
        gathered(
            r#"
        FatalError::new("Something broke.".to_owned());
        out.fatal("Try again later.".into());
        out.print(("Restore the file.").to_string());
        FatalError::new(String::from("Check the settings."));
        FatalError::new(::std::string::String::from("Open the log.").into());
        FatalError::new(explain("An internal value.").to_owned());
        FatalError::new("A method receiver.".into("A method argument."));
    "#
        ),
        [
            r#""Something broke.""#,
            r#""Try again later.""#,
            r#""Restore the file.""#,
            r#""Check the settings.""#,
            r#""Open the log.""#,
        ]
    );
}

#[test]
fn failure_constructors_are_gathered_through_self_and_import_aliases() {
    assert_eq!(
        custom_gathered(
            r#"
            use loomcli_core::{InputError as Input, UsageError as Usage};
            impl serde::de::Error for DropError {
                fn missing_field(field: &str) -> Self {
                    Self::new(format!("Missing key: {field}"))
                }
            }
            fn report() {
                Usage::new("Supply an option.");
                Input::new("Supply another value.", problems);
            }
            impl Builder {
                fn new() -> Self { Self::from("An internal value.") }
            }
            "#,
            VoiceSinks::default(),
        ),
        [
            r#""Missing key: {field}""#,
            r#""Supply an option.""#,
            r#""Supply another value.""#,
        ]
    );
}

#[test]
fn assignment_to_a_failures_message_is_a_sink() {
    assert_eq!(
        gathered(r#"failure.message = if found { missing() } else { "Restore the entry." };"#),
        [r#""Restore the entry.""#]
    );
}

#[test]
fn out_calls_exclude_styles_and_leave_log_to_its_own_check() {
    assert_eq!(
        gathered(
            r#"
        out.warn("The cache is stale. Run refresh.");
        context.out.info(format!("Read {count} files."));
        out.fatal("The registry is down. Try again later.");
        style.error("A style value.");
        heading_style.info("Another style value.");
        log.error(message(), fields);
    "#
        ),
        [
            r#""The cache is stale. Run refresh.""#,
            r#""Read {count} files.""#,
            r#""The registry is down. Try again later.""#,
        ]
    );
}

#[test]
fn log_calls_take_a_template_on_a_member_or_a_builder_chain() {
    assert_eq!(
        gathered(
            r#"
        log.debug("Read the file {path}.", fields);
        context.log.info("Wrote the cache {path}.", fields);
        log.with(fields).warn("Retry the call {attempt}.", fields);
        context.log().with(fields).with(fields).trace(format!("Read {count} files."), fields);
        log.debug("single", fields);
        log.debug(template(), fields_with("Some field data"));
    "#
        ),
        [
            r#""Read the file {path}.""#,
            r#""Wrote the cache {path}.""#,
            r#""Retry the call {attempt}.""#,
            r#""Read {count} files.""#,
        ]
    );
}

#[test]
fn log_templates_are_gathered_under_other_receiver_names() {
    assert_eq!(
        custom_gathered(
            r#"
            fn report(events: &Log) {
                events.debug("Read the configuration file.", ());
                events.trace("Read field {name}.", LogFields::new().field("name", name));
                events.info(messages::READ, fields_with("This is field data."));
                other.debug("This is a different method.");
            }
            "#,
            VoiceSinks::default(),
        ),
        [
            r#""Read the configuration file.""#,
            r#""Read field {name}.""#
        ]
    );
}

#[test]
fn log_templates_from_message_modules_pass() {
    assert!(
        gathered(
            r#"
        log.debug(messages::file_read(path), fields);
        log.with(fields).warn(messages::RETRYING, fields);
    "#
        )
        .is_empty()
    );
}

#[test]
fn a_local_literal_constant_used_as_a_log_template_is_reported() {
    assert_eq!(
        gathered(
            r#"
        const CLOSE_FAILED: &str = "A close failed.";
        log.error(CLOSE_FAILED, fields);
        log.warn(CLOSE_FAILED, fields);
    "#
        ),
        [r#""A close failed.""#, r#""A close failed.""#]
    );
}

#[test]
fn imported_constants_and_non_sentences_are_not_gathered() {
    assert!(
        gathered(
            r#"
        use crate::messages::IMPORTED;
        const WORD: &str = "single";
        const BUILT: Template = phrase("close failed");
        log.error(IMPORTED, fields);
        log.error(WORD, fields);
        log.error(BUILT, fields);
    "#
        )
        .is_empty()
    );
}

#[test]
fn a_log_template_pin_can_go_stale() {
    let file = "inputs/pass.rs";
    let found = sites(
        &[(
            file,
            r#"fn run() { log.debug("Read the file {path}.", ()); }"#,
        )],
        &[],
        &VoiceSinks::default(),
    )
    .unwrap();
    let pin = Pin::new(
        Check::Gathering,
        file,
        r#""Read the file {path}.""#,
        1,
        "A fixture for a pin.",
    );
    assert!(unpinned(&found, &[pin]).is_empty());
    assert_eq!(unpinned(&found, &[]).len(), 1);
    assert_eq!(unpinned(&[], &[pin]).len(), 1);
}

#[test]
fn each_out_lane_reports_sentences() {
    assert_eq!(
        gathered(
            r#"
        out.print("The plan is ready.");
        out.info("The cache is warm.");
        out.success("The release is cut.");
        out.warn("The file is missing.");
        out.error("The tag is taken.");
        out.fatal("The registry is down.");
    "#
        )
        .len(),
        6
    );
}

#[test]
fn a_format_with_a_sentence_only_in_an_argument_is_gathered() {
    assert_eq!(
        gathered(
            r#"
        InputError::new(format!("{}", if missing { "The value is missing." } else { "Bad." }));
    "#
        ),
        [r#""The value is missing.""#]
    );
}

fn custom_gathered(source: &str, sinks: VoiceSinks<'_>) -> Vec<String> {
    found(Check::Gathering, &[("run.rs", source)], sinks)
}

#[test]
fn configured_call_and_callback_routes_gather_sentences() {
    let source = r#"
        fn run() {
            fatal("The update failed. Try again.", cause);
            conflict("channel", "The channel conflicts. Pick one.", issue);
            run.line("Wrote the file. Commit it.");
            other.line("A line on another receiver.");
            line("A plain call.");
            report(context, || { return if done { "The check passed." } else { summary(count) }; });
            other(|| "An unrelated callback.");
        }
    "#;
    assert!(custom_gathered(source, VoiceSinks::default()).is_empty());
    assert_eq!(
        custom_gathered(
            source,
            VoiceSinks {
                calls: &["fatal", "conflict", "run.line"],
                returns: &["report"],
                ..VoiceSinks::default()
            }
        ),
        [
            r#""The update failed. Try again.""#,
            r#""The channel conflicts. Pick one.""#,
            r#""Wrote the file. Commit it.""#,
            r#""The check passed.""#,
        ]
    );
}

#[test]
fn a_concise_closure_body_is_a_returned_sentence() {
    assert_eq!(
        custom_gathered(
            r#"
        fn run() {
            report(context, || "Checked the fragments now.");
            report(context, || summary(count));
            other(|| "An unrelated callback.");
        }
    "#,
            VoiceSinks {
                returns: &["report"],
                ..VoiceSinks::default()
            }
        ),
        [r#""Checked the fragments now.""#]
    );
}

#[test]
fn only_immediate_closures_are_callbacks_of_a_returns_sink() {
    assert_eq!(
        custom_gathered(
            r#"
        fn run() {
            report(context, items.filter(|item| item == "two words"));
            report(context, || names.map(|name| "other words"));
            report(context, || "Checked the fragments now.");
        }
    "#,
            VoiceSinks {
                returns: &["report"],
                ..VoiceSinks::default()
            }
        ),
        [r#""Checked the fragments now.""#]
    );
}

#[test]
fn a_struct_return_type_does_not_hide_the_function_body() {
    assert_eq!(
        custom_gathered(
            r#"
        fn f() -> Result<&'static str, Failure<&str>> { return "Two words here."; }
        fn other() -> Result<&'static str, Failure<&str>> { return "An unrelated function."; }
    "#,
            VoiceSinks {
                functions: &["f"],
                ..VoiceSinks::default()
            }
        ),
        [r#""Two words here.""#]
    );
}

#[test]
fn configured_functions_and_named_closures_can_return_sentences() {
    assert_eq!(
        custom_gathered(
            r#"
        fn cut_summary() -> String {
            if empty { return "Cut no version for this package."; }
            summary(cut)
        }
        fn run() {
            let render_plan = |plan| "Planned nothing to release.";
            let record_release = |request| { return "Recorded the release now."; };
            let other = || "An unrelated closure.";
            cut_summary(cut) + "A call is not a declaration.";
        }
    "#,
            VoiceSinks {
                functions: &["cut_summary", "render_plan", "record_release"],
                ..VoiceSinks::default()
            }
        ),
        [
            r#""Cut no version for this package.""#,
            r#""Planned nothing to release.""#,
            r#""Recorded the release now.""#
        ]
    );
}

#[test]
fn a_named_function_can_build_its_result_in_a_nested_closure() {
    assert_eq!(
        custom_gathered(
            r#"
        fn render_plan(plan: Plan) -> Vec<String> {
            let lines = plan.libraries.map(|library| format!("Library {} is planned.", quoted(library.name)));
            lines.collect()
        }
    "#,
            VoiceSinks {
                functions: &["render_plan"],
                ..VoiceSinks::default()
            }
        ),
        [r#""Library {} is planned.""#]
    );
}

#[test]
fn banned_words_requires_the_named_columns() {
    assert!(
        banned_words("### Banned words\n\n| Word | Meaning |\n| --- | --- |\n| later | never |")
            .unwrap_err()
            .contains("has no \"Do not write\" and \"Write\" columns")
    );
}

#[test]
fn only_assignments_to_a_message_member_are_a_default_sink() {
    assert_eq!(
        gathered(
            r#"
        let mut message = "A local name.";
        message = "Still a local.";
        failure.message = "The failure says this.";
    "#
        ),
        [r#""The failure says this.""#]
    );
}

#[test]
fn a_sink_inside_a_format_argument_is_read() {
    assert_eq!(
        custom_gathered(
            r#"
        fn read() { let text = format!("{}", run.line("A line inside a template.")); }
    "#,
            VoiceSinks {
                calls: &["run.line"],
                ..VoiceSinks::default()
            }
        ),
        [r#""A line inside a template.""#]
    );
}

#[test]
fn nested_call_struct_argument_and_comments_do_not_supply_sentences_directly() {
    assert!(
        gathered(
            r#"
        DeclarationError::new(rule, Parts { correction: "Name each option once." });
        RequestError::new("insecure", url);
        InputError::new(sentence("Option is bad."), problems);
        // out.warn("A comment line.");
        /// out.warn("A doc comment example.");
        fn documented() {}
    "#
        )
        .is_empty()
    );
}

#[test]
fn division_and_patterns_outside_message_modules_do_not_hide_later_sinks() {
    assert_eq!(
        gathered(
            r##"
        let ratio = width / 2;
        let pattern = regex!(r#"['\x60]"#);
        let share = { count += 1; old_count } / 2;
        let rest = { count -= 1; old_count } / 2;
        InputError::new("The ratio is wrong. Supply another.", problems);
    "##
        ),
        [r#""The ratio is wrong. Supply another.""#]
    );
}

#[test]
fn custom_sinks_cover_wrappers_assignments_struct_fields_and_types() {
    let source = r#"
        fn run() {
            let reply = rpc_error(-32602, "The tool takes no such argument.");
            issue = "The saved answer is not UTF-8 text.";
            issue_code("text-min", Code { label: || "Expected more text here." });
            Failure::new("The release has no changelog.");
        }
    "#;
    assert!(custom_gathered(source, VoiceSinks::default()).is_empty());
    assert_eq!(
        custom_gathered(
            source,
            VoiceSinks {
                calls: &["rpc_error"],
                assignments: &["issue"],
                properties: &["label"],
                classes: &["Failure"],
                ..VoiceSinks::default()
            }
        ),
        [
            r#""The tool takes no such argument.""#,
            r#""The saved answer is not UTF-8 text.""#,
            r#""Expected more text here.""#,
            r#""The release has no changelog.""#,
        ]
    );
}

#[test]
fn unpinned_count_mismatched_and_stale_sites_are_reported() {
    let a = "config/messages.rs";
    let b = "inputs/messages.rs";
    let found = sites(&[
        (a, r#"fn names(name: &str, path: &str) { format!("Read {name}, then {name} at {path}."); }"#),
        (b, r#"fn names(name: &str) { format!("Read {name}."); }"#),
    ], &[], &VoiceSinks::default()).unwrap();
    let faults = unpinned(
        &found,
        &[
            Pin::new(Check::Escaping, a, "{name}", 1, "Fixture."),
            Pin::new(Check::Escaping, a, "{unused}", 1, "Fixture."),
            Pin::new(Check::Escaping, b, "{name}", 1, "Fixture."),
        ],
    );
    assert_eq!(
        faults,
        [
            "escaping config/messages.rs: {name} has 2 sites and its pin names 1.",
            "escaping config/messages.rs: {unused} has 0 sites and its pin names 1.",
            "escaping config/messages.rs:1: {path} has 1 site(s) and no pin.",
        ]
    );
}

#[test]
fn wording_files_are_held_to_the_same_escape_rule() {
    assert_eq!(
        found(
            Check::Escaping,
            &[(
                "inputs/wording.rs",
                r#"fn subject(name: &str) -> String { format!("Option {name}") }"#,
            )],
            VoiceSinks::default()
        ),
        ["{name}"]
    );
}

#[test]
fn a_message_module_can_compose_with_a_wording_function() {
    assert!(
        found(
            Check::Escaping,
            &[
                (
                    "inputs/messages.rs",
                    r#"
            use super::wording::subject as named;
            #[loomcli_core::messages(module = "inputs")]
            mod sentences {
                pub(super) fn missing(name: &str) -> String {
                    format!("{} is required.", named(name))
                }
            }
        "#
                ),
                (
                    "inputs/wording.rs",
                    r#"pub fn subject(name: &str) -> String { format!("Option {}", quoted(name)) }"#
                ),
            ],
            VoiceSinks::default()
        )
        .is_empty()
    );
}

#[test]
fn a_crate_without_a_registry_can_use_messages_and_define_helpers() {
    let files = [
        ("lib.rs", "mod messages; mod other;"),
        (
            "messages.rs",
            r#"pub fn table() -> [&'static str; 1] { ["Use a value."] }"#,
        ),
        ("other.rs", "use crate::messages::table;"),
    ];
    assert!(
        sites(&files, &[], &VoiceSinks::default())
            .unwrap()
            .is_empty()
    );
}

const INPUTS: &str = r#"
    use super::Field;
    #[loomcli_core::messages(module = "inputs")]
    mod sentences { pub(super) const FIXED: &str = "Use a value."; }
"#;

#[test]
fn registry_reports_missing_misnamed_and_extraneous_entries() {
    let files = [
        (
            "lib.rs",
            r#"loomcli_core::message_registry!("fixture", {
            common => messages,
            #[cfg(feature = "inputs")] input => inputs::messages,
            output => output::messages,
        });"#,
        ),
        (
            "failures/messages.rs",
            &INPUTS.replace("\"inputs\"", "\"failures\""),
        ),
        (
            "inputs/messages.rs",
            &INPUTS.replace("\"inputs\"", "\"input\""),
        ),
        ("messages.rs", &INPUTS.replace("\"inputs\"", "\"common\"")),
    ];
    assert_eq!(
        found(Check::Registry, &files, VoiceSinks::default()),
        [
            "failures/messages.rs (not registered)",
            "inputs/messages.rs (under input, expected inputs)",
            "output (names no message module at output/messages.rs)",
        ]
    );
}

#[test]
fn registry_resolves_crate_and_self_prefixes_from_the_root() {
    let files = [
        (
            "lib.rs",
            r#"loomcli_core::message_registry!("fixture", {
                common => crate::messages,
                inputs => self::inputs::messages,
            });"#,
        ),
        ("messages.rs", &INPUTS.replace("\"inputs\"", "\"common\"")),
        ("inputs/messages.rs", INPUTS),
    ];
    let findings = found(Check::Registry, &files, VoiceSinks::default());
    assert!(findings.is_empty(), "{findings:?}");
}

#[test]
fn registry_requires_exactly_one_attributed_inline_module_with_only_imports_beside_it() {
    let root = r#"loomcli_core::message_registry!("fixture", { inputs => inputs::messages });"#;
    let file = "inputs/messages.rs";
    let check = |source| {
        found(
            Check::Registry,
            &[("lib.rs", root), (file, source)],
            VoiceSinks::default(),
        )
    };
    assert!(check(INPUTS).is_empty());
    let extra = format!("{INPUTS}\nconst EXTRA: usize = 42;");
    assert_eq!(check(&extra), ["const EXTRA: usize = 42;"]);
    let duplicate = format!("{INPUTS}\n{}", INPUTS.replace("mod sentences", "mod more"));
    assert_eq!(
        check(&duplicate),
        ["expected one inline module with #[loomcli_core::messages]"]
    );
    assert_eq!(
        check("mod sentences;"),
        [
            "mod sentences;",
            "expected one inline module with #[loomcli_core::messages]",
        ]
    );
}

#[test]
fn rust_format_fields_follow_named_positional_and_implicit_indices() {
    assert_eq!(
        wording(
            Check::Escaping,
            r##"fn run(name: &str, width: usize) {
                format!(r#"{{literal}} {1} {} {value:>width$} {name:?}"#, quoted(name), name, value = name);
                format!("{:.*} {0}", width, name);
                write!(output, "{value:>width$}", value = name);
            }"##,
        ),
        [
            "{1} => name",
            "{value:>width$} => name",
            "{name:?}",
            "{:.*} => name",
            "{value:>width$} => name",
        ],
    );
}

#[test]
fn shadowed_and_mutable_bindings_cannot_prove_escaping() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"fn run(name: &str, raw: Option<&str>) {
                let mut text = quoted(name);
                text = name;
                format!("{text}");
                let shown = quoted(name);
                if let Some(shown) = raw {
                    format!("{shown}");
                }
                format!("{}", { let shown = name; shown });
                format!("{}", if let Some(shown) = raw { shown } else { "none" });
                let relay = |shown: &str| shown;
                format!("{}", relay(name));
            }"#,
        ),
        [
            "{text}",
            "{shown}",
            "{} => { let shown = name; shown }",
            r#"{} => if let Some(shown) = raw { shown } else { "none" }"#,
            "{} => relay(name)"
        ],
    );
}

#[test]
fn literal_hints_and_associated_out_and_log_calls_are_gathered() {
    assert_eq!(
        gathered(
            r#"
            plugin.on_failure(|_, _| Ok(vec!["A direct hint.".into(), messages::HELP]));
            Out::info(&out, "An output line.");
            Log::debug(&log, "A log template.", fields);
            Log::debug(&log, messages::LOG_MESSAGE, payload("Some field value."));
        "#
        ),
        [
            r#""A direct hint.""#,
            r#""An output line.""#,
            r#""A log template.""#
        ],
    );
}

#[test]
fn a_named_failure_hint_is_checked_at_its_definition() {
    assert_eq!(
        custom_gathered(
            r#"
            fn register() {
                plugin.on_failure(retry_hint);
                plugin.on_failure(retry_hint);
                plugin.on_failure(other::cancel_hint);
            }
            fn retry_hint(failure: &Error) -> Result<Hints, Error> {
                if failure.is::<UsageError>() {
                    return Ok(vec!["Supply an option.".into()]);
                }
                let other = || Ok(vec!["This is not a hint.".into()]);
                Ok(vec!["Run the command again.".into()])
            }
            mod other {
                fn retry_hint() -> Hints { vec!["This is another function.".into()] }
                fn cancel_hint() -> Hints { vec!["Cancel the pending run.".into()] }
            }
            "#,
            VoiceSinks::default(),
        ),
        [
            r#""Supply an option.""#,
            r#""Run the command again.""#,
            r#""Cancel the pending run.""#,
        ]
    );
}

#[test]
fn destructuring_a_failures_message_reads_outside_text() {
    assert_eq!(
        outside(
            r#"
            let FailureForm { message, .. } = failure;
            if let Some(DropError { message: text, .. }) = maybe_failure {}
            let FailureForm { message: _, .. } = failure;
            let Record { message, .. } = record;
            match failure { FailureForm { message: reason, .. } => reason }
            "#,
        ),
        ["message", "message: text", "message: reason"]
    );
}

#[test]
fn macro_syntax_does_not_hide_outside_reads() {
    assert_eq!(
        outside(
            r#"
            json!({ "message": failure.message(), "cause": failure.cause() });
            tokio::select! {
                biased;
                answer = failure.source() => out.println(answer),
            }
        "#
        ),
        ["failure.message()", "failure.cause()", "failure.source()"],
    );
}

#[test]
fn test_only_code_is_skipped_and_feature_code_is_checked() {
    let files = [
        (
            "lib.rs",
            r#"
            #[cfg(all(test, feature = "fixture"))]
            #[path = "cases/only.rs"]
            mod tests;

            #[cfg(feature = "fixture")]
            fn feature() { out.warn("A feature sentence."); }

            #[cfg(test)]
            mod inline { fn run() { out.warn("A test sentence."); } }
        "#,
        ),
        (
            "cases/only.rs",
            r#"fn run() { out.warn("A test fixture."); }"#,
        ),
    ];
    assert_eq!(
        found(Check::Gathering, &files, VoiceSinks::default()),
        [r#""A feature sentence.""#],
    );
}

#[test]
fn a_message_module_cannot_pin_a_read_of_outside_text() {
    let file = "messages.rs";
    let source = "fn run() { failure.message(); }";
    let found = sites(&[(file, source)], &[], &VoiceSinks::default()).unwrap();
    assert_eq!(
        unpinned(
            &found,
            &[Pin::new(
                Check::OutsideText,
                file,
                "failure.message()",
                1,
                "Fixture."
            ),]
        )
        .len(),
        2
    );
}

#[test]
fn an_associated_call_can_read_a_failure_method() {
    assert_eq!(
        outside("FailureFacts::message(failure); std::error::Error::source(&error);"),
        [
            "FailureFacts::message(failure)",
            "std::error::Error::source(&error)"
        ],
    );
}

#[test]
fn a_guarded_match_arm_keeps_the_matched_binding() {
    assert_eq!(
        wording(
            Check::Escaping,
            r#"
        fn counted(count: u64) -> String {
            match count { many if many > 1 => format!("{many} files."), one => format!("{one} file.") }
        }
        fn labelled(count: u64) -> String {
            let text = match count { many if many > 1 => many, one => one };
            format!("{text} files.")
        }
    "#
        ),
        Vec::<String>::new()
    );
}
