use std::borrow::Cow;

use super::{Localizer, Phrase};

/// Words an operator reads: plain text, a phrase, or several lines.
#[derive(Clone, Debug)]
#[must_use]
pub struct MessageText(Text);

#[derive(Clone, Debug)]
enum Text {
    Plain(String),
    Phrase(Phrase),
    Lines(Vec<MessageText>),
}

impl MessageText {
    /// Keeps each line separate so that it can render in the run's language.
    pub fn lines(lines: impl IntoIterator<Item = Self>) -> Self {
        Self(Text::Lines(lines.into_iter().collect()))
    }

    /// The phrase this text carries, if it consists of one phrase.
    #[must_use]
    pub fn phrase(&self) -> Option<&Phrase> {
        match &self.0 {
            Text::Phrase(phrase) => Some(phrase),
            _ => None,
        }
    }

    /// The English text, with multiple lines joined by line breaks.
    #[must_use]
    pub fn english(&self) -> Cow<'_, str> {
        self.render(&Localizer::ENGLISH)
    }

    pub(crate) fn into_lines(self) -> Vec<Self> {
        match self.0 {
            Text::Lines(lines) => lines,
            _ => vec![self],
        }
    }

    pub(crate) fn render(&self, localizer: &Localizer) -> Cow<'_, str> {
        match &self.0 {
            Text::Plain(text) => Cow::Borrowed(text),
            Text::Phrase(phrase) => phrase.render(localizer),
            Text::Lines(lines) => Cow::Owned(join(lines, localizer)),
        }
    }

    pub(crate) fn matches(&self, other: &Self) -> bool {
        match (&self.0, &other.0) {
            (Text::Plain(left), Text::Plain(right)) => left == right,
            (Text::Phrase(left), Text::Phrase(right)) => left.same_phrase(right),
            _ => false,
        }
    }
}

pub(crate) fn join(lines: &[MessageText], localizer: &Localizer) -> String {
    let mut result = String::new();
    for (index, line) in lines.iter().enumerate() {
        if index != 0 {
            result.push('\n');
        }
        result.push_str(&line.render(localizer));
    }
    result
}

impl From<String> for MessageText {
    fn from(text: String) -> Self {
        Self(Text::Plain(text))
    }
}

impl<T: AsRef<str> + ?Sized> From<&T> for MessageText {
    fn from(text: &T) -> Self {
        text.as_ref().to_owned().into()
    }
}

/// Converts text into a plain message, reusing its string allocation when it owns one.
impl From<Cow<'_, str>> for MessageText {
    fn from(text: Cow<'_, str>) -> Self {
        text.into_owned().into()
    }
}

impl From<Phrase> for MessageText {
    fn from(phrase: Phrase) -> Self {
        Self(Text::Phrase(phrase))
    }
}

impl From<&Phrase> for MessageText {
    fn from(phrase: &Phrase) -> Self {
        phrase.clone().into()
    }
}
