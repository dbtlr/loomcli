//! The prompts' declared views, which an application overrides to restyle its questions and
//! progress lines, and the data each one draws.

use crate::messages;

use std::sync::Arc;

use loomcli_core::{
    DeclaredView, Glyph, MessageText, PhrasedData, TextPhrases, View, ViewContext, escape,
    localized_text, view,
};

use crate::line::graphemes;
use crate::question::Shown;
use crate::wording::literal;

/// The kind of a question, which its frame and its answered line carry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum QuestionKind {
    /// A line of text.
    Text,
    /// A secret, never echoed.
    Secret,
    /// Yes or no.
    Confirm,
    /// One of a list.
    Select,
    /// Any of a list.
    Multiselect,
    /// Text written in the operator's editor.
    Editor,
}

/// The frame of a text, secret, or confirm question: a typed line.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct TypedFrame {
    /// [`QuestionKind::Text`], [`QuestionKind::Secret`], or [`QuestionKind::Confirm`].
    pub kind: QuestionKind,
    /// The question's message, a marked string of one line.
    pub message: String,
    /// The issue the last answer met.
    pub issue: Option<String>,
    /// The text typed so far; always empty for a secret.
    pub typed: String,
    /// The cursor, a grapheme index into `typed`; `None` is the end of `typed`.
    pub cursor: Option<usize>,
    /// The question hint for text, and the legend, such as `[Y/n]`, for confirm.
    pub hint: Option<String>,
}

impl TypedFrame {
    /// A frame of `kind` with `message` and the line `typed`, the cursor at its end.
    #[must_use]
    pub fn new(kind: QuestionKind, message: impl Into<String>, typed: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            issue: None,
            typed: typed.into(),
            cursor: None,
            hint: None,
        }
    }

    /// Sets the cursor.
    #[must_use]
    pub fn cursor(mut self, cursor: usize) -> Self {
        self.cursor = Some(cursor);
        self
    }

    /// Sets the hint or the legend.
    #[must_use]
    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    /// Sets the issue.
    #[must_use]
    pub fn issue(mut self, issue: impl Into<String>) -> Self {
        self.issue = Some(issue.into());
        self
    }
}

/// The frame of an editor question: no typed line, because the editor holds the text.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct EditorFrame {
    /// The question's message.
    pub message: String,
    /// The issue the last answer met.
    pub issue: Option<String>,
    /// Whether the editor is open.
    pub editing: bool,
}

impl EditorFrame {
    /// A frame with `message`, the editor open or not.
    #[must_use]
    pub fn new(message: impl Into<String>, editing: bool) -> Self {
        Self {
            message: message.into(),
            issue: None,
            editing,
        }
    }

    /// Sets the issue.
    #[must_use]
    pub fn issue(mut self, issue: impl Into<String>) -> Self {
        self.issue = Some(issue.into());
        self
    }
}

/// One choice's row in a list frame.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct ChoiceRow {
    /// The label, plain text.
    pub label: String,
    /// The description drawn under the list while the choice is highlighted, plain text.
    pub description: Option<String>,
    /// The choice's own disabled state; false for a choice `max` keeps out.
    pub disabled: bool,
    /// A disabled choice's reason, when it has one.
    pub reason: Option<String>,
    /// Whether the choice is in a multiselect's selection; false at a select.
    pub selected: bool,
}

impl ChoiceRow {
    /// A row with `label`, enabled and not selected.
    #[must_use]
    pub fn new(label: impl Into<String>) -> Self {
        Self {
            label: label.into(),
            description: None,
            disabled: false,
            reason: None,
            selected: false,
        }
    }

    /// Sets the description.
    #[must_use]
    pub fn description(mut self, description: impl Into<String>) -> Self {
        self.description = Some(description.into());
        self
    }

    /// Disables the row, with `reason` when it is not empty.
    #[must_use]
    pub fn disabled(mut self, reason: impl Into<String>) -> Self {
        let reason = reason.into();
        self.disabled = true;
        self.reason = (!reason.is_empty()).then_some(reason);
        self
    }

    /// Marks the row selected.
    #[must_use]
    pub fn selected(mut self) -> Self {
        self.selected = true;
        self
    }
}

/// One row of a list frame: a choice, or a separator.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub enum ListRow {
    /// A choice.
    Choice(ChoiceRow),
    /// A separator with its text, plain; an empty one draws an empty row.
    Separator(String),
}

impl From<ChoiceRow> for ListRow {
    fn from(row: ChoiceRow) -> Self {
        ListRow::Choice(row)
    }
}

/// Which list question a list frame draws.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum ListKind {
    /// A select.
    Select,
    /// A multiselect, with its selection's size and its bounds.
    Multiselect {
        /// Choices in the selection, shown or not.
        count: usize,
        /// The fewest choices Enter submits.
        min: usize,
        /// The most choices the operator can select.
        max: Option<usize>,
    },
}

/// The frame a select or multiselect draws.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct ListFrame {
    /// Select or multiselect.
    pub kind: ListKind,
    /// The question's message.
    pub message: String,
    /// The issue, from `min`, an empty search, the linked input's validator, or a supplied value
    /// that selects nothing.
    pub issue: Option<String>,
    /// The rows the window shows.
    pub choices: Vec<ListRow>,
    /// An index into `choices`; `None` when no row is highlighted.
    pub highlighted: Option<usize>,
    /// Rows hidden above the window.
    pub above: usize,
    /// Rows hidden below the window.
    pub below: usize,
    /// Stderr's rows.
    pub rows: Option<u16>,
    /// The search term; `None` when the question does not search.
    pub term: Option<String>,
    /// The term's cursor; `None` is the end of the term.
    pub cursor: Option<usize>,
    /// Whether a source call has not settled.
    pub loading: bool,
}

impl ListFrame {
    /// A frame of `kind` with `message` and its visible rows, nothing highlighted.
    #[must_use]
    pub fn new(kind: ListKind, message: impl Into<String>, choices: Vec<ListRow>) -> Self {
        Self {
            kind,
            message: message.into(),
            issue: None,
            choices,
            highlighted: None,
            above: 0,
            below: 0,
            rows: None,
            term: None,
            cursor: None,
            loading: false,
        }
    }

    /// Highlights the row at `index`.
    #[must_use]
    pub fn highlighted(mut self, index: usize) -> Self {
        self.highlighted = Some(index);
        self
    }

    /// Sets the rows hidden above and below the window.
    #[must_use]
    pub fn hidden(mut self, above: usize, below: usize) -> Self {
        self.above = above;
        self.below = below;
        self
    }

    /// Sets stderr's rows.
    #[must_use]
    pub fn rows(mut self, rows: u16) -> Self {
        self.rows = Some(rows);
        self
    }

    /// Sets the search term.
    #[must_use]
    pub fn term(mut self, term: impl Into<String>) -> Self {
        self.term = Some(term.into());
        self
    }

    /// Sets the term's cursor.
    #[must_use]
    pub fn cursor(mut self, cursor: usize) -> Self {
        self.cursor = Some(cursor);
        self
    }

    /// Marks a source call unsettled.
    #[must_use]
    pub fn loading(mut self) -> Self {
        self.loading = true;
        self
    }

