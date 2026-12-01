use std::any::TypeId;
use std::borrow::Cow;
use std::fmt;
use std::sync::{Arc, OnceLock};

use super::{ErasedModule, Localizer, MessageText};

/// The address of an English sentence and its translations, supplied by the message attribute.
#[doc(hidden)]
#[derive(Clone, Copy)]
pub struct Sentence {
    package: &'static str,
    package_type: fn() -> TypeId,
    pub(crate) module: &'static str,
    name: &'static str,
}

impl Sentence {
    /// Identifies a sentence from the registry's marker type, module key, and method name.
    #[must_use]
    pub const fn new<P: 'static>(
        package: &'static str,
        module: &'static str,
        name: &'static str,
    ) -> Self {
        Self {
            package,
            package_type: TypeId::of::<P>,
            module,
            name,
        }
    }

    pub(crate) fn package_type(self) -> TypeId {
        (self.package_type)()
    }
}

type ConstantTranslation = fn(&ErasedModule) -> Option<String>;
type Render =
    dyn Fn(Option<&ErasedModule>, &[Option<Cow<'_, str>>]) -> Option<String> + Send + Sync;

/// Renders a constructed sentence with no phrasebook (English) or with one erased module.
#[doc(hidden)]
pub type SentenceRenderer = Arc<Render>;

/// A sentence with its values, ready to render in the run's language.
#[derive(Clone)]
#[must_use]
pub struct Phrase {
    sentence: Sentence,
    body: Body,
}

#[derive(Clone)]
enum Body {
    Constant {
        english: &'static str,
        translate: ConstantTranslation,
    },
    Constructed(Arc<Constructed>),
}

struct Constructed {
    values: Vec<Option<MessageText>>,
    render: SentenceRenderer,
    english: OnceLock<String>,
}

impl Phrase {
    /// Makes a phrase for a constant sentence. Used by the message attribute.
    #[doc(hidden)]
    pub const fn constant(
        sentence: Sentence,
        english: &'static str,
        translate: ConstantTranslation,
    ) -> Self {
        Self {
            sentence,
            body: Body::Constant { english, translate },
        }
    }

    /// Keeps a sentence's values and renderer without running the English body.
    #[doc(hidden)]
    pub fn constructed(
        sentence: Sentence,
        values: Vec<Option<MessageText>>,
        render: SentenceRenderer,
    ) -> Self {
        Self {
            sentence,
            body: Body::Constructed(Arc::new(Constructed {
                values,
                render,
                english: OnceLock::new(),
            })),
        }
    }

    /// The English text, computed once on first read and shared by clones.
    #[must_use]
    pub fn text(&self) -> &str {
        match &self.body {
            Body::Constant { english, .. } => english,
            Body::Constructed(body) => body.english.get_or_init(|| {
                let values: Vec<_> = body
                    .values
                    .iter()
                    .map(|value| value.as_ref().map(MessageText::english))
                    .collect();
                (body.render)(None, &values).unwrap_or_default()
            }),
        }
    }

    /// Copies the phrase with its first matching text value or nested phrase replaced.
    /// A nested constructed phrase matches its clones, even if an independent phrase has the same text.
    pub fn replace_value(
        &self,
        from: impl Into<MessageText>,
        to: impl Into<MessageText>,
    ) -> Option<Self> {
        let Body::Constructed(body) = &self.body else {
            return None;
        };
        let from = from.into();
        let index = body
            .values
            .iter()
            .position(|value| value.as_ref().is_some_and(|value| value.matches(&from)))?;
        let mut values = body.values.clone();
        values[index] = Some(to.into());
        Some(Self::constructed(
            self.sentence,
            values,
            body.render.clone(),
        ))
    }

    pub(crate) fn same_phrase(&self, other: &Self) -> bool {
        match (&self.body, &other.body) {
            (Body::Constructed(left), Body::Constructed(right)) => Arc::ptr_eq(left, right),
            (Body::Constant { .. }, Body::Constant { .. }) => {
                self.sentence.package_type() == other.sentence.package_type()
                    && self.sentence.module == other.sentence.module
                    && self.sentence.name == other.sentence.name
            }
            _ => false,
        }
    }

    pub(crate) fn render<'a>(&'a self, localizer: &Localizer) -> Cow<'a, str> {
        if localizer.is_english_only() {
            return Cow::Borrowed(self.text());
        }
        let modules = localizer.modules(self.sentence);
        match &self.body {
            Body::Constant { english, translate } => modules
                .filter_map(translate)
                .next()
                .map_or(Cow::Borrowed(english), Cow::Owned),
            Body::Constructed(body) => {
                let values: Vec<_> = body
                    .values
                    .iter()
                    .map(|value| value.as_ref().map(|text| text.render(localizer)))
                    .collect();
                if let Some(text) = modules
                    .filter_map(|module| (body.render)(Some(module), &values))
                    .next()
                {
                    return Cow::Owned(text);
                }
                if values
                    .iter()
                    .any(|value| matches!(value, Some(Cow::Owned(_))))
                {
                    return Cow::Owned((body.render)(None, &values).unwrap_or_default());
                }
                Cow::Borrowed(self.text())
            }
        }
    }
}

impl fmt::Debug for Phrase {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Phrase")
            .field("package", &self.sentence.package)
            .field("module", &self.sentence.module)
            .field("sentence", &self.sentence.name)
            .finish()
    }
}

impl From<&Phrase> for Phrase {
    fn from(phrase: &Phrase) -> Self {
        phrase.clone()
    }
}
