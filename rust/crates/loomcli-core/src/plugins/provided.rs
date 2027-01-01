//! The provided values of one run: building what the routed Command opted in to at the dispatch
//! boundary, one value at a time and dependencies first, and closing each value when its lifetime
//! ends, in reverse build order.
//!
//! This is the reference's `RunValues` and `PersistentValues`. A run builds and closes its own
//! ephemeral values; the persistent values belong to its outermost run, which closes them after its
//! own ephemeral ones. Each persistent build runs on its own task, and every run that needs the
//! value while it builds receives its value or its failure.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use tokio::sync::watch;
use tokio::task::{AbortHandle, JoinHandle};

use crate::__private::{RawValue, RunState};
use crate::commands::declaration::OptionInput;
use crate::diagnostics::{DiagnosticParts, rules};
use crate::failures::wording::quoted;
use crate::failures::{DeclarationError, Error};
use crate::host::Host;
use crate::inputs::InputValues;
use crate::inspection::CommandGraph;
use crate::invocation::InvokedBy;
use crate::output::emit::Channel;
use crate::output::{Log, LogFields, Out};
use crate::signals::{CancellationSource, RunSignal};

use super::messages;
use super::own::Reader;
use super::provider::{ErasedOpen, ErasedValue, ProvidedValues, ProviderKey};
use super::{AnyProvider, ProviderContext};

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What an opener of one run reads: that run's validated global options, host, graph, signal, and
/// output, and how it received its inputs. A persistent opener reads its outermost run's.
#[derive(Clone)]
pub(crate) struct OpenerScope {
    pub(crate) options: InputValues,
    pub(crate) host: Arc<Host>,
    pub(crate) graph: Arc<CommandGraph>,
    pub(crate) signal: RunSignal,
    pub(crate) invoked_by: InvokedBy,
    pub(crate) run: Arc<RunState>,
}

impl OpenerScope {
    /// The context the opener of `needed` receives, with the values of the providers its `uses`
    /// lists, and the options under the names of the plugin it states. When it states none and
    /// `contributor`, the plugin whose Command reached it, has a renamed or removed global option, a
    /// read of the released name is a fault.
    fn context(
        &self,
        needed: &AnyProvider,
        provided: ProvidedValues,
        contributor: Option<&str>,
    ) -> ProviderContext {
        let reader = needed
            .inner
            .plugin
            .clone()
            .map_or(Reader::Application, Reader::Plugin);
        let application = &self.graph.link.application;
        let mut options = reader.values(self.options.clone(), application.readable_globals());
        if let (Reader::Application, Some(plugin)) = (&reader, contributor) {
            for option in application
                .readable_globals()
                .filter(|option| option.owned_by(plugin) && option.name != option.declared)
            {
                let fault = Arc::new(released_name(&needed.inner.name, option, plugin));
                options = options.with_raw_option(&option.declared, RawValue::Fault(fault));
            }
        }
        ProviderContext {
            options,
            reader,
            host: Arc::clone(&self.host),
            out: Out {
                run: Arc::clone(&self.run),
                channel: Arc::new(Channel::plain()),
                _result: std::marker::PhantomData,
            },
            style: crate::style::style(),
            graph: Arc::clone(&self.graph),
            log: self.log(),
            signal: self.signal.clone(),
            invoked_by: self.invoked_by,
            run: Arc::clone(&self.run),
            provided: Arc::new(provided),
        }
    }

    /// The log that names no plugin.
    fn log(&self) -> Log {
        self.run.log.bind(None)
    }
}

/// The fault of a read of the name an application released from `option`, by a provider that does
/// not state the option's plugin.
fn released_name(provider: &str, option: &OptionInput, plugin: &str) -> Error {
    let change = if option.removed.is_some() {
        format!("removed from plugin {}", quoted(plugin))
    } else {
        format!(
            "renamed {} for plugin {}",
            quoted(&option.name),
            quoted(plugin)
        )
    };
    DeclarationError::new(
        rules::PROVIDER_PLUGIN,
        DiagnosticParts::new(format!(
            "Provider {} reads option {}, which this application {change}.",
            quoted(provider),
            quoted(&option.declared),
        ))
        .correction(format!(
            "Call .plugin({}) on the provider, so it reads the plugin's options by the names the plugin declares.",
            quoted(plugin)
        )),
    )
    .into()
}

/// One value core built, with the provider that closes it.
struct Built {
    provider: AnyProvider,
    value: ErasedValue,
}

/// How one run's build ended: the values it built, by identity, or a cancellation that stopped it,
/// with the error an opener returned after the signal was cancelled.
pub(crate) enum BuildOutcome {
    Built(Vec<(ProviderKey, ErasedValue)>),
    Cancelled(Option<Error>),
}