    /// Sets the issue.
    #[must_use]
    pub fn issue(mut self, issue: impl Into<String>) -> Self {
        self.issue = Some(issue.into());
        self
    }
}

/// The data a question's frame renders.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub enum QuestionFrame {
    /// Text, secret, or confirm.
    Typed(TypedFrame),
    /// Editor.
    Editor(EditorFrame),
    /// Select or multiselect.
    List(ListFrame),
}

impl QuestionFrame {
    /// The question's kind.
    #[must_use]
    pub fn kind(&self) -> QuestionKind {
        match self {
            QuestionFrame::Typed(frame) => frame.kind,
            QuestionFrame::Editor(_) => QuestionKind::Editor,
            QuestionFrame::List(frame) => match frame.kind {
                ListKind::Select => QuestionKind::Select,
                ListKind::Multiselect { .. } => QuestionKind::Multiselect,
            },
        }
    }
}

impl From<TypedFrame> for QuestionFrame {
    fn from(frame: TypedFrame) -> Self {
        QuestionFrame::Typed(frame)
    }
}

impl From<EditorFrame> for QuestionFrame {
    fn from(frame: EditorFrame) -> Self {
        QuestionFrame::Editor(frame)
    }
}

impl From<ListFrame> for QuestionFrame {
    fn from(frame: ListFrame) -> Self {
        QuestionFrame::List(frame)
    }
}

/// The line an answered question leaves.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct AnsweredLine {
    /// The question's message.
    pub message: String,
    /// The answer as a display string; `None` for a secret. A confirm question's is the English
    /// `yes` or `no`, which a view prints through [`localized_text`].
    pub answer: Option<String>,
    /// The question's kind; `None` reads as a typed answer.
    pub kind: Option<QuestionKind>,
    /// An editor answer's line count.
    pub lines: Option<usize>,
    phrases: TextPhrases,
}

impl PhrasedData for AnsweredLine {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
}

impl AnsweredLine {
    /// The line of `message` answered with `answer`, `None` for a secret.
    #[must_use]
    pub fn new(message: impl Into<String>, answer: Option<String>) -> Self {
        Self {
            message: message.into(),
            answer,
            kind: None,
            lines: None,
            phrases: TextPhrases::default(),
        }
    }

    /// The line a question of `kind` leaves, with the phrase behind its answer.
    pub(crate) fn shown(message: String, kind: QuestionKind, shown: &Shown) -> Self {
        let answer = shown.value.as_ref();
        Self {
            message,
            answer: answer.map(|answer| answer.english().into_owned()),
            kind: Some(kind),
            lines: shown.lines,
            phrases: answer
                .and_then(MessageText::phrase)
                .cloned()
                .into_iter()
                .collect(),
        }
    }

    /// Sets the question's kind.
    #[must_use]
    pub fn kind(mut self, kind: QuestionKind) -> Self {
        self.kind = Some(kind);
        self
    }

    /// Sets an editor answer's line count.
    #[must_use]
    pub fn lines(mut self, lines: usize) -> Self {
        self.lines = Some(lines);
        self
    }
}

/// The line a cancelled question leaves.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct CancelledLine {
    /// The question's message.
    pub message: String,
}

impl CancelledLine {
    /// The cancelled line of `message`.
    #[must_use]
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

/// A progress line's state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum ProgressState {
    /// The work runs.
    Running,
    /// The line ended.
    Ended,
    /// The line failed.
    Failed,
    /// The work was skipped.
    Skipped,
    /// The line ended with a warning.
    Warned,
    /// The run was cancelled.
    Cancelled,
}

/// A progress bar's two cells.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[non_exhaustive]
pub struct BarCells {
    /// A complete cell.
    pub complete: String,
    /// An incomplete cell.
    pub incomplete: String,
}

impl BarCells {
    /// A bar of these cells.
    #[must_use]
    pub fn new(complete: impl Into<String>, incomplete: impl Into<String>) -> Self {
        Self {
            complete: complete.into(),
            incomplete: incomplete.into(),
        }
    }
}

/// What one progress line's view draws.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct ProgressLine {
    /// The state.
    pub state: ProgressState,
    /// The label while the line runs, and the end message once it has ended, failed, been skipped,
    /// or warned.
    pub label: String,
    /// How much is done.
    pub completed: Option<f64>,
    /// The total.
    pub total: Option<f64>,
    /// The spinner's current frame.
    pub frame: String,
    /// The bar's cells.
    pub bar: BarCells,
    /// Milliseconds since `progress()` opened the line.
    pub elapsed: u64,
    /// Whether the default view shows the estimate.
    pub estimate: bool,
    /// Units completed per second.
    pub rate: Option<f64>,
    /// Milliseconds of work left.
    pub remaining: Option<f64>,
    /// The marked text naming the unit in the rate.
    pub unit: Option<String>,
    /// The fitted marked log rows, oldest first.
    pub log: Vec<String>,
    /// How deep this line sits in the tree, with zero for its root.
    pub depth: usize,
    /// The tasks this frame shows under the line, in opening order.
    pub tasks: Vec<ProgressLine>,
}

impl ProgressLine {
    /// A line in `state` with `label`.
    #[must_use]
    pub fn new(state: ProgressState, label: impl Into<String>) -> Self {
        Self {
            state,
            label: label.into(),
            completed: None,
            total: None,
            frame: String::new(),
            bar: BarCells::new("▰", "▱"),
            elapsed: 0,
            estimate: false,
            rate: None,
            remaining: None,
            unit: None,
            log: Vec::new(),
            depth: 0,
            tasks: Vec::new(),
        }
    }

    /// Sets the counts.
    #[must_use]
    pub fn counts(mut self, completed: Option<f64>, total: Option<f64>) -> Self {
        self.completed = completed;
        self.total = total;
        self
    }

    /// Sets the spinner frame.
    #[must_use]
    pub fn frame(mut self, frame: impl Into<String>) -> Self {
        self.frame = frame.into();
        self
    }

    /// Sets the bar's cells.
    #[must_use]
    pub fn bar(mut self, bar: BarCells) -> Self {
        self.bar = bar;
        self
    }

    /// Supplies the figures, optional unit, and whether the default view draws them.
    #[must_use]
    pub fn estimate(
        mut self,
        show: bool,
        rate: Option<f64>,
        remaining: Option<f64>,
        unit: Option<String>,
    ) -> Self {
        self.estimate = show;
        self.rate = rate;
        self.remaining = remaining;
        self.unit = unit;
        self
    }

    /// Supplies the log rows to draw.
    #[must_use]
    pub fn log(mut self, rows: Vec<String>) -> Self {
        self.log = rows;
        self
    }

    /// Sets the line's depth in its tree.
    #[must_use]
    pub fn depth(mut self, depth: usize) -> Self {
        self.depth = depth;
        self
    }

    /// Supplies the tasks shown beneath this line.
    #[must_use]
    pub fn tasks(mut self, tasks: Vec<ProgressLine>) -> Self {
        self.tasks = tasks;
        self
    }

    /// Sets the elapsed milliseconds.
    #[must_use]
    pub fn elapsed(mut self, elapsed: u64) -> Self {
        self.elapsed = elapsed;
        self
    }
}

