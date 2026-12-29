//! Loom CLI core: declare one command graph and serve people, agents, and automation from it.
//!
//! An author declares an [`Application`] and its [`Command`]s with fluent builders, carries typed
//! inputs with `#[derive(Inputs)]`, and installs [`Plugin`]s in one ordered list. Core parses an
//! invocation, resolves its inputs, runs the middleware chain and the action, renders output through
//! one view registry, and reports failures by class. The behavioral contract is the TypeScript
//! reference Loom CLI; [`derive@Inputs`] states the typed-input attribute grammar.
//!
//! The crate root re-exports every public name, as the reference's one barrel does. The modules
//! group them by concept.

extern crate self as loomcli_core;

pub mod application;
pub mod commands;
pub mod diagnostics;
pub mod failures;
pub mod host;
pub mod inputs;
pub mod inspection;
pub mod invocation;
pub mod localization;
pub mod marks;
pub(crate) mod messages;
pub mod output;
pub mod plugins;
pub mod shipping;
pub mod signals;
pub mod style;
pub mod support;

message_registry!("loomcli-core", {
    common => messages,
    commands => commands::messages,
    failures => failures::messages,
    host => host::messages,
    inputs => inputs::messages,
    invocation => invocation::messages,
    output => output::messages,
    plugins => plugins::messages,
    signals => signals::messages,
});

#[doc(hidden)]
pub mod __private;

/// The asynchronous sequence [`RowSource::stream`] and [`StreamedMessage::new`] read, re-exported
/// so an author can name it without depending on `futures-core`.
pub use futures_core::Stream;
pub use localization::{
    MessageText, Phrase, Phrasebook, PhrasebookModule, PhrasedData, TextPhrases, localized_text,
};
pub use loomcli_derive::{Failure, Inputs, message_registry, messages};

