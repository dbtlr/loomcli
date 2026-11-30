//! The part of a shell answer computed by the application's named completer.

use loomcli_core::{Context, LogFields};

use super::answer::Offer;
use super::completer::{Completer, CompleterContext};
use super::messages;

pub(super) type Completers = std::collections::HashMap<String, Completer>;

/// Calls the registered handler in this run. An aborted run leaves no warning, even when
/// cancellation and a handler's error arrive together.
pub(super) async fn offers(
    completers: &Completers,
    name: &str,
    lead: &str,
    context: CompleterContext,
    run: &Context,
) -> Option<Vec<Offer>> {
    let completer = completers.get(name)?;
    let signal = &run.signal;
    let result = tokio::select! {
        biased;
        () = signal.cancelled() => return None,
        result = async { completer(context).await } => result,
    };
    if signal.is_cancelled() {
        return None;
    }
    match result {
        Ok(values) => Some(
            values
                .into_iter()
                .filter(|value| !value.value.is_empty())
                .map(|value| Offer {
                    word: format!("{lead}{}", value.value),
                    description: value.description,
                })
                .collect(),
        ),
        Err(error) => {
            run.log.warn(
                messages::COMPLETER_FAILED,
                LogFields::new()
                    .field("completer", name)
                    .error_field("error", &error),
            );
            None
        }
    }
}