/// One enabled or disabled choice in a numbered list.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct NumberedChoice {
    /// One-based position among the enabled choices.
    pub number: Option<usize>,
    /// Text shown for the choice.
    pub label: String,
    /// Description shown beside an enabled choice.
    pub description: Option<String>,
    /// Reason shown beside a disabled choice.
    pub reason: Option<String>,
}

impl NumberedChoice {
    /// Builds a choice row from its label and its number, if enabled.
    #[must_use]
    pub fn new(label: impl Into<String>, number: Option<usize>) -> Self {
        Self {
            number,
            label: label.into(),
            description: None,
            reason: None,
        }
    }
}

/// One row of a numbered list.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub enum NumberedRow {
    /// A choice.
    Choice(NumberedChoice),
    /// A separator with its text.
    Separator(String),
}

/// A piece a line-based question prints through `question_line()`.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub enum QuestionLine {
    /// A text question's message and optional prefill.
    Text {
        /// The question's message.
        message: String,
        /// The answer Enter alone accepts.
        hint: Option<String>,
    },
    /// A secret question's message.
    Secret(String),
    /// A confirmation's message and legend.
    Confirm {
        /// The question's message.
        message: String,
        /// The case-sensitive legend, such as `Y/n`.
        hint: String,
    },
    /// A heading above the list.
    Title(String),
    /// The rows of a numbered list.
    List(Vec<NumberedRow>),
    /// Asks for one number with an optional prefill.
    Number(Option<String>),
    /// Asks for several numbers with an optional prefill.
    Numbers(Option<String>),
    /// Asks for the first search term.
    Search,
    /// Asks for numbers or a new term, with optional prefill labels.
    Refine(Option<String>),
    /// The issue that refused the last answer.
    Issue(String),
}

impl QuestionLine {
    pub(crate) fn opens_row(&self) -> bool {
        !matches!(self, Self::Title(_) | Self::List(_) | Self::Issue(_))
    }
}

/// `@loomcli/prompts/question-line` draws each piece of a line-based question.
pub fn question_line() -> DeclaredView<QuestionLine> {
    view(
        "@loomcli/prompts/question-line",
        View::new(render_question_line),
    )
}

fn render_question_line(data: &QuestionLine, context: &ViewContext) -> String {
    let style = &context.style;
    let row = |text: &str, hint: Option<&str>| {
        let brackets = hint.map_or_else(String::new, |hint| {
            format!(" {}", style.dim().apply(&format!("[{}]", literal(hint))))
        });
        format!("{text}{brackets}: ")
    };
    match data {
        QuestionLine::Text { message, hint } => row(&style.bold().apply(message), hint.as_deref()),
        QuestionLine::Secret(message) => row(&style.bold().apply(message), None),
        QuestionLine::Confirm { message, hint } => row(&style.bold().apply(message), Some(hint)),
        QuestionLine::Title(message) => format!("{}\n", style.bold().apply(message)),
        QuestionLine::List(rows) if rows.is_empty() => {
            format!(
                "{}\n",
                style
                    .dim()
                    .apply(&format!("  {}", context.localize(&messages::NO_MATCHES)))
            )
        }
        QuestionLine::List(rows) => rows
            .iter()
            .map(|entry| numbered_row(entry, context))
            .collect(),
        QuestionLine::Number(hint) => {
            row(&context.localize(&messages::ENTER_NUMBER), hint.as_deref())
        }
        QuestionLine::Numbers(hint) => {
            row(&context.localize(&messages::ENTER_NUMBERS), hint.as_deref())
        }
        QuestionLine::Search => row(&context.localize(&messages::SEARCH), None),
        QuestionLine::Refine(hint) => {
            row(&context.localize(&messages::REFINE_SEARCH), hint.as_deref())
        }
        QuestionLine::Issue(issue) => format!(
            "{}\n",
            style
                .error()
                .apply(&format!("{} {}", glyph(Glyph::Cross), literal(issue)))
        ),
    }
}

fn numbered_row(row: &NumberedRow, context: &ViewContext) -> String {
    let dim = context.style.dim();
    match row {
        NumberedRow::Separator(text) if text.is_empty() => "\n".to_owned(),
        NumberedRow::Separator(text) => format!("{}\n", dim.apply(&format!("  {}", literal(text)))),
        NumberedRow::Choice(choice) => {
            let label = literal(&choice.label);
            if let Some(number) = choice.number {
                let description = choice
                    .description
                    .as_deref()
                    .filter(|text| !text.is_empty())
                    .map_or_else(String::new, |description| {
                        format!("{}{}", dim.apply(" · "), literal(description))
                    });
                format!("  {number}. {label}{description}\n")
            } else {
                let reason = literal(
                    choice
                        .reason
                        .as_deref()
                        .unwrap_or(&context.localize(&messages::DISABLED)),
                );
                format!("{}\n", dim.apply(&format!("  {label} ({reason})")))
            }
        }
    }
}

/// `@loomcli/prompts/question-frame`.
pub fn question_frame() -> DeclaredView<QuestionFrame> {
    view(
        "@loomcli/prompts/question-frame",
        View::new(|data: &QuestionFrame, context: &ViewContext| render_question(data, context)),
    )
}

/// `@loomcli/prompts/answered-line`.
pub fn answered_line() -> DeclaredView<AnsweredLine> {
    view(
        "@loomcli/prompts/answered-line",
        View::new(|data: &AnsweredLine, context: &ViewContext| render_answered(data, context)),
    )
}

/// `@loomcli/prompts/cancelled-line`.
pub fn cancelled_line() -> DeclaredView<CancelledLine> {
    view(
        "@loomcli/prompts/cancelled-line",
        View::new(|data: &CancelledLine, context: &ViewContext| {
            format!(
                "{}\n",
                context.style.dim().apply(&format!(
                    "? {} · {}",
                    data.message,
                    context.localize(&messages::CANCELLED)
                ))
            )
        }),
    )
}

/// `@loomcli/prompts/progress`.
pub fn progress_line() -> DeclaredView<ProgressLine> {
    view(
        "@loomcli/prompts/progress",
        View::new(|data: &ProgressLine, context: &ViewContext| render_progress(data, context)),
    )
}

fn glyph(glyph: Glyph) -> String {
    glyph.to_string()
}

/// `text` clipped to `columns`: its leading graphemes, the ellipsis, and its trailing graphemes,
/// measured in the escaped form it draws.
fn clipped(text: &str, columns: usize, context: &ViewContext) -> String {
    let plain = context.plain(text);
    if context.width(&literal(&plain)) <= columns {
        return literal(&plain);
    }
    let ellipsis = context.plain(&glyph(Glyph::Ellipsis));
    let budget = columns.saturating_sub(context.width(&literal(&ellipsis)));
    let segments = graphemes(&plain);
    let mut prefix = String::new();
    for segment in &segments {
        if context.width(&literal(&format!("{prefix}{segment}"))) > budget / 2 {
            break;
        }
        prefix.push_str(segment);
    }
    let mut suffix = String::new();
    let room = budget.saturating_sub(context.width(&literal(&prefix)));
    for segment in segments.iter().rev() {
        if context.width(&literal(&format!("{segment}{suffix}"))) > room {
            break;
        }
        suffix = format!("{segment}{suffix}");
    }
    literal(&format!("{prefix}{ellipsis}{suffix}"))
}

