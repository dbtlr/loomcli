//! The span of drawn output each run's live-region hooks observe.

use std::sync::{Arc, Mutex};

use crate::application::declaration::ApplicationDeclaration;
use crate::failures::Error;
use crate::invocation::Outcome;

use super::Out;
use super::emit::locked;

/// A transition in the run's span of live region frames and unfinished terminal output.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum LiveRegionsState {
    /// Before the first frame, unfinished streamed row, or unfinished print line is written.
    Drawn,
    /// After the write that leaves no frame, unfinished row, or unfinished line.
    Closed,
}

/// The output channel shared by a run's live-region hooks.
///
/// Every call in one run receives the same `Arc`, so hooks can use `Arc::ptr_eq` to identify
/// that run.
///
/// A note a hook starts must write only whole lines, each chunk ending with a line break,
/// because an unfinished streamed row opens a span of its own, as in the reference. At `Closed`
/// that span closes with another `Closed` call, and the run never settles.
#[non_exhaustive]
pub struct LiveRegionsHookContext {
    /// The run's output with the same destinations as middleware output. A streamed message
    /// starts at the call. Whole output futures write when polled.
    pub out: Out,
}

pub(crate) type LiveRegionsHook =
    Arc<dyn Fn(LiveRegionsState, &Arc<LiveRegionsHookContext>) -> Outcome + Send + Sync>;

#[derive(Default)]
enum Span {
    #[default]
    Closed,
    Open,
    Finished,
}

pub(crate) struct RunLiveRegions {
    hooks: Vec<LiveRegionsHook>,
    context: Arc<LiveRegionsHookContext>,
    span: Mutex<Span>,
    failure: Mutex<Option<Error>>,
}

impl RunLiveRegions {
    pub(crate) fn new(
        application: &ApplicationDeclaration,
        out: impl FnOnce() -> Out,
    ) -> Option<Arc<Self>> {
        let hooks: Vec<_> = application
            .plugins
            .iter()
            .filter_map(|plugin| plugin.on_live_regions.clone())
            .collect();
        if hooks.is_empty() {
            return None;
        }
        Some(Arc::new(Self {
            hooks,
            context: Arc::new(LiveRegionsHookContext { out: out() }),
            span: Mutex::default(),
            failure: Mutex::default(),
        }))
    }

    pub(super) fn before(&self, holds_frame: bool) {
        if !holds_frame {
            return;
        }
        {
            let mut span = locked(&self.span);
            if !matches!(*span, Span::Closed) {
                return;
            }
            *span = Span::Open;
        }
        self.call(LiveRegionsState::Drawn, true);
    }

    pub(super) fn after(&self, holds_frame: bool) {
        if holds_frame {
            return;
        }
        {
            let mut span = locked(&self.span);
            if !matches!(*span, Span::Open) {
                return;
            }
            *span = Span::Closed;
        }
        self.call(LiveRegionsState::Closed, true);
    }

    pub(super) fn finish(&self) {
        let span = std::mem::replace(&mut *locked(&self.span), Span::Finished);
        if matches!(span, Span::Open) {
            self.call(LiveRegionsState::Closed, false);
        }
    }

    pub(super) fn take_failure(&self) -> Option<Error> {
        locked(&self.failure).take()
    }

    fn call(&self, state: LiveRegionsState, keep_failure: bool) {
        for hook in &self.hooks {
            if let Err(error) = hook(state, &self.context)
                && keep_failure
            {
                locked(&self.failure).get_or_insert(error);
            }
        }
    }
}