pub use application::{Application, GroupApplication, RunOptions};
pub use commands::{
    AnyCommand, CarriesResult, Command, Configuring, Done, Fresh, Group, GroupCommand, NoResultYet,
    Open, OptionSet, Passthrough, State, TakesGlobals,
};
pub use diagnostics::{
    DiagnosticParts, DiagnosticRule, Finding, Literal, diagnostic_rule, is_rule_identity,
};
pub use failures::{AttachedValueRefusal, MissingValueForm};
pub use failures::{
    DeclarationError, EX_CANTCREAT, EX_CONFIG, EX_DATAERR, EX_IOERR, EX_NOHOST, EX_NOINPUT,
    EX_NOPERM, EX_NOUSER, EX_OSERR, EX_OSFILE, EX_PROTOCOL, EX_SOFTWARE, EX_TEMPFAIL,
    EX_UNAVAILABLE, EX_USAGE, Error, ExitCode, Failure, FailureClass, FailureEncoder,
    FailureEncoding, FailureExitCode, FailureFacts, FailureForm, FailureKey, FailureView,
    FailureViewContext, FatalError, InputError, InternalError, LoomError, MisplacedOptionError,
    MissingValueError, NonCallableCommandError, RepeatedOptionError, ResultError, ResultFault,
    TerminalUnavailableError, Translation, UnexpectedArgumentError, UnexpectedValueError,
    UnknownCommandError, UnknownOptionError, UsageError, WorkingDirectoryError, encode_failure,
    failure, is_failure_code, translate,
};
pub use host::{
    Child, ChildExit, ChildOutput, ChildProcess, ChildStdin, ChildStream, DetachedSpawnOptions,
    Env, Host, HostTerminal, InputStream, InputTerminal, InterruptKeys, InterruptRaised,
    InterruptSignal, KillSignal, Libc, NativeEnv, OutputStream, OutputTerminal, ProcessFields,
    ProcessHandle, ProcessSignal, ProcessTerminal, ReadSource, SignalEvent, SignalListener,
    SignalSource, SpawnOptions, SpawnRequest, process_handle, raise_interrupt_keys, resolve_locale,
    resolve_time_zone,
};
pub use inputs::{
    Arg, ArgumentDecl, BooleanOpt, Content, ContentArg, ContentKind, ContentOpt, CountOpt,
    Declarations, DefaultValue, EditGlobals, EditOptions, FromInputValue, GlobalInputs,
    GlobalOptionDecl, GroupMembers, InputIdentity, InputKind, InputProblem, InputSubject,
    InputValues, Inputs, IntoInputValue, IsType, Issue, NoInputs, OmissionValidator, Opt,
    OptionDecl, OptionEdit, OptionEditor, OptionEdits, OptionFix, OptionSetInputs, PathSegment,
    PluginEdits, Polarity, Required, Stdin, StringArg, StringOpt, SuppliedInputs, SuppliedValue,
    ValidationContext, ValidationFacts, ValidationPhase, Validator, ValueLink, assert_string_input,
    assert_validator_output, issue_path, missing_input_error, question_validation_context,
    validate_linked_value, validation_context,
};
pub use inspection::{
    ArgumentNode, BooleanOptionNode, CommandGraph, CommandNode, ConfigurationNode,
    ContentOptionNode, ContentType, CountOptionNode, DeclaredDefault, InputSchema, OptionGroup,
    OptionGroupKind, OptionNode, PassthroughNode, ResultKindName, ResultNode, StdinNode,
    StringOptionNode, TypedInputs, WordPosition, locate, locate_os, reported_spelling,
};
pub use inspection::{JSON_SCHEMA_DIALECT, with_schema_dialect};
pub use invocation::{
    Context, IntoOutcome, InvocationOutcome, InvocationValues, InvokeFailure, InvokeOptions,
    InvokedBy, Outcome,
};
pub use marks::{Background, RequiredWhen};
pub use output::{
    AnyDeclaredView, Declare, DeclaredRowView, DeclaredView, EndState, IncompleteResult,
    IntoRendered, LiveRegionsHookContext, LiveRegionsState, Log, LogApplication, LogDefect,
    LogDestination, LogEvent, LogFields, LogLevel, LogLine, LogLineField, LogLineLevel, Message,
    MessageArguments, NoResult, Out, OverrideKey, ProgressEvent, ProgressReport, ProgressState,
    Region, RegionCloser, RegionOptions, Render, ResultKind, ResultTransform, ResultView,
    ResultViews, RowSource, RowView, RowViewEntry, RowViews, RowsResult, StreamedMessage,
    ValueResult, View, ViewContext, ViewContribution, ViewOverride, WholeView, incomplete_result,
    lanes, log_line, override_view, view,
};
pub use plugins::{
    Activation, AnyExtension, AnyPlugin, AnyProvider, ArgumentTarget, AttachedCommand,
    AttachedViews, ChainOutcome, Collect, Collecting, CommandTarget, ConfigurationSource,
    EditablePlugin, EnvironmentAdditions, EnvironmentContext, Ephemeral, Extension,
    ExtensionCarrier, ExtensionTarget, ExtensionValue, FailureHookContext, Hints, IntoHints,
    Lifetime, LocalOptions, MiddlewareContext, Next, NoLocals, NoOptions, OptionClaim,
    OptionTarget, OwnOptions, Persistent, PersistentProvider, Plugin, PluginShape, Provider,
    ProviderContext, Request, Single, SourceAnswer, SourceContext, SourceValue, Spellings,
    UnknownCommand, UnknownOption, WithOptions, read_extension,
};
pub use shipping::{
    ApplicationDirectory, Build, CargoPackage, DirectoryFacts, DirectoryLookup, Installation,
    Release, ReleaseFacts, application_directory, package_manager_installation,
};
pub use signals::{
    CancellationReason, CancellationSource, EndingSignal, Registration, RunSignal, ShutdownCause,
    ShutdownEvent, on_resume, on_shutdown, on_suspend,
};
pub use style::{
    AdaptiveStyle, Alignment, BackgroundPolicy, ColorChoice, ContextualStyle, Glyph, Palette,
    RenderingPolicy, Style, StyleError, Switch, TerminalControls, Theme, ThemeMapping, ThemeValue,
    adaptive, escape, nowrap, pad, style, width,
};
pub use support::{
    BoxFuture, IntoList, escape_control_characters, is_declared_name, is_portable_name,
    is_prose_line, split_lines,
};