fn render_question(data: &QuestionFrame, context: &ViewContext) -> String {
    let style = &context.style;
    let title = format!(
        "{} {}",
        style.info().bold().apply("?"),
        style.bold().apply(&message_of(data))
    );
    let issue_of = |issue: &Option<String>| {
        issue.as_ref().map_or_else(String::new, |issue| {
            format!(
                "\n  {}",
                style
                    .error()
                    .apply(&format!("{} {}", glyph(Glyph::Cross), literal(issue)))
            )
        })
    };
    match data {
        QuestionFrame::List(list) => select_text(list, context, &title),
        QuestionFrame::Editor(editor) => {
            let hint = if editor.editing {
                format!(
                    "{}{}",
                    context.localize(&messages::EDITOR_WAITING),
                    context.plain(&glyph(Glyph::Ellipsis))
                )
            } else {
                context.localize(&messages::EDITOR_OPEN)
            };
            let frame = TypedFrame::new(QuestionKind::Text, editor.message.clone(), "").hint(hint);
            typed_frame(&frame, true, context) + &issue_of(&editor.issue)
        }
        QuestionFrame::Typed(typed) => typed_frame(typed, false, context) + &issue_of(&typed.issue),
    }
}

fn message_of(data: &QuestionFrame) -> String {
    match data {
        QuestionFrame::Typed(frame) => frame.message.clone(),
        QuestionFrame::Editor(frame) => frame.message.clone(),
        QuestionFrame::List(frame) => frame.message.clone(),
    }
}

fn list_help(data: &ListFrame, short: bool, context: &ViewContext) -> String {
    if data.loading {
        return format!(
            "{}{}",
            context.localize(&messages::SEARCHING),
            glyph(Glyph::Ellipsis)
        );
    }
    match data.kind {
        ListKind::Select => context.localize(&match (short, data.term.is_some()) {
            (true, _) => messages::SELECT_SHORT_KEYS,
            (false, false) => messages::SELECT_KEYS,
            (false, true) => messages::SELECT_SEARCH_KEYS,
        }),
        ListKind::Multiselect { count, max, .. } => {
            let keys = context.localize(&match (short, data.term.is_some()) {
                (true, false) => messages::MULTISELECT_SHORT_KEYS,
                (true, true) => messages::MULTISELECT_SEARCH_SHORT_KEYS,
                (false, false) => messages::MULTISELECT_KEYS,
                (false, true) => messages::MULTISELECT_SEARCH_KEYS,
            });
            let count = context.localize(&messages::selected_count(count, max));
            format!("{keys} · {count}")
        }
    }
}

/// Whether a multiselect's selection has reached its `max`.
fn at_max(data: &ListFrame) -> bool {
    matches!(data.kind, ListKind::Multiselect { count, max: Some(max), .. } if count >= max)
}

fn list_row(data: &ListFrame, row: &ListRow, highlighted: bool, context: &ViewContext) -> String {
    let style = &context.style;
    let row = match row {
        ListRow::Separator(label) => {
            return if label.is_empty() {
                String::new()
            } else {
                style.dim().apply(&format!("  {}", literal(label)))
            };
        }
        ListRow::Choice(row) => row,
    };
    let pointer = if highlighted {
        format!("{} ", glyph(Glyph::Pointer))
    } else {
        "  ".to_owned()
    };
    let mark = match data.kind {
        ListKind::Select => String::new(),
        ListKind::Multiselect { .. } => format!(
            "{} ",
            if row.selected {
                style.highlight().apply(&glyph(Glyph::CircleFilled))
            } else {
                style.dim().apply(&glyph(Glyph::Circle))
            }
        ),
    };
    let mut label = literal(&row.label);
    if row.disabled {
        label.push_str(&format!(
            " ({})",
            literal(
                row.reason
                    .as_deref()
                    .unwrap_or(&context.localize(&messages::DISABLED))
            )
        ));
    }
    if row.disabled {
        return style.dim().apply(&format!("{pointer}{mark}{label}"));
    }
    if at_max(data) && !row.selected {
        let pointer = if highlighted {
            style.highlight().apply(&pointer)
        } else {
            pointer
        };
        return pointer + &style.dim().apply(&format!("{mark}{label}"));
    }
    if highlighted {
        style.highlight().apply(&format!("{pointer}{mark}{label}"))
    } else {
        format!("{pointer}{mark}{label}")
    }
}

/// The compact frame's highlighted row, clipped, with its styles restored.
fn compact_choice(
    data: &ListFrame,
    selected: &str,
    columns: usize,
    context: &ViewContext,
) -> String {
    let style = &context.style;
    let drawn = clipped(selected, columns, context);
    let active = data.highlighted.and_then(|index| data.choices.get(index));
    let Some(ListRow::Choice(active)) = active else {
        return style.dim().apply(&drawn);
    };
    if matches!(data.kind, ListKind::Multiselect { .. }) && !active.selected {
        if at_max(data) {
            let pointer = context.plain(&glyph(Glyph::Pointer));
            return match drawn.strip_prefix(&pointer) {
                Some(rest) => style.highlight().apply(&pointer) + &style.dim().apply(rest),
                None => style.highlight().apply(&drawn),
            };
        }
        let circle = context.plain(&glyph(Glyph::Circle));
        return style.highlight().apply(&drawn.replacen(
            &circle,
            &style.dim().apply(&glyph(Glyph::Circle)),
            1,
        ));
    }
    style.highlight().apply(&drawn)
}

/// The compact frame's key help with the markers that joined it, abbreviated when `columns` is
/// narrower than the whole.
fn key_help(data: &ListFrame, joined: &[String], columns: usize, context: &ViewContext) -> String {
    let mut whole = vec![list_help(data, false, context)];
    whole.extend(joined.iter().cloned());
    let whole = whole.join(" · ");
    if context.width(&whole) <= columns {
        return whole;
    }
    let mut short = vec![list_help(data, true, context)];
    short.extend(joined.iter().cloned());
    short.join(" · ")
}

/// One part of a shared row.
struct RowPart<'a> {
    width: usize,
    short: Option<usize>,
    draw: Box<dyn Fn(usize) -> String + 'a>,
    /// Parts drop highest first; 0 never drops.
    drop: u8,
}

/// The columns each part gets from `budget`.
fn shares(widths: &[usize], budget: usize) -> Vec<usize> {
    let mut result = vec![0; widths.len()];
    let mut open: Vec<usize> = (0..widths.len()).collect();
    let mut remaining = budget;
    while !open.is_empty() {
        let even = remaining / open.len();
        let narrow: Vec<usize> = open
            .iter()
            .copied()
            .filter(|index| widths[*index] <= even)
            .collect();
        if narrow.is_empty() {
            let mut extra = remaining - even * open.len();
            for index in &open {
                result[*index] = even + usize::from(extra > 0);
                extra = extra.saturating_sub(1);
            }
            break;
        }
        for index in &narrow {
            result[*index] = widths[*index];
            remaining -= widths[*index];
        }
        open.retain(|index| !narrow.contains(index));
    }
    result
}