/// How one run's attempt to obtain a value ended without one: the opener's error, or the shared
/// build was aborted because its outermost run was dropped.
enum Ended {
    Failed(Error),
    Aborted,
}

/// How one persistent build ended, which every run waiting on it receives once.
#[derive(Clone)]
enum Ending {
    Value(ErasedValue),
    Failed(Arc<Error>),
    Panicked,
    Aborted,
}

/// What a waiting run holds: the channel of the one build it subscribed to.
type EndingReceiver = watch::Receiver<Option<Ending>>;

/// One persistent provider's slot. A provider with no slot has no build in flight and no value:
/// none started, the last one did not return a value, or the close cleared the slots.
enum Slot {
    /// A build in flight, identified by `build`, with its channel and its task.
    Building {
        build: u64,
        ending: EndingReceiver,
        task: JoinHandle<()>,
    },
    /// The value a build returned.
    Built(ErasedValue),
}

/// The slots and the built values, under one lock that no `await` holds.
#[derive(Default)]
struct Slots {
    /// The identity the next build takes, so a build updates only the slot that still holds it.
    next_build: u64,
    slots: Vec<(ProviderKey, Slot)>,
    /// The values in the order their builds completed.
    built: Vec<Built>,
}

impl Slots {
    fn slot(&self, key: &ProviderKey) -> Option<&Slot> {
        self.slots
            .iter()
            .find(|(held, _)| held == key)
            .map(|(_, slot)| slot)
    }

    /// Whether the slot of `key` still holds the build `build`.
    fn holds(&self, key: &ProviderKey, build: u64) -> bool {
        matches!(self.slot(key), Some(Slot::Building { build: held, .. }) if *held == build)
    }

    fn remove(&mut self, key: &ProviderKey) {
        self.slots.retain(|(held, _)| held != key);
    }

    fn set(&mut self, key: ProviderKey, slot: Slot) {
        self.remove(&key);
        self.slots.push((key, slot));
    }
}

/// The persistent values of one outermost run, which every run inside it shares. Each provider's
/// build in flight is shared with every run that needs the value meanwhile, its failure included,
/// as the reference's one promise per build is; a run that needs the value after a build that did
/// not return one builds again.
pub(crate) struct PersistentValues {
    slots: Arc<Mutex<Slots>>,
    /// The outermost run's opener scope, which every persistent opener reads.
    scope: OpenerScope,
}

impl PersistentValues {
    pub(crate) fn new(scope: OpenerScope) -> Self {
        Self {
            slots: Arc::default(),
            scope,
        }
    }

    /// The value of one persistent provider: the value a build returned, else the ending of the
    /// build in flight, else the ending of a build this run starts. A run's own cancellation does
    /// not end its wait, and dropping it leaves the build running for the other runs.
    async fn obtain(
        &self,
        needed: &AnyProvider,
        open: ErasedOpen,
        provided: ProvidedValues,
        contributor: Option<&str>,
    ) -> Result<ErasedValue, Ended> {
        let key = needed.key();
        let mut ending = {
            let mut slots = locked(&self.slots);
            match slots.slot(&key) {
                Some(Slot::Built(value)) => return Ok(Arc::clone(value)),
                Some(Slot::Building { ending, .. }) => ending.clone(),
                None => self.start(&mut slots, needed, open, provided, contributor),
            }
        };
        // A channel that closes without an ending is a build whose task went without its guard
        // sending, which only an aborted task does.
        let settled = ending
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|seen| (*seen).clone());
        match settled.unwrap_or(Ending::Aborted) {
            Ending::Value(value) => Ok(value),
            Ending::Failed(error) => Err(Ended::Failed(Error::shared(error))),
            Ending::Aborted => Err(Ended::Aborted),
            Ending::Panicked => panic!("{}", build_panicked(&needed.inner.name)),
        }
    }

    /// Starts the build of `needed` on its own task and marks its slot `Building`, under the lock
    /// the caller holds, and returns the build's channel.
    fn start(
        &self,
        slots: &mut Slots,
        needed: &AnyProvider,
        open: ErasedOpen,
        provided: ProvidedValues,
        contributor: Option<&str>,
    ) -> EndingReceiver {
        let build = slots.next_build;
        slots.next_build += 1;
        let (sender, receiver) = watch::channel(None);
        // The guard exists before the spawn and moves into the task, so a task dropped before its
        // first poll still sends its ending and clears its slot.
        let guard = BuildGuard {
            slots: Arc::clone(&self.slots),
            key: needed.key(),
            build,
            sender: Some(sender),
        };
        let context = self.scope.context(needed, provided, contributor);
        let provider = needed.clone();
        let task = tokio::spawn(async move {
            let guard = guard;
            let outcome = open(context).await;
            guard.settle(provider, outcome);
        });
        slots.set(
            needed.key(),
            Slot::Building {
                build,
                ending: receiver.clone(),
                task,
            },
        );
        receiver
    }

    /// Aborts every build in flight, for an outermost run dropped before its close finished.
    fn abort_builds(&self) {
        let tasks: Vec<AbortHandle> = locked(&self.slots)
            .slots
            .iter()
            .filter_map(|(_, slot)| match slot {
                Slot::Building { task, .. } => Some(task.abort_handle()),
                Slot::Built(_) => None,
            })
            .collect();
        // Outside the lock, because an aborted task's guard takes it.
        for task in tasks {
            task.abort();
        }
    }

    /// Closes every persistent value once each build in flight when the close starts has settled,
    /// latest completed first.
    async fn close(&self, log: &Log, fails: bool) -> Option<Error> {
        let in_flight: Vec<EndingReceiver> = locked(&self.slots)
            .slots
            .iter()
            .filter_map(|(_, slot)| match slot {
                Slot::Building { ending, .. } => Some(ending.clone()),
                Slot::Built(_) => None,
            })
            .collect();
        for mut ending in in_flight {
            // Any ending settles a build, and so does a channel that closed without one.
            let _ = ending.wait_for(Option::is_some).await;
        }
        let built = {
            let mut slots = locked(&self.slots);
            slots.slots.clear();
            std::mem::take(&mut slots.built)
        };
        close_values(built, log, fails).await
    }
}

