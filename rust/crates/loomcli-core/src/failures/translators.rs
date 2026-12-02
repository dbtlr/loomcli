//! Translators and failure encoders.

use std::sync::Arc;

use crate::output::IntoRendered;

use super::{Error, Failure, FailureForm};

/// The erased translator a [`Translation`] holds: it borrows a shared error and answers the failure
/// to report, or `None`.
type ErasedTranslator = dyn Fn(&Error) -> Option<Error> + Send + Sync;

/// A translation: a foreign error type paired with the function that turns it into a failure.
/// `translate` builds it; an Application or a plugin lists it under `translators`.
#[derive(Clone)]
pub struct Translation {
    /// Answers a shared foreign error of the translation's type with the failure to report, or
    /// `None` to pass it on.
    pub(crate) translate: Arc<ErasedTranslator>,
}

impl Translation {
    /// Offers the shared `error` to this translation: the failure it returns, or `None`.
    pub(crate) fn offer(&self, error: &Error) -> Option<Error> {
        (self.translate)(error)
    }
}

/// Offers a foreign error to each translation in order, the application's first and then each
/// plugin's in installation order, and returns the first failure one returns, or the error itself
/// when none answers. A failure is never offered.
///
/// The error is shared once, before its first offer, so every translator borrows one error and
/// may keep a handle on it as its failure's cause. An error that no translator answers comes back
/// as that handle, which reads as the original.
pub(crate) fn translated<'a>(
    error: Error,
    translations: impl IntoIterator<Item = &'a Translation>,
) -> Error {
    if error.failure().is_some() {
        return error;
    }
    let shared = Error::shared(error.into_shared());
    translations
        .into_iter()
        .find_map(|translation| translation.offer(&shared))
        .unwrap_or(shared)
}

/// Pairs the foreign error type `E` with a translator. The translator borrows the error, receives
/// a handle on it, and returns a failure, or `None` to pass the error on to the next translation.
///
/// The handle is an [`Error`] that reads as the original. A translator that keeps it as its
/// failure's cause passes it to a cause setter, such as `FatalError::with_cause(message, cause)`;
/// one that drops it leaves its failure with no cause, because core sets none.
///
/// A translation matches a foreign error whose type is exactly `E`. Translators run synchronously,
/// the application's first, then each plugin's in installation order; the first failure wins.
pub fn translate<E, F, T>(translator: T) -> Translation
where
    E: std::error::Error + Send + Sync + 'static,
    F: Failure,
    T: Fn(&E, Error) -> Option<F> + Send + Sync + 'static,
{
    Translation {
        translate: Arc::new(move |error: &Error| {
            let foreign = error.foreign()?.downcast_ref::<E>()?;
            // `translated` shares the error before its first offer, so the handle is there.
            let cause = error.handle()?;
            translator(foreign, cause).map(Error::from_failure)
        }),
    }
}

/// A function that encodes a failure form for a machine reader, such as one JSON line; an `Err` is
/// the encoder's failure.
pub type FailureEncoder = Arc<dyn Fn(&FailureForm) -> Result<String, Error> + Send + Sync>;

/// A failure encoder registered for one media type. A plugin lists it under `failure_encoders`.
#[derive(Clone)]
pub struct FailureEncoding {
    pub(crate) media_type: String,
    pub(crate) encoder: FailureEncoder,
}

/// Registers `encoder` for `media_type`: when the selected result view declares that media type,
/// core writes the encoded form to stderr in place of the failure view. The encoder returns the
/// text or a `Result` of it; one that fails is `broken-failure-encoder`, after core wrote the
/// failure's default text through the plain fallback path.
pub fn encode_failure<T: IntoRendered>(
    media_type: impl Into<String>,
    encoder: impl Fn(&FailureForm) -> T + Send + Sync + 'static,
) -> FailureEncoding {
    FailureEncoding {
        media_type: media_type.into(),
        encoder: Arc::new(move |form| encoder(form).into_rendered()),
    }
}

impl FailureEncoding {
    /// The media type this encoding answers.
    #[must_use]
    pub fn media_type(&self) -> &str {
        &self.media_type
    }

    /// Encodes one form: the text to write, or the encoder's failure.
    pub(crate) fn encode(&self, form: &FailureForm) -> Result<String, Error> {
        (self.encoder)(form)
    }
}