/// Parts that share one row, joined by ` · `, each whole when they fit and clipped when not.
fn shared(parts: Vec<Option<RowPart<'_>>>, columns: usize, context: &ViewContext) -> String {
    let mut present: Vec<RowPart<'_>> = parts.into_iter().flatten().collect();
    while present.len() > 1
        && (columns as isize - 3 * (present.len() as isize - 1)) < present.len() as isize
    {
        let highest = present.iter().map(|part| part.drop).max().unwrap_or(0);
        present.retain(|part| part.drop != highest);
    }
    let budget = columns.saturating_sub(3 * (present.len().saturating_sub(1)));
    let whole = present.iter().map(|part| part.width).sum::<usize>() <= budget;
    let widths: Vec<usize> = present
        .iter()
        .map(|part| {
            if whole {
                part.width
            } else {
                part.short.unwrap_or(part.width)
            }
        })
        .collect();
    let given = shares(&widths, budget);
    let separator = format!(" {} ", context.style.dim().apply("·"));
    present
        .iter()
        .zip(given)
        .map(|(part, given)| (part.draw)(given.max(1)))
        .collect::<Vec<_>>()
        .join(&separator)
}

/// The rows `text` takes at `columns` less one, one a line when the width is unknown.
fn height(text: &str, context: &ViewContext, columns: usize) -> usize {
    text.split('\n')
        .map(|line| match context.columns {
            None => 1,
            Some(_) => {
                let per = columns.saturating_sub(1).max(1);
                context.width(line).div_ceil(per).max(1)
            }
        })
        .sum()
}

#[allow(clippy::too_many_lines)]
fn select_text(data: &ListFrame, context: &ViewContext, title: &str) -> String {
    let style = &context.style;
    let columns = usize::from(context.columns.unwrap_or(80)).max(1);
    let rows = data
        .rows
        .map_or(usize::MAX, |rows| usize::from(rows).max(1));
    let searching = data.term.is_some();
    let first_line = if searching {
        let mut frame = TypedFrame::new(
            QuestionKind::Text,
            data.message.clone(),
            data.term.clone().unwrap_or_default(),
        );
        frame.cursor = data.cursor;
        typed_frame(&frame, false, context)
    } else {
        title.to_owned()
    };
    let issue = data.issue.as_ref().map(|issue| {
        style
            .error()
            .apply(&format!("  {} {}", glyph(Glyph::Cross), literal(issue)))
    });
    let active = data.highlighted.and_then(|index| data.choices.get(index));
    let render = |start: usize, end: usize| {
        let description = match active {
            Some(ListRow::Choice(row)) => row.description.clone(),
            _ => None,
        };
        let mut lines = vec![first_line.clone()];
        if data.above + start > 0 {
            lines.push(style.dim().apply(&format!(
                "↑ {}",
                context.localize(&messages::more_choices(data.above + start))
            )));
        }
        for (index, row) in data.choices[start..end].iter().enumerate() {
            lines.push(list_row(
                data,
                row,
                Some(index + start) == data.highlighted,
                context,
            ));
        }
        if data.choices.is_empty() && !data.loading {
            lines.push(
                style
                    .dim()
                    .apply(&format!("  {}", context.localize(&messages::NO_MATCHES))),
            );
        }
        let below = data.below + data.choices.len() - end;
        if below > 0 {
            lines.push(style.dim().apply(&format!(
                "↓ {}",
                context.localize(&messages::more_choices(below))
            )));
        }
        if let Some(description) = description
            && columns > 2
        {
            lines.push(style.dim().apply(&format!(
                "  {}",
                clipped(&literal(&description), columns - 2, context)
            )));
        }
        lines.push(style.dim().apply(&list_help(data, false, context)));
        if let Some(issue) = &issue {
            lines.push(issue.clone());
        }
        lines.join("\n")
    };
    let mut start = 0;
    let mut end = data.choices.len();
    let mut frame = render(start, end);
    while end - start > 1 && height(&frame, context, columns) > rows {
        match data.highlighted {
            Some(highlighted)
                if highlighted as isize - start as isize
                    > end as isize - 1 - highlighted as isize =>
            {
                start += 1;
            }
            _ => end -= 1,
        }
        frame = render(start, end);
    }
    if height(&frame, context, columns) <= rows {
        return frame;
    }
    let title_at = |budget: usize| {
        let mut title = style.info().bold().apply("?");
        if budget > 2 {
            title.push(' ');
            title.push_str(
                &style
                    .bold()
                    .apply(&clipped(&data.message, budget - 2, context)),
            );
        }
        title
    };
    let compact_title = if searching {
        first_line.clone()
    } else {
        title_at(columns)
    };
    let selected = if let Some(active) = active {
        Some(list_row(data, active, true, context))
    } else if !data.choices.is_empty() {
        Some(context.localize(&messages::NO_CHOICE_AVAILABLE))
    } else if !data.loading {
        Some(context.localize(&messages::NO_MATCHES))
    } else {
        None
    };
    let above = data.above + data.highlighted.unwrap_or(0);
    let below = data.below + data.choices.len()
        - data
            .highlighted
            .map_or(data.choices.len(), |highlighted| highlighted + 1);
    let mut markers = Vec::new();
    if above > 0 {
        markers.push(format!(
            "↑ {}",
            context.localize(&messages::more_choices(above))
        ));
    }
    if below > 0 {
        markers.push(format!(
            "↓ {}",
            context.localize(&messages::more_choices(below))
        ));
    }
    let mut joined: Vec<String> = Vec::new();
    while !markers.is_empty()
        && 2 + usize::from(selected.is_some()) + markers.len() + usize::from(issue.is_some()) > rows
    {
        if let Some(marker) = markers.pop() {
            joined.insert(0, marker);
        }
    }
    let help = |budget: usize| key_help(data, &joined, budget, context);
    let choice_part = |selected: &Option<String>| {
        selected.clone().map(|selected| {
            let width = context.width(&literal(&context.plain(&selected)));
            RowPart {
                width,
                short: None,
                draw: Box::new(move |budget| compact_choice(data, &selected, budget, context)),
                drop: 1,
            }
        })
    };
    let issue_text = format!(
        "{} {}",
        glyph(Glyph::Cross),
        literal(data.issue.as_deref().unwrap_or_default())
    );
    let footer_part = || {
        if data.issue.is_none() {
            RowPart {
                width: context.width(&help(usize::MAX)),
                short: Some(context.width(&help(0))),
                draw: Box::new(move |budget| {
                    style.dim().apply(&clipped(&help(budget), budget, context))
                }),
                drop: 0,
            }
        } else {
            let text = issue_text.clone();
            RowPart {
                width: context.width(&issue_text),
                short: None,
                draw: Box::new(move |budget| style.error().apply(&clipped(&text, budget, context))),
                drop: 0,
            }
        }
    };
    let issue_row = |issue: &String| style.error().apply(&clipped(issue, columns, context));
    if rows <= 2 {
        if searching {
            if rows == 1 {
                return issue.as_ref().map_or(compact_title, issue_row);
            }
            return format!(
                "{compact_title}\n{}",
                shared(
                    vec![choice_part(&selected), Some(footer_part())],
                    columns,
                    context
                )
            );
        }
        let title_part = || RowPart {
            width: 2 + context.width(&literal(&context.plain(&data.message))),
            short: None,
            draw: Box::new(title_at),
            drop: 2,
        };
        if rows == 1 {
            return shared(
                vec![
                    choice_part(&selected),
                    Some(title_part()),
                    Some(footer_part()),
                ],
                columns,
                context,
            );
        }
        let second = match &issue {
            None => (footer_part().draw)(columns),
            Some(issue) => issue_row(issue),
        };
        return format!(
            "{}\n{second}",
            shared(
                vec![choice_part(&selected), Some(title_part())],
                columns,
                context
            )
        );
    }
    let mut lines = vec![compact_title];
    if let Some(part) = choice_part(&selected) {
        lines.push((part.draw)(columns));
    }
    for marker in &markers {
        lines.push(style.dim().apply(&clipped(marker, columns, context)));
    }
    if !(rows == 3 && issue.is_some()) {
        lines.push(
            style
                .dim()
                .apply(&clipped(&help(columns), columns, context)),
        );
    }
    if let Some(issue) = &issue {
        lines.push(issue_row(issue));
    }
    lines.join("\n")
}

