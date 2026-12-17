//! Results: what a Command promises to emit, its named views, and row sources.

use std::any::Any;
use std::marker::PhantomData;
use std::pin::Pin;

use futures_core::Stream;
use serde::Serialize;

use std::sync::{Arc, Mutex};

use crate::commands::declaration::{ResultCall, ResultCallKind, ViewEntry};
use crate::failures::Error;
use crate::plugins::middleware::locked;

use super::{DeclaredRowView, DeclaredView, RowView, View};

/// The result a declaration carries, at the type level: none, one value, or rows.
pub trait ResultKind: Send + Sync + 'static {}

/// No declared result.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoResult;

/// A result of one value of type `V`.
pub struct ValueResult<V>(PhantomData<fn() -> V>);

/// A result of rows of type `R`.
pub struct RowsResult<R>(PhantomData<fn() -> R>);

impl ResultKind for NoResult {}
impl<V: 'static> ResultKind for ValueResult<V> {}
impl<R: 'static> ResultKind for RowsResult<R> {}

type ErasedValue = Box<dyn Any + Send>;
type TransformFn = dyn FnMut(ErasedValue) -> Option<Result<ErasedValue, Error>> + Send;

/// A run's synchronous transform over its result value or each of its rows.
///
/// A clone shares the transform's state. Build a stateful transform in middleware to give
/// each invocation its own state.
#[derive(Clone)]
pub struct ResultTransform {
    transform: Arc<Mutex<TransformFn>>,
    pub(super) json: bool,
}

impl ResultTransform {
    /// Transforms the declared value or row type before the selected view sees it.
    pub fn new<T: Send + 'static>(
        mut transform: impl FnMut(T) -> Result<T, Error> + Send + 'static,
    ) -> Self {
        let erased = move |value: ErasedValue| {
            let value = value.downcast::<T>().ok()?;
            Some(transform(*value).map(|value| Box::new(value) as ErasedValue))
        };
        Self {
            transform: Arc::new(Mutex::new(erased)),
            json: false,
        }
    }

    /// Transforms serialized data for a hook-added view, or the original data for a result
    /// whose value or row type is already `serde_json::Value`.
    pub fn json(
        transform: impl FnMut(serde_json::Value) -> Result<serde_json::Value, Error> + Send + 'static,
    ) -> Self {
        Self {
            json: true,
            ..Self::new(transform)
        }
    }

    /// `None` means the transform takes a different type from the one passed.
    pub(super) fn apply<T: Send + 'static>(&self, value: T) -> Option<Result<T, Error>> {
        match (locked(&self.transform))(Box::new(value))? {
            Ok(value) => value.downcast::<T>().ok().map(|value| Ok(*value)),
            Err(error) => Some(Err(error)),
        }
    }
}

/// The named whole views of a value result. The first view is the default unless
/// [`ResultViews::default_view`] names another, and [`ResultViews::piped_view`] names the view a
/// pipe renders instead.
///
/// A view added with [`ResultViews::view`] is bare: it renders its own function. One added with
/// [`ResultViews::declared`] keeps its identity, so it resolves through the run's overrides, the
/// Application's first, then each plugin's in installation order, then its default, as
/// `out.render` resolves it (ADR-0237).
#[must_use]
pub struct ResultViews<V: ?Sized> {
    pub(crate) views: Vec<(String, WholeEntry<V>)>,
    pub(crate) default: Option<String>,
    pub(crate) piped: Option<String>,
}