/// The panic of a run that waited on a persistent build whose opener panicked; the panic hook
/// already reported the opener's own panic. A panic is the author's report of a broken invariant,
/// not an operator message, so it stays beside the code that raises it and is not localized.
fn build_panicked(name: &str) -> String {
    format!(
        "The opener of persistent provider {} panicked, so the run that waited on its build cannot continue.",
        quoted(name)
    )
}

/// The ending of one build's task. It settles the slot and sends the build's outcome once, or, when
/// the task goes without settling, sends `Panicked` during an unwind and `Aborted` otherwise.
struct BuildGuard {
    slots: Arc<Mutex<Slots>>,
    key: ProviderKey,
    build: u64,
    sender: Option<watch::Sender<Option<Ending>>>,
}

impl BuildGuard {
    /// Updates the slot first, while it still holds this build, and then sends the outcome: the
    /// value, which joins `built` in completion order, or the shared failure, which clears the
    /// slot so a later run builds again.
    fn settle(mut self, provider: AnyProvider, outcome: Result<ErasedValue, Error>) {
        let ending = {
            let mut slots = locked(&self.slots);
            let ours = slots.holds(&self.key, self.build);
            match outcome {
                Ok(value) => {
                    if ours {
                        slots.set(self.key.clone(), Slot::Built(Arc::clone(&value)));
                        slots.built.push(Built {
                            provider,
                            value: Arc::clone(&value),
                        });
                    }
                    Ending::Value(value)
                }
                Err(error) => {
                    if ours {
                        slots.remove(&self.key);
                    }
                    Ending::Failed(error.into_shared())
                }
            }
        };
        if let Some(sender) = self.sender.take() {
            sender.send_replace(Some(ending));
        }
    }
}

impl Drop for BuildGuard {
    fn drop(&mut self) {
        let Some(sender) = self.sender.take() else {
            return;
        };
        let ending = if std::thread::panicking() {
            Ending::Panicked
        } else {
            Ending::Aborted
        };
        {
            let mut slots = locked(&self.slots);
            if slots.holds(&self.key, self.build) {
                slots.remove(&self.key);
            }
        }
        sender.send_replace(Some(ending));
    }
}

/// The values of one run: the ephemeral values it builds and closes, and the persistent values of
/// its outermost run, which it builds into and closes only when it is the outermost run.
pub(crate) struct RunValues {
    scope: OpenerScope,
    /// The plugin that contributed the routed Command.
    contributor: Option<Arc<str>>,
    ephemeral: Mutex<Vec<Built>>,
    persistent: Arc<PersistentValues>,
    outermost: bool,
    /// The openers a test substituted, each keyed by the provider it replaces.
    substitutes: Arc<[AnyProvider]>,
    /// Whether the outermost run's close finished, after which dropping it aborts nothing.
    closed: AtomicBool,
}

impl RunValues {
    pub(crate) fn new(
        scope: OpenerScope,
        contributor: Option<Arc<str>>,
        persistent: Arc<PersistentValues>,
        outermost: bool,
        substitutes: Arc<[AnyProvider]>,
    ) -> Self {
        Self {
            scope,
            contributor,
            ephemeral: Mutex::new(Vec::new()),
            persistent,
            outermost,
            substitutes,
            closed: AtomicBool::new(false),
        }
    }