/// One drawn cell of a typed line.
struct Cell {
    drawn: String,
    width: usize,
    start: usize,
    cursor: bool,
}

/// One editable field fitted to `columns`, with a window around the cursor's cell.
fn field(
    text: &str,
    cursor: usize,
    hint: bool,
    columns: usize,
    editor: bool,
    context: &ViewContext,
) -> String {
    let style = &context.style;
    let ellipsis = style.dim().apply(&glyph(Glyph::Ellipsis));
    let mut cells: Vec<(String, usize)> = graphemes(text)
        .into_iter()
        .map(|part| {
            let drawn = literal(part);
            let width = context.width(&drawn);
            (
                if width == 0 {
                    format!("{drawn} ")
                } else {
                    drawn
                },
                width.max(1),
            )
        })
        .collect();
    if (!hint && cursor == cells.len()) || cells.is_empty() {
        cells.push((" ".to_owned(), 1));
    }
    let mut position = 0;
    let placed: Vec<Cell> = cells
        .into_iter()
        .enumerate()
        .map(|(index, (drawn, width))| {
            let start = position;
            position += width;
            Cell {
                drawn,
                width,
                start,
                cursor: index == cursor,
            }
        })
        .collect();
    let fallback = Cell {
        drawn: " ".to_owned(),
        width: 1,
        start: 0,
        cursor: true,
    };
    let active = placed.iter().find(|cell| cell.cursor).unwrap_or(&fallback);
    let paint = |drawn: &str, selected: bool| {
        let value = if hint {
            style.dim().apply(drawn)
        } else {
            drawn.to_owned()
        };
        if selected && !editor {
            style.inverse().apply(&value)
        } else {
            value
        }
    };
    if hint && position > columns {
        let mut result = String::new();
        let mut used = 0;
        for cell in &placed {
            if used + cell.width > columns.saturating_sub(1) {
                break;
            }
            result.push_str(&paint(&cell.drawn, cell.cursor));
            used += cell.width;
        }
        if used == 0 {
            return if editor {
                String::new()
            } else {
                style.inverse().apply(" ")
            };
        }
        return result + &" ".repeat(columns - 1 - used) + &ellipsis;
    }
    if position <= columns {
        return placed
            .iter()
            .map(|cell| paint(&cell.drawn, cell.cursor))
            .collect();
    }
    if columns < active.width + 2 {
        return style.inverse().apply(&if active.width > columns {
            glyph(Glyph::Ellipsis)
        } else {
            active.drawn.clone()
        });
    }
    let columns = columns as isize;
    let position = position as isize;
    let start = active.start as isize - (columns - active.width as isize).div_euclid(2);
    let head = start <= 0;
    let tail = !head && start + columns >= position;
    let from = if head {
        0
    } else if tail {
        position - (columns - 1)
    } else {
        start + 1
    };
    let to = if head {
        columns - 1
    } else if tail {
        position
    } else {
        start + columns - 1
    };
    let mut result = if head {
        String::new()
    } else {
        ellipsis.clone()
    };
    let mut offset = from;
    for cell in &placed {
        let cell_start = cell.start as isize;
        if cell_start < from || cell_start + cell.width as isize > to {
            continue;
        }
        result.push_str(&" ".repeat((cell_start - offset).max(0) as usize));
        result.push_str(&paint(&cell.drawn, cell.cursor));
        offset = cell_start + cell.width as isize;
    }
    result.push_str(&" ".repeat((to - offset).max(0) as usize));
    if !tail {
        result.push_str(&ellipsis);
    }
    result
}

/// A typed frame's asking line, fitted to one row: the message and the separator give their
/// columns to the field as the row narrows.
fn typed_frame(data: &TypedFrame, editor: bool, context: &ViewContext) -> String {
    let style = &context.style;
    let columns = usize::from(context.columns.unwrap_or(80)).max(1);
    let label = if data.kind == QuestionKind::Confirm {
        data.hint.clone().unwrap_or_else(|| "[y/n]".to_owned())
    } else {
        "›".to_owned()
    };
    let separator = format!(" {} ", style.dim().apply(&label));
    let separator_width = context.width(&label) + 2;
    let mark = style.info().bold().apply("?");
    let prefix = if columns >= 2 + 1 + separator_width + 16 {
        let message_columns = columns - 2 - separator_width - 16;
        let message = if context.width(&data.message) <= message_columns {
            data.message.clone()
        } else {
            clipped(&data.message, message_columns, context)
        };
        format!("{mark} {}{separator}", style.bold().apply(&message))
    } else if columns > separator_width + 4 {
        format!("{mark}{separator}")
    } else if columns >= 3 {
        format!("{mark} ")
    } else if columns == 2 {
        mark
    } else {
        String::new()
    };
    let budget = columns.saturating_sub(context.width(&prefix));
    if data.kind == QuestionKind::Secret {
        return prefix + &style.inverse().apply(" ");
    }
    let hint = data.kind == QuestionKind::Text
        && data.typed.is_empty()
        && data.hint.as_deref().is_some_and(|hint| !hint.is_empty());
    let (text, cursor) = if hint {
        (data.hint.clone().unwrap_or_default(), 0)
    } else {
        (
            data.typed.clone(),
            data.cursor.unwrap_or_else(|| graphemes(&data.typed).len()),
        )
    };
    prefix + &field(&text, cursor, hint, budget, editor, context)
}