impl<V: ?Sized + Serialize + 'static> ResultViews<V> {
    /// No views yet.
    pub fn new() -> Self {
        Self {
            views: Vec::new(),
            default: None,
            piped: None,
        }
    }

    /// Adds a bare view under `name`, which renders its own function: no override reaches it.
    /// A view already under `name` is replaced.
    #[track_caller]
    pub fn view(self, name: &str, view: View<V>) -> Self {
        self.entry(name, WholeEntry::Bare(view))
    }

    /// Adds a declared view under `name`. Where the result renders, it resolves through the run's
    /// overrides as `out.render` resolves it, so an application replaces it with
    /// [`override_view`](crate::override_view) and a plugin with its own overrides, and with none
    /// it renders its default. A view already under `name` is replaced.
    ///
    /// ```
    /// use loomcli_core::{ResultViews, View, ViewContext, view};
    ///
    /// let page = view(
    ///     "@acme/notes/page",
    ///     View::new(|text: &String, _: &ViewContext| format!("{text}\n")),
    /// );
    /// let views = ResultViews::<String>::new().declared("text", page);
    /// # let _ = views;
    /// ```
    #[track_caller]
    pub fn declared(self, name: &str, view: DeclaredView<V>) -> Self {
        self.entry(name, WholeEntry::Declared(view))
    }

    fn entry(mut self, name: &str, view: WholeEntry<V>) -> Self {
        match self.views.iter_mut().find(|(known, _)| known == name) {
            Some(entry) => entry.1 = view,
            None => self.views.push((name.to_owned(), view)),
        }
        self
    }

    /// Names the default view. A name the record does not hold fails where the result renders.
    #[track_caller]
    pub fn default_view(mut self, name: &str) -> Self {
        self.default = Some(name.to_owned());
        self
    }

    /// Names the piped view, which core renders when nothing selects another view and stdout is
    /// not a terminal. It persists through later calls that name none, and until one is named it
    /// is the default. It may name a view a hook adds later, such as the formatter's `json`; a
    /// name no view answers fails where the result renders, off a terminal.
    ///
    /// ```
    /// use loomcli_core::{ResultViews, View};
    ///
    /// let views = ResultViews::<String>::new()
    ///     .view("records", View::new(|text: &String, _| format!("{text}\n")))
    ///     .default_view("records")
    ///     .piped_view("json");
    /// # let _ = views;
    /// ```
    #[track_caller]
    pub fn piped_view(mut self, name: &str) -> Self {
        self.piped = Some(name.to_owned());
        self
    }

    /// The record as one result call of `kind`.
    pub(crate) fn call(self, kind: ResultCallKind) -> ResultCall {
        ResultCall {
            kind,
            entries: self
                .views
                .into_iter()
                .map(|(key, view)| match view {
                    WholeEntry::Bare(view) => ViewEntry {
                        key,
                        media_type: view.media_type.clone(),
                        view: Arc::new(view),
                    },
                    WholeEntry::Declared(view) => ViewEntry {
                        key,
                        media_type: view.view.media_type.clone(),
                        view: Arc::new(view),
                    },
                })
                .collect(),
            default: self.default,
            piped: self.piped,
        }
    }
}

impl<V: ?Sized + Serialize + 'static> Default for ResultViews<V> {
    fn default() -> Self {
        Self::new()
    }
}

/// One whole view of a value result: bare, or declared with the identity overrides reach. The
/// erased entry stores the `View<V>` or the `DeclaredView<V>` itself, and emit tells them apart.
pub(crate) enum WholeEntry<V: ?Sized> {
    Bare(View<V>),
    Declared(DeclaredView<V>),
}

/// A view a rows result names: a whole view over all rows, or a row view, each bare or declared.
/// A declared one keeps its identity, so where the result renders it resolves through the run's
/// overrides as `out.render` resolves it (ADR-0237); a bare one renders its own functions.
#[non_exhaustive]
pub enum RowViewEntry<R> {
    /// A whole view over the collected rows.
    Whole(View<[R]>),
    /// A row view.
    Row(RowView<R>),
    /// A declared whole view over the collected rows.
    DeclaredWhole(DeclaredView<[R]>),
    /// A declared row view.
    DeclaredRow(DeclaredRowView<R>),
}

impl<R> RowViewEntry<R> {
    /// The media type the view declares.
    fn media_type(&self) -> Option<String> {
        match self {
            RowViewEntry::Whole(view) => view.media_type.clone(),
            RowViewEntry::Row(view) => view.media_type.clone(),
            RowViewEntry::DeclaredWhole(view) => view.view.media_type.clone(),
            RowViewEntry::DeclaredRow(view) => view.view.media_type.clone(),
        }
    }
}

impl<R> From<View<[R]>> for RowViewEntry<R> {
    fn from(view: View<[R]>) -> Self {
        RowViewEntry::Whole(view)
    }
}

impl<R> From<RowView<R>> for RowViewEntry<R> {
    fn from(view: RowView<R>) -> Self {
        RowViewEntry::Row(view)
    }
}

impl<R> From<DeclaredView<[R]>> for RowViewEntry<R> {
    fn from(view: DeclaredView<[R]>) -> Self {
        RowViewEntry::DeclaredWhole(view)
    }
}

impl<R> From<DeclaredRowView<R>> for RowViewEntry<R> {
    fn from(view: DeclaredRowView<R>) -> Self {
        RowViewEntry::DeclaredRow(view)
    }
}

/// The named views of a rows result.
#[must_use]
pub struct RowViews<R> {
    pub(crate) views: Vec<(String, RowViewEntry<R>)>,
    pub(crate) default: Option<String>,
    pub(crate) piped: Option<String>,
}

