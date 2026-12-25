//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, Plain, VoiceSinks, assert_crate};

const PLAIN: &[Plain<'_>] = &[
    Plain::new(
        "messages.rs",
        &[
            "answer_file_unreadable",
            "choice_issue",
            "over_limit",
            "quoted_values",
            "unselectable",
        ],
        "The text is an issue, which the view escapes whole when it draws the line.",
    ),
    Plain::new(
        "messages.rs",
        &["interaction_unavailable"],
        "The question's message is the author's marked text, whose styles the sentence keeps.",
    ),
];

const QUESTION_SETTINGS: &str = "Carries the author-declared question through settings, its value link, and the prompt handoff.";
const QUESTION_FRAMES: &str =
    "Measures, clips, or draws the author-declared question already held by a frame.";

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::Gathering,
        "reader.rs",
        r#""Interactive stdin has no setRawMode method.""#,
        1,
        "The reference throws this TypeError in the input reader when raw mode is unavailable.",
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{sentence}",
        1,
        "A validator owns the issue's sentence. The choice frame preserves its line breaks.",
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{first}",
        1,
        "Joins an issue's sentence, which escaped its own values.",
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{second}",
        1,
        "Joins an issue's sentence, which escaped its own values.",
    ),
    Pin::new(
        Check::OutsideText,
        "editor.rs",
        "question.message",
        3,
        "Uses the question the author declared for the editor frame, validation, and the answered line.",
    ),
    Pin::new(
        Check::OutsideText,
        "lines.rs",
        "self.message",
        1,
        "Draws the cancelled line with the author-declared question.",
    ),
    Pin::new(
        Check::OutsideText,
        "list.rs",
        "self.message",
        1,
        "Uses the author-declared question in the list frame and its settings.",
    ),
    Pin::new(
        Check::OutsideText,
        "list.rs",
        "settings.message",
        1,
        "Uses the author-declared question in the list frame and its settings.",
    ),
    Pin::new(
        Check::OutsideText,
        "list/lines.rs",
        "state.message",
        1,
        "Draws the title of the list question from its state.",
    ),
    Pin::new(
        Check::OutsideText,
        "question.rs",
        "issue.message",
        1,
        "Preserves the validator's issue when it has no phrase.",
    ),
    Pin::new(
        Check::OutsideText,
        "question.rs",
        "question.message",
        6,
        "Uses the author-declared question in its frame and validation context.",
    ),
    Pin::new(
        Check::OutsideText,
        "question.rs",
        "self.message",
        2,
        "Reuses the author-declared question in answered and cancelled frames.",
    ),
    Pin::new(
        Check::OutsideText,
        "questions.rs",
        "self.message",
        10,
        QUESTION_SETTINGS,
    ),
    Pin::new(
        Check::OutsideText,
        "questions.rs",
        "settings.message",
        14,
        QUESTION_SETTINGS,
    ),
    Pin::new(
        Check::OutsideText,
        "questions.rs",
        "settings.select.message",
        1,
        QUESTION_SETTINGS,
    ),
    Pin::new(
        Check::OutsideText,
        "tree.rs",
        "node.log.close(end.keeps_log()).message()",
        1,
        "Reads the retained progress log message from the closed branch for its final frame.",
    ),
    Pin::new(
        Check::OutsideText,
        "views.rs",
        "data.message",
        10,
        QUESTION_FRAMES,
    ),
    Pin::new(
        Check::OutsideText,
        "views.rs",
        "editor.message",
        1,
        QUESTION_FRAMES,
    ),
    Pin::new(
        Check::OutsideText,
        "views.rs",
        "frame.message",
        3,
        QUESTION_FRAMES,
    ),
];

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        plain: PLAIN,
        calls: &["Message::new"],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