/// An editor's answered line: the answer clips before the message, then the count gives way.
fn editor_answer(message: &str, answer: &str, lines: usize, context: &ViewContext) -> String {
    let style = &context.style;
    let columns = usize::from(context.columns.unwrap_or(80)).max(1);
    let empty = answer.is_empty();
    let paint = |text: &str| {
        if empty {
            style.dim().apply(text)
        } else {
            style.highlight().apply(text)
        }
    };
    let mut message = message.to_owned();
    let empty_label = context.localize(&messages::EMPTY);
    let mut drawn = paint(&if empty {
        empty_label.clone()
    } else {
        literal(answer)
    });
    let mut count = if !empty && lines > 1 {
        format!(
            " {}",
            style
                .dim()
                .apply(&context.localize(&messages::editor_additional_lines(lines - 1)))
        )
    } else {
        String::new()
    };
    let row = |message: &str, drawn: &str, count: &str| {
        format!(
            "{} {message} {} {drawn}{count}",
            style.dim().apply("?"),
            style.dim().apply("·")
        )
    };
    let leading = |text: &str, budget: usize| {
        let mut result = String::new();
        for part in graphemes(text) {
            if context.width(&literal(&format!("{result}{part}"))) > budget {
                break;
            }
            result.push_str(part);
        }
        result
    };
    let ellipsis_width = context.width(&glyph(Glyph::Ellipsis));
    let full = context.width(&row(&message, &drawn, &count));
    if full > columns {
        let budget = ellipsis_width.max((columns + context.width(&drawn)).saturating_sub(full));
        let kept = leading(
            if empty { &empty_label } else { answer },
            budget.saturating_sub(ellipsis_width),
        );
        drawn = paint(&format!("{}{}", literal(&kept), glyph(Glyph::Ellipsis)));
    }
    let full = context.width(&row(&message, &drawn, &count));
    if full > columns {
        let budget = (columns + context.width(&message)).saturating_sub(full);
        message = clipped(&message, ellipsis_width.max(budget), context);
    }
    if context.width(&row(&message, &drawn, &count)) > columns {
        count = String::new();
    }
    if context.width(&row(&message, &drawn, &count)) <= columns {
        return format!("{}\n", row(&message, &drawn, &count));
    }
    let plain_message = context.plain(&message);
    let plain_answer = context.plain(&drawn);
    let identity = |text: &str| text.to_owned();
    let dim = |text: &str| style.dim().apply(text);
    let literal_message = |text: &str| literal(text);
    let painted = |text: &str| paint(&literal(text));
    let parts: [(&str, &Painter<'_>); 7] = [
        ("?", &dim),
        (" ", &identity),
        (&plain_message, &literal_message),
        (" ", &identity),
        ("·", &dim),
        (" ", &identity),
        (&plain_answer, &painted),
    ];
    let mut room = columns;
    let mut fitted = String::new();
    for (text, draw) in parts {
        let kept = leading(text, room);
        if !kept.is_empty() {
            fitted.push_str(&draw(&kept));
        }
        if kept != text {
            break;
        }
        room = room.saturating_sub(context.width(&literal(&kept)));
    }
    format!("{fitted}\n")
}

fn render_answered(data: &AnsweredLine, context: &ViewContext) -> String {
    let style = &context.style;
    if data.kind == Some(QuestionKind::Editor) {
        return editor_answer(
            &data.message,
            data.answer.as_deref().unwrap_or_default(),
            data.lines.unwrap_or(0),
            context,
        );
    }
    let Some(answer) = &data.answer else {
        return format!("{} {}\n", style.dim().apply("?"), data.message);
    };
    let drawn = if answer.is_empty() && data.kind == Some(QuestionKind::Multiselect) {
        style.dim().apply(&context.localize(&messages::NONE))
    } else {
        style
            .highlight()
            .apply(&literal(&localized_text(data, answer, context)))
    };
    format!(
        "{} {} {} {drawn}\n",
        style.dim().apply("?"),
        data.message,
        style.dim().apply("·")
    )
}

/// How one part of a clipped row draws its kept text.
type Painter<'a> = dyn Fn(&str) -> String + 'a;

/// The cells of a progress bar.
const BAR_CELLS: usize = 10;

fn complete_cells(completed: f64, total: f64) -> usize {
    if total == 0.0 {
        return BAR_CELLS;
    }
    let cells = ((BAR_CELLS as f64) * completed / total).floor();
    if cells.is_nan() {
        return 0;
    }
    cells.clamp(0.0, BAR_CELLS as f64) as usize
}

/// A number as JavaScript's `String(number)` writes it.
fn number(value: f64) -> String {
    if value.is_nan() {
        return "NaN".to_owned();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.to_owned();
    }
    if value == value.trunc() && value.abs() < 1e21 {
        return format!("{}", value as i128);
    }
    format!("{value}")
}

fn counts(completed: f64, total: f64) -> String {
    let whole = |value: f64| value.is_finite() && value == value.trunc();
    if whole(completed) && whole(total) {
        return format!("{}/{}", number(completed), number(total));
    }
    if total == 0.0 {
        return "100%".to_owned();
    }
    format!("{}%", number((100.0 * completed / total).floor()))
}

/// Elapsed time, rounded down: `2.4s`, `1m 05s`, or `1h 02m`.
pub(crate) fn elapsed_time(elapsed: u64) -> String {
    const SECOND: u64 = 1000;
    const MINUTE: u64 = 60 * SECOND;
    const HOUR: u64 = 60 * MINUTE;
    if elapsed < MINUTE {
        let tenths = elapsed / 100;
        return format!("{}.{}s", tenths / 10, tenths % 10);
    }
    if elapsed < HOUR {
        return format!("{}m {:02}s", elapsed / MINUTE, (elapsed % MINUTE) / SECOND);
    }
    format!("{}h {:02}m", elapsed / HOUR, (elapsed % HOUR) / MINUTE)
}

/// Round to the precision of the reported counts before taking a floor or ceiling.
fn steady(value: f64) -> f64 {
    format!("{value:.11e}").parse().unwrap_or(value)
}

fn rate_text(rate: f64, unit: Option<&str>, context: &ViewContext) -> String {
    let named = unit.map_or_else(String::new, |unit| format!(" {unit}"));
    if rate == 0.0 {
        return format!("0{named}{}", context.localize(&messages::PER_SECOND));
    }
    let (amount, suffix) = if rate >= 1.0 {
        (rate, messages::PER_SECOND)
    } else if rate * 60.0 >= 1.0 {
        (rate * 60.0, messages::PER_MINUTE)
    } else {
        (rate * 3600.0, messages::PER_HOUR)
    };
    let shown = if amount >= 10.0 {
        number(steady(amount).floor())
    } else {
        format!("{:.1}", steady(amount * 10.0).floor() / 10.0)
    };
    format!("{shown}{named}{}", context.localize(&suffix))
}

fn time_left(remaining: f64, context: &ViewContext) -> String {
    let seconds = steady(remaining / 1000.0).ceil().max(1.0);
    let minutes = (seconds / 60.0).round();
    let (count, unit) = if seconds < 60.0 {
        (seconds, messages::SECONDS_UNIT)
    } else if minutes < 60.0 {
        (minutes, messages::MINUTES_UNIT)
    } else {
        ((seconds / 3600.0).round(), messages::HOURS_UNIT)
    };
    let span = format!("{count}{}", context.localize(&unit));
    context.localize(&messages::time_remaining(span))
}

fn leading(text: &str, columns: usize, width: impl Fn(&str) -> usize) -> &str {
    let mut end = 0;
    for segment in graphemes(text) {
        let next = end + segment.len();
        if width(&text[..next]) > columns {
            break;
        }
        end = next;
    }
    &text[..end]
}

fn progress_row(data: &ProgressLine, context: &ViewContext, depth: usize, fitted: bool) -> String {
    let style = &context.style;
    let detail = |text: &str| format!(" {} {}", style.dim().apply("·"), style.dim().apply(text));
    let mut elapsed = detail(&elapsed_time(data.elapsed));
    let mut bar = String::new();
    let mut count = String::new();
    let mut rate = String::new();
    let mut left = String::new();
    let mut dim = false;
    let mark_style: &Painter<'_>;
    let highlight = |mark: &str| style.highlight().apply(mark);
    let success = |mark: &str| style.success().apply(mark);
    let error = |mark: &str| style.error().apply(mark);
    let warning = |mark: &str| style.warning().apply(mark);
    let plain = str::to_owned;
    let mark = match data.state {
        ProgressState::Running => {
            let completed = data.completed.unwrap_or(0.0);
            if let Some(total) = data.total {
                let complete = complete_cells(completed, total);
                let done = style
                    .highlight()
                    .apply(&escape(&data.bar.complete.repeat(complete)));
                let todo = style
                    .dim()
                    .apply(&escape(&data.bar.incomplete.repeat(BAR_CELLS - complete)));
                bar = format!(" {done}{todo}");
                count = format!(" {}", counts(completed, total));
            } else if data.completed.is_some() {
                count = format!(" {}", number(completed));
            }
            if let Some(measured) = data.rate.filter(|_| data.estimate) {
                rate = detail(&rate_text(measured, data.unit.as_deref(), context));
                if let Some(remaining) = data.remaining {
                    left = detail(&time_left(remaining, context));
                }
            }
            mark_style = &highlight;
            escape(&data.frame)
        }
        ProgressState::Ended => {
            mark_style = &success;
            glyph(Glyph::Success)
        }
        ProgressState::Failed => {
            mark_style = &error;
            glyph(Glyph::Error)
        }
        ProgressState::Warned => {
            mark_style = &warning;
            glyph(Glyph::Warning)
        }
        ProgressState::Skipped => {
            dim = true;
            elapsed = format!(" · {}", elapsed_time(data.elapsed));
            mark_style = &plain;
            glyph(Glyph::Info)
        }
        ProgressState::Cancelled => {
            dim = true;
            elapsed = format!(" ({})", context.localize(&messages::CANCELLED));
            mark_style = &plain;
            glyph(Glyph::SquareCenter)
        }
    };
    let indent = "  ".repeat(depth);
    let paint = |row: &str| {
        if dim {
            style.dim().apply(row)
        } else {
            row.to_owned()
        }
    };
    let styled_mark = mark_style(&mark);
    let mut parts = [bar, count, elapsed, rate, left];
    let text = |label: &str, parts: &[String]| format!("{styled_mark} {label}{}", parts.concat());
    let drawn = |label: &str, parts: &[String]| indent.clone() + &paint(&text(label, parts));
    if !fitted {
        return drawn(&data.label, &parts);
    }
    let columns = usize::from(context.columns.unwrap_or(80).max(1));
    let width = |text: &str| context.width(text);
    let within =
        |label: &str, parts: &[String]| width(&(indent.clone() + &text(label, parts))) <= columns;
    let ellipsis = context.plain(&glyph(Glyph::Ellipsis));
    let label_plain = context.plain(&data.label);
    let (first, clipped_label) = label_plain
        .split_once('\n')
        .map_or((label_plain.as_str(), None), |(first, _)| {
            (first, Some(literal(&format!("{first}{ellipsis}"))))
        });
    let label = clipped_label.as_deref().unwrap_or(&data.label);
    for index in [3, 4] {
        if within(label, &parts) {
            return drawn(label, &parts);
        }
        parts[index].clear();
    }
    if within(label, &parts) {
        return drawn(label, &parts);
    }
    let ellipsis = literal(&ellipsis);
    if within(&ellipsis, &parts) {
        let room = columns - width(&(indent.clone() + &text("", &parts))) - width(&ellipsis);
        let kept = leading(first, room, |text| width(&literal(text)));
        return drawn(&(literal(kept) + &ellipsis), &parts);
    }
    for index in [0, 2, 1] {
        parts[index].clear();
        if within(&ellipsis, &parts) {
            return drawn(&ellipsis, &parts);
        }
    }

    // Preserve the style of the mark even when only the first columns fit.
    let plain_mark = context.plain(&mark);
    let plain_ellipsis = context.plain(&ellipsis);
    let mut available = columns;
    let mut fitted = String::new();
    for (index, piece) in [&indent, &plain_mark, " ", &plain_ellipsis]
        .into_iter()
        .enumerate()
    {
        let kept = leading(piece, available, |text| width(&escape(text)));
        if !kept.is_empty() {
            let marked = escape(kept);
            if index == 1 {
                fitted.push_str(&mark_style(&marked));
            } else {
                fitted.push_str(&marked);
            }
        }
        if kept != piece {
            break;
        }
        available -= width(&escape(kept));
    }
    paint(&fitted)
}

fn render_progress(data: &ProgressLine, context: &ViewContext) -> String {
    let mut text = String::new();
    render_progress_tree(data, context, false, &mut text);
    text
}

fn render_progress_tree(
    data: &ProgressLine,
    context: &ViewContext,
    fitted: bool,
    text: &mut String,
) {
    let fitted = fitted || data.state == ProgressState::Running;
    text.push_str(&progress_row(data, context, data.depth, fitted));
    for entry in &data.log {
        text.push('\n');
        text.push_str(
            &context
                .style
                .dim()
                .apply(&progress_log_row(entry, context, data.depth)),
        );
    }
    for task in &data.tasks {
        text.push('\n');
        render_progress_tree(task, context, fitted, text);
    }
}

fn progress_log_row(entry: &str, context: &ViewContext, depth: usize) -> String {
    let columns = usize::from(context.columns.unwrap_or(80).max(1));
    let indent = "  ".repeat(depth.saturating_add(1));
    let text = crate::progress_log::log_text(entry, context);
    let width = |text: &str| context.width(&escape(text));
    if width(&(indent.clone() + &text)) <= columns {
        return escape(&(indent + &text));
    }
    let ellipsis = context.plain(&glyph(Glyph::Ellipsis));
    let ending = indent.clone() + &ellipsis;
    match columns.checked_sub(width(&ending)) {
        Some(room) => escape(&(indent + leading(&text, room, width) + &ellipsis)),
        None => escape(leading(&ending, columns, width)),
    }
}

/// A shared handle on the question views, so one question builds each once.
#[derive(Clone)]
pub(crate) struct QuestionViews {
    pub(crate) frame: Arc<DeclaredView<QuestionFrame>>,
    pub(crate) answered: Arc<DeclaredView<AnsweredLine>>,
    pub(crate) cancelled: Arc<DeclaredView<CancelledLine>>,
}

impl QuestionViews {
    pub(crate) fn new() -> Self {
        Self {
            frame: Arc::new(question_frame()),
            answered: Arc::new(answered_line()),
            cancelled: Arc::new(cancelled_line()),
        }
    }
}