impl<R: Serialize + 'static> RowViews<R> {
    /// No views yet.
    pub fn new() -> Self {
        Self {
            views: Vec::new(),
            default: None,
            piped: None,
        }
    }

    /// Adds a view under `name`: a whole view or a row view, bare or declared. A declared one
    /// resolves through the run's overrides where the result renders (ADR-0237).
    #[track_caller]
    pub fn view(mut self, name: &str, view: impl Into<RowViewEntry<R>>) -> Self {
        let view = view.into();
        match self.views.iter_mut().find(|(known, _)| known == name) {
            Some(entry) => entry.1 = view,
            None => self.views.push((name.to_owned(), view)),
        }
        self
    }

    /// Names the default view.
    #[track_caller]
    pub fn default_view(mut self, name: &str) -> Self {
        self.default = Some(name.to_owned());
        self
    }

    /// Names the piped view, which core renders when nothing selects another view and stdout is
    /// not a terminal, as [`ResultViews::piped_view`] does.
    #[track_caller]
    pub fn piped_view(mut self, name: &str) -> Self {
        self.piped = Some(name.to_owned());
        self
    }

    /// The record as one result call of `kind`.
    pub(crate) fn call(self, kind: ResultCallKind) -> ResultCall {
        ResultCall {
            kind,
            entries: self
                .views
                .into_iter()
                .map(|(key, view)| ViewEntry {
                    key,
                    media_type: view.media_type(),
                    view: Arc::new(view),
                })
                .collect(),
            default: self.default,
            piped: self.piped,
        }
    }
}

impl<R: Serialize + 'static> Default for RowViews<R> {
    fn default() -> Self {
        Self::new()
    }
}

/// A result view with its data type erased, which a lifecycle hook adds to any Command's result:
/// it renders the result as JSON data, so it serves every result type.
#[derive(Clone)]
#[non_exhaustive]
pub enum ResultView {
    /// A whole view over the result's JSON data.
    Whole(View<serde_json::Value>),
    /// A row view over each row's JSON data.
    Row(RowView<serde_json::Value>),
}

impl ResultView {
    /// The media type the view declares.
    pub(crate) fn media_type(&self) -> Option<String> {
        match self {
            ResultView::Whole(view) => view.media_type.clone(),
            ResultView::Row(view) => view.media_type.clone(),
        }
    }
}

impl From<View<serde_json::Value>> for ResultView {
    fn from(view: View<serde_json::Value>) -> Self {
        ResultView::Whole(view)
    }
}

impl From<RowView<serde_json::Value>> for ResultView {
    fn from(view: RowView<serde_json::Value>) -> Self {
        ResultView::Row(view)
    }
}

/// The rows an action emits or renders through a row view, the reference's `Iterable<Row>` or
/// `AsyncIterable<Row>`: any iterator of rows, a `Vec` included, which converts through `From`; an
/// iterator of `Result` rows through [`RowSource::try_iter`]; or a [`Stream`] of `Result` rows
/// through [`RowSource::stream`]. An `Err` item stops the sequence and fails the action, which
/// takes the incomplete-result path when rows were already written.
pub enum RowSource<R> {
    /// Rows from an iterator.
    Iter(Box<dyn Iterator<Item = R> + Send>),
    /// Rows from a stream; an `Err` item stops the sequence and fails the action.
    Stream(Pin<Box<dyn Stream<Item = Result<R, Error>> + Send>>),
}

impl<R: Send + 'static> RowSource<R> {
    /// Rows from any iterator that cannot fail, such as `notes.into_iter().filter(…)`. The same
    /// as the `From` conversion `out.results(rows)` makes.
    pub fn iter<I>(rows: I) -> Self
    where
        I: IntoIterator<Item = R>,
        I::IntoIter: Send + 'static,
    {
        RowSource::Iter(Box::new(rows.into_iter()))
    }

    /// Rows from an iterator whose items may fail, such as lines read one by one: an `Err` item
    /// stops the sequence and fails the action, as a throwing iterator does in the reference.
    pub fn try_iter<I>(rows: I) -> Self
    where
        I: IntoIterator<Item = Result<R, Error>>,
        I::IntoIter: Send + 'static,
    {
        RowSource::stream(TryIter(Box::new(rows.into_iter())))
    }

    /// Rows from a stream, read as the sequence asks for them. [`Stream`] is re-exported from this
    /// crate, so a streaming author needs no other dependency.
    pub fn stream(stream: impl Stream<Item = Result<R, Error>> + Send + 'static) -> Self {
        RowSource::Stream(Box::pin(stream))
    }
}

impl<R: Send + 'static, I> From<I> for RowSource<R>
where
    I: IntoIterator<Item = R>,
    I::IntoIter: Send + 'static,
{
    fn from(rows: I) -> Self {
        RowSource::iter(rows)
    }
}

/// An iterator of `Result` rows read as a stream, each item ready when it is asked for.
struct TryIter<R>(Box<dyn Iterator<Item = Result<R, Error>> + Send>);

impl<R> Stream for TryIter<R> {
    type Item = Result<R, Error>;

    fn poll_next(
        self: Pin<&mut Self>,
        _context: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        std::task::Poll::Ready(self.get_mut().0.next())
    }
}