    /// Builds what `uses` reaches, one value at a time, dependencies first, reusing each persistent
    /// value the outermost run already holds or is building. When the run's signal is cancelled,
    /// the opener in flight settles and nothing further is built. An opener's `Err` on a live run
    /// is returned; the caller closes what was built. A shared build that was aborted, because its
    /// outermost run was dropped, cancels this run as its caller would, so it resolves cancelled
    /// with the caller's code rather than as a run that completed without its action.
    pub(crate) async fn build(&self, uses: &[AnyProvider]) -> Result<BuildOutcome, Error> {
        let signal = &self.scope.signal;
        let mut values: Vec<(ProviderKey, ErasedValue)> = Vec::new();
        for needed in build_order(uses) {
            if signal.is_cancelled() {
                return Ok(BuildOutcome::Cancelled(None));
            }
            match self.open(&needed, &values).await {
                Ok(value) => values.push((needed.key(), value)),
                Err(Ended::Aborted) => {
                    signal.abort(CancellationSource::Caller, None);
                    return Ok(BuildOutcome::Cancelled(None));
                }
                Err(Ended::Failed(error)) if signal.is_cancelled() => {
                    return Ok(BuildOutcome::Cancelled(Some(error)));
                }
                Err(Ended::Failed(error)) => return Err(error),
            }
        }
        if signal.is_cancelled() {
            return Ok(BuildOutcome::Cancelled(None));
        }
        Ok(BuildOutcome::Built(values))
    }

    /// Closes the run's ephemeral values, then, on the outermost run, its persistent ones, each in
    /// reverse build order. `fails` holds when the run had otherwise succeeded, so the first close
    /// that fails is the run's failure; every other is an `error` log event.
    pub(crate) async fn close(&self, fails: bool) -> Option<Error> {
        let log = self.scope.log();
        let ephemeral = std::mem::take(&mut *locked(&self.ephemeral));
        let first = close_values(ephemeral, &log, fails).await;
        if !self.outermost {
            return first;
        }
        let persistent = self.persistent.close(&log, fails && first.is_none()).await;
        self.closed.store(true, Ordering::SeqCst);
        first.or(persistent)
    }

    /// Builds one value with the opener a test substituted for it, else its own.
    async fn open(
        &self,
        needed: &AnyProvider,
        built: &[(ProviderKey, ErasedValue)],
    ) -> Result<ErasedValue, Ended> {
        let key = needed.key();
        let open = self
            .substitutes
            .iter()
            .find(|substitute| substitute.key() == key)
            .map_or_else(
                || Arc::clone(&needed.inner.open),
                |substitute| Arc::clone(&substitute.inner.open),
            );
        let provided = ProvidedValues::of(
            &needed.inner.uses,
            built,
            format!("Provider {}", quoted(&needed.inner.name)),
        );
        let contributor = self.contributor.as_deref();
        if needed.inner.persistent {
            return self
                .persistent
                .obtain(needed, open, provided, contributor)
                .await;
        }
        let value = open(self.scope.context(needed, provided, contributor))
            .await
            .map_err(Ended::Failed)?;
        locked(&self.ephemeral).push(Built {
            provider: needed.clone(),
            value: Arc::clone(&value),
        });
        Ok(value)
    }
}

impl Drop for RunValues {
    /// An outermost run dropped before its close finished, as an embedder's timeout drops it,
    /// aborts its persistent builds in flight, so no opener outlives the run that owns it.
    fn drop(&mut self) {
        if self.outermost && !self.closed.load(Ordering::SeqCst) {
            self.persistent.abort_builds();
        }
    }
}

/// Every provider `uses` reaches, each after the providers it uses, in the order each list names
/// them; one provider reached twice appears once.
fn build_order(uses: &[AnyProvider]) -> Vec<AnyProvider> {
    fn visit(reached: &AnyProvider, order: &mut Vec<AnyProvider>, seen: &mut Vec<ProviderKey>) {
        let key = reached.key();
        if seen.contains(&key) {
            return;
        }
        seen.push(key);
        for used in &reached.inner.uses {
            visit(used, order, seen);
        }
        order.push(reached.clone());
    }
    let mut order = Vec::new();
    let mut seen = Vec::new();
    for listed in uses {
        visit(listed, &mut order, &mut seen);
    }
    order
}

/// Closes `built` latest first, awaiting each close before the next. When `fails` holds, the first
/// close that fails is returned; every other failing close is an `error` log event naming its
/// provider.
async fn close_values(built: Vec<Built>, log: &Log, fails: bool) -> Option<Error> {
    let mut first: Option<Error> = None;
    for entry in built.into_iter().rev() {
        let Some(close) = &entry.provider.inner.close else {
            continue;
        };
        let Err(error) = close(entry.value).await else {
            continue;
        };
        if fails && first.is_none() {
            first = Some(error);
        } else {
            log.error(
                messages::PROVIDER_CLOSE_FAILED,
                LogFields::new()
                    .error_field("error", &error)
                    .field("provider", &*entry.provider.inner.name),
            );
        }
    }
    first
}
