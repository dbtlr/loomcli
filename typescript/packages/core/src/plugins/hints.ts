import type { Writable } from 'node:stream';

import type { BuiltGraph } from '../commands/build.js';
import { developerPlainText, developerText } from '../diagnostics/developer.js';
import type { DeveloperScene } from '../diagnostics/developer.js';
import { brokenDestination, brokenFailureView, viewCorrection } from '../diagnostics/rules.js';
import { callEncoder, encoderDefect } from '../failures/encoders.js';
import type { EncoderAnswer, EncoderRegistry, InstalledEncoder } from '../failures/encoders.js';
import {
  defaultSentence,
  defaultText,
  foreignFailure,
  genericDefectText,
  InputError,
  InternalError,
  isAuthorFault,
} from '../failures/errors.js';
import type { DeclarationError, InputProblem, InvokedBy, LoomError } from '../failures/errors.js';
import { failureForm } from '../failures/form.js';
import type { FailureForm } from '../failures/form.js';
import { received } from '../inputs/received.js';
import { nodeAt } from '../inspection/inspect.js';
import type { CommandGraph, CommandNode, OptionNode } from '../inspection/inspect.js';
import type { FailureSelection } from '../invocation/chain.js';
import { ownOptionReader } from '../invocation/own-options.js';
import type { FailureLine } from '../localization/lines.js';
import type { Phrase } from '../localization/phrase.js';
import type { Log, RunLog } from '../output/log.js';
import { reportPlainly } from '../output/output.js';
import type { Output } from '../output/output.js';
import { describeFailure } from '../output/view.js';
import type { FailureReport, FailureViewContext, ViewRegistry } from '../output/view.js';
import type { ContextualStyle } from '../style/style.js';
import type { BuiltPlugin } from './plugin.js';

/**
 * What one `onFailure` hook reads beside the failure. `application`, `path`, `invokedBy`, `view`,
 * and `mediaType` are the values the failure view reads, so a hook that points at a command line returns no hint for an
 * invocation by name, and `style` is the contextual style for stderr, so a hook escapes text the
 * operator typed. `graph` is the frozen graph `inspect()` returns for the run, and `command` is the
 * node at `path` inside it; reading either builds the run's graph once. `log` records a log event
 * under the identity of the plugin whose hook is running. `received` reads the raw value of an
 * invalid problem without adding it to the failure or the failure view context.
 *
 * @public
 * @sealed
 */
interface FailureHookContext {
  /** The Application's name. */
  readonly application: string;
  /** The route of the Command the run reached, which is empty for the root. */
  readonly path: readonly string[];
  /** How the run received its inputs: as argv tokens, or by an `invoke()` by name. */
  readonly invokedBy: InvokedBy;
  /** The view the result would render through when the run failed, as the failure view reads it. */
  readonly view: string | undefined;
  /** The run's media type when it failed, as the failure view reads it. */
  readonly mediaType: string | undefined;
  /** The contextual style for stderr, which a hook escapes operator-typed text with. */
  readonly style: ContextualStyle;
  /** Records a log event under the identity of the plugin whose hook is running. */
  readonly log: Log;
  /** The frozen graph `inspect()` returns for the run, built on the first read. */
  readonly graph: CommandGraph;
  /** The node at `path` inside `graph`, built on the first read. */
  readonly command: CommandNode;
  /**
   * The graph's node for one of the plugin's own options, by the name the plugin declares it under:
   * a global option, or a local option it contributed to `command`, which is the Command at `path`
   * unless the call names another. It is `null` where the plugin has no such option or the
   * application removed it. A hint spells
   * its option through this node, because an application can rename it.
   *
   * @see https://github.com/dbtlr/loomcli/blob/main/docs/core/plugin-contract.md#a-plugins-own-names
   */
  readonly ownOption: (name: string, command?: CommandNode) => OptionNode | null;
  /** The run's identifier, which every log event of the run carries as `run`. */
  readonly run: string;
  /** The raw value an invalid problem received, kept off the failure to avoid exposing secrets. */
  readonly received: (problem: InputProblem) => unknown;
}

/**
 * A plugin's `onFailure` hook: a synchronous function that returns one hint, a list of hints, or
 * nothing for a failure a run from `run()` or `invoke()` renders after graph build. A hint may be a
 * phrase, which the failure view receives rendered in the run's language and the failure form
 * reads in English. It receives the failure typed read-only, as a failure view does. Core does not
 * freeze the failure, and it reads the exit code before any hook runs, so a working hook cannot
 * change the code.
 *
 * @public
 */
type FailureHook = (
  failure: Readonly<LoomError>,
  context: FailureHookContext,
) => string | Phrase | readonly (string | Phrase)[] | undefined;

/** What the hooks can read once the graph has built: the installed plugins and the run's graph. */
interface BuiltRun {
  graph: BuiltGraph;
  plugins: readonly BuiltPlugin[];
  inspected: () => CommandGraph;
}

/**
 * Where one failure happened, filled where `run()` or `invoke()` catches it. `built` is absent for
 * a failure raised at or before graph build, which no hook runs for, because no valid graph exists.
 * `invokedBy` says how the run received its inputs, and `selection` is the run's selection when it
 * failed.
 */
interface FailureScene {
  application: string;
  path: readonly string[];
  invokedBy: InvokedBy;
  built: BuiltRun | undefined;
  selection: FailureSelection;
}

/**
 * What one run's build decides about its reports. A development build shows the author a
 * Developer Diagnostic for every fault only the author can fix, each after the first report of the
 * run opening with one blank line; a distributed build shows the generic defect message at most
 * once per run.
 */
interface BuildReports {
  /**
   * Whether the run is a development build, read from the release facts of the run's recorded
   * report host each time, and `true` until one is recorded.
   */
  readonly development: boolean;
  /** Whether this run has written the generic defect message already. */
  generic: boolean;
  /** Whether this run has written a failure report already. */
  reported: boolean;
}

/** The generic defect message the first time a run writes it, and nothing after that. */
function genericOnce(build: BuildReports, application: string): string {
  if (build.generic) {
    return '';
  }
  build.generic = true;
  return genericDefectText(application);
}

/**
 * Where one failure report is written, the registry its view resolves through, the build, and the
 * failure encoders a `run()` writes through, which an invocation by name never has.
 */
interface FailureSink {
  logging: RunLog;
  output: Output;
  registry: ViewRegistry;
  stderr: Writable;
  build: BuildReports;
  encoders: EncoderRegistry | undefined;
}

/** The hints one hook returned, as a list. */
function hintsOf(returned: ReturnType<FailureHook>): readonly FailureLine[] {
  if (returned === undefined) {
    return [];
  }
  return isHintList(returned) ? returned : [returned];
}

/** Whether a hook returned a list of hints rather than one. */
function isHintList(
  returned: FailureLine | readonly FailureLine[],
): returned is readonly FailureLine[] {
  return Array.isArray(returned);
}

/**
 * The context every hook for one failure shares. `graph` and `command` stay getters, so a run
 * whose hooks read neither builds no graph for them.
 */
function hookContext(
  scene: FailureScene & { built: BuiltRun },
  shared: { failure: LoomError; identity: string; log: Log; run: string; style: ContextualStyle },
): FailureHookContext {
  const { application, built, invokedBy, path, selection } = scene;
  const { log, style } = shared;
  let command: CommandNode | undefined = undefined;
  return Object.freeze({
    application,
    get command() {
      command ??= nodeAt(built.inspected(), path);
      return command;
    },
    get graph() {
      return built.inspected();
    },
    invokedBy,
    log,
    mediaType: selection.mediaType,
    ownOption: ownOptionReader(
      { graph: built.graph, inspected: built.inspected, path },
      { identity: shared.identity, names: 'declared' },
    ),
    path,
    received: (problem: InputProblem) =>
      shared.failure instanceof InputError && shared.failure.problems.includes(problem)
        ? received(problem)
        : undefined,
    run: shared.run,
    style,
    view: selection.view,
  });
}

/** What the hooks answered for one failure: every hint, or the first throw, which ends the hooks. */
type CollectedHints =
  | { kind: 'hints'; hints: readonly FailureLine[] }
  | { kind: 'threw'; thrown: unknown };

/** One installed plugin's hook call: the hints it returned, none without a hook, or what it threw. */
function callHook(
  installed: BuiltPlugin,
  failure: LoomError,
  reading: { scene: FailureScene & { built: BuiltRun }; logging: RunLog; style: ContextualStyle },
): CollectedHints {
  const { identity, onFailure } = installed;
  if (onFailure === undefined) {
    return { hints: [], kind: 'hints' };
  }
  const context = hookContext(reading.scene, {
    failure,
    identity,
    log: reading.logging.bind(identity),
    run: reading.logging.run,
    style: reading.style,
  });
  try {
    return { hints: hintsOf(onFailure(failure, context)), kind: 'hints' };
  } catch (error) {
    return { kind: 'threw', thrown: error };
  }
}

/**
 * Every installed plugin's hints for one failure, in installation order. Each hook receives the
 * failure and its context alone, so hints accumulate and no hook sees another's. A hook that throws
 * ends the hooks: no later hook runs, and no hook's hints reach the report.
 */
function collectHints(
  scene: FailureScene,
  failure: LoomError,
  shared: { logging: RunLog; style: ContextualStyle },
): CollectedHints {
  const { built } = scene;
  if (built === undefined) {
    return { hints: Object.freeze([]), kind: 'hints' };
  }
  const hints: FailureLine[] = [];
  for (const installed of built.plugins) {
    const answer = callHook(installed, failure, { ...shared, scene: { ...scene, built } });
    if (answer.kind === 'threw') {
      return answer;
    }
    hints.push(...answer.hints);
  }
  return { hints: Object.freeze(hints), kind: 'hints' };
}

/** The defect a broken failure view reports in a development build. */
function viewDefect(report: FailureReport & { kind: 'unrendered' }): InternalError {
  return new InternalError(brokenFailureView, {
    cause: report.cause,
    correction: viewCorrection,
    sentence: `Rendering the failure failed: ${report.reason}`,
  });
}

/**
 * What one broken contract reports on the plain fallback path. A development build writes its
 * Developer Diagnostic after a blank line; a distributed build writes the generic defect message
 * at most once per run.
 */
function brokenContract(defect: InternalError, build: BuildReports, scene: DeveloperScene): string {
  return build.development
    ? `\n${developerPlainText(defect, scene)}`
    : genericOnce(build, scene.application);
}

/**
 * What the plain fallback path writes after one failure's diagnostic when its view broke: core's
 * default text, then the broken view's own report. Nothing here resolves markup or runs a plugin's
 * code.
 */
function brokenViewLines(
  report: FailureReport & { kind: 'unrendered' },
  reporting: { build: BuildReports; failure: LoomError; scene: DeveloperScene },
): string {
  const { build, failure, scene } = reporting;
  // `report.text` is core's default text, which already ends in `\n`; for a defect it is generic.
  const own = isAuthorFault(failure) ? genericOnce(build, scene.application) : report.text;
  return `${own}${brokenContract(viewDefect(report), build, scene)}`;
}

/**
 * Writes a fault only the author can fix as its Developer Diagnostic, with the hints under it, ahead
 * of every override and every encoder. After an earlier report of the run it opens with one blank
 * line.
 */
async function writeDiagnostic(
  sink: FailureSink,
  failure: DeclarationError | InternalError,
  scene: { developer: DeveloperScene; hints: readonly FailureLine[] },
): Promise<void> {
  const { style } = sink.output.context('stderr');
  // A Developer Diagnostic addresses the author, so the hints under it read in English.
  const hints = scene.hints.map((hint) => (typeof hint === 'string' ? hint : hint.text));
  const text = developerText(failure, { ...scene.developer, hints, style });
  await sink.output.report(sink.build.reported ? `\n${text}` : text);
}

/**
 * What one failure's own report left the plain fallback path, and whether the view or the encoder
 * that answered it broke.
 */
interface OwnReport {
  broken: boolean;
  plain: string;
}

/**
 * Renders one failure as the run's build decides. A development build renders a fault only the
 * author can fix as its Developer Diagnostic. Every other failure, and every failure in a
 * distributed build, resolves through the view registry. Core's default text for a defect is the
 * generic message, which the run writes at most once, so a later defect that core's own view
 * renders writes nothing. A view that breaks leaves core's default text without hints, and its own
 * report, to the plain fallback path.
 */
async function renderFailure(
  sink: FailureSink,
  failure: LoomError,
  scene: FailureContextScene,
): Promise<OwnReport> {
  const { build } = sink;
  if (build.development && isAuthorFault(failure)) {
    await writeDiagnostic(sink, failure, scene);
    return { broken: false, plain: '' };
  }
  const report = describeFailure(sink.registry, failure, {
    application: scene.developer.application,
    context: () => failureContext(sink.output, scene, failure),
  });
  if (report.kind === 'unrendered') {
    return {
      broken: true,
      plain: brokenViewLines(report, { build, failure, scene: scene.developer }),
    };
  }
  if (!repeatsGeneric(build, report, failure)) {
    // The view owns the trailing newline; output resolves its marked text.
    await sink.output.report(report.text);
  }
  return { broken: false, plain: '' };
}

/**
 * Whether a rendered report is the generic defect message a run wrote already, which it writes
 * nothing for. Core's own view writes the generic message for a fault only the author can fix, and
 * the first such report counts it.
 */
function repeatsGeneric(build: BuildReports, report: FailureReport, failure: LoomError): boolean {
  if (report.kind !== 'rendered' || !report.core || !isAuthorFault(failure)) {
    return false;
  }
  const repeated = build.generic;
  build.generic = true;
  return repeated;
}

/** Where one failure is rendered from: the run's scene and the hints its hooks returned. */
interface FailureContextScene {
  developer: DeveloperScene;
  hints: readonly FailureLine[];
  invokedBy: InvokedBy;
  path: readonly string[];
  selection: FailureSelection;
}

/**
 * The context a failure view reads: the stderr view context, where the run was, the hints, and the
 * failure's sentence, each phrase rendered in the run's language.
 */
function failureContext(
  output: Output,
  scene: FailureContextScene,
  failure: LoomError,
): FailureViewContext {
  const context = output.context('stderr');
  const { localize } = context;
  return Object.freeze({
    ...context,
    application: scene.developer.application,
    hints: Object.freeze(
      scene.hints.map((hint) => (typeof hint === 'string' ? hint : localize(hint))),
    ),
    invokedBy: scene.invokedBy,
    mediaType: scene.selection.mediaType,
    message: defaultSentence(failure, localize),
    path: scene.path,
    view: scene.selection.view,
  });
}

/**
 * What the plain fallback path writes for a broken encoder: core's default text for the failure,
 * without hints, unless a diagnosed fault already wrote its diagnostic, then the broken encoder's
 * own report.
 */
function brokenEncoderLines(
  failure: LoomError,
  broken: {
    answer: EncoderAnswer & { kind: 'broken' };
    diagnosed: boolean;
    installed: InstalledEncoder;
  },
  reporting: { build: BuildReports; scene: DeveloperScene },
): string {
  const { answer, diagnosed, installed } = broken;
  const { build, scene } = reporting;
  let own = '';
  if (!diagnosed) {
    own = isAuthorFault(failure)
      ? genericOnce(build, scene.application)
      : defaultText(failure, scene.application);
  }
  return `${own}${brokenContract(encoderDefect(installed, answer), build, scene)}`;
}

/**
 * The failure-encoding stage, which takes the place of the failure view for a failure whose
 * selection declares a media type an installed plugin encodes. The encoder's text is the only
 * failure text the report writes, as it is. A development build writes a fault only the author
 * can fix as its Developer Diagnostic with the hints under it first, and the encoded line after one
 * blank line. A broken encoder leaves core's default text for the failure, without hints, and the
 * broken encoder's own report, to the plain fallback path. The run's held incomplete-result lines
 * are dropped when the encoder writes the failure, and written ahead of everything when it breaks.
 */
async function encodeFailureReport(
  sink: FailureSink,
  failure: LoomError,
  encoding: FailureContextScene & { form: FailureForm; installed: InstalledEncoder },
): Promise<OwnReport> {
  const { developer, form, installed } = encoding;
  const diagnosed = sink.build.development && isAuthorFault(failure);
  // The encoder answers first, because whether it wrote the failure decides the held lines.
  const answer = callEncoder(installed, form);
  await settleIncomplete(sink.output, answer);
  if (diagnosed) {
    await writeDiagnostic(sink, failure, encoding);
  }
  if (answer.kind === 'encoded') {
    await sink.output.encoded(diagnosed ? `\n${answer.text}` : answer.text);
    return { broken: false, plain: '' };
  }
  return {
    broken: true,
    plain: brokenEncoderLines(
      failure,
      { answer, diagnosed, installed },
      { build: sink.build, scene: developer },
    ),
  };
}

/**
 * The run's held incomplete-result lines once an encoder answered: dropped when it wrote the
 * failure, whose line is then the only failure text, and written when it broke.
 */
async function settleIncomplete(output: Output, answer: EncoderAnswer): Promise<void> {
  if (answer.kind === 'encoded') {
    output.dropIncomplete();
    return;
  }
  await output.writeIncomplete();
}

/**
 * Logs one failure's event, then gathers the hooks' hints. The event carries the failure form with
 * no hints, so a hook can name a log file that received the event, even when it is the run's first.
 * No hook runs for a failure raised before the graph built, and no event is logged for it either.
 */
function recordedHints(sink: FailureSink, failure: LoomError, scene: FailureScene): CollectedHints {
  if (scene.built !== undefined) {
    const form = failureForm(failure, {
      development: sink.build.development,
      hints: [],
      plain: (text) => sink.output.plain(text),
    });
    sink.logging.failure(failure, form);
  }
  return collectHints(scene, failure, {
    logging: sink.logging,
    style: sink.output.context('stderr').style,
  });
}

/**
 * Reports one failure. Its record precedes the hooks, and the diagnostic, view, or encoder receives
 * their hints and their form. A failure whose selection an installed plugin encodes passes through
 * the encoding stage in place of its view. What a broken view or encoder leaves the plain fallback
 * path comes first there. It answers whether a view, an encoder, or a hook broke, which forces the
 * run's code to 1 outside a cancelled run, and the failure's form.
 */
async function reportFailure(
  sink: FailureSink,
  failure: LoomError,
  scene: FailureScene & { host: DeveloperScene['host'] },
): Promise<FailureReported> {
  await sink.output.waitForLends();
  const collected = recordedHints(sink, failure, scene);
  const hints = collected.kind === 'hints' ? collected.hints : [];
  const form = failureForm(failure, {
    development: sink.build.development,
    hints,
    plain: (text) => sink.output.plain(text),
  });
  const developer: DeveloperScene = { application: scene.application, host: scene.host };
  const own =
    collected.kind === 'hints'
      ? await reportOwn(sink, failure, { ...scene, developer, form, hints })
      : await reportUnhinted(sink, failure, {
          defect: foreignFailure(collected.thrown),
          developer,
        });
  if (own.plain !== '') {
    await reportPlainly(sink.stderr, own.plain);
  }
  sink.build.reported = true;
  return { broken: own.broken, form };
}

/**
 * One failure's report when an `onFailure` hook threw, on the plain fallback path a broken failure
 * view takes: the run's held incomplete-result lines, core's own text for the failure without
 * hints, and then the hook's throw as a foreign throw. No view, override, or encoder runs.
 */
async function reportUnhinted(
  sink: FailureSink,
  failure: LoomError,
  broken: { defect: InternalError; developer: DeveloperScene },
): Promise<OwnReport> {
  const { build } = sink;
  const { defect, developer } = broken;
  await sink.output.writeIncomplete();
  let own = defaultText(failure, developer.application);
  if (isAuthorFault(failure)) {
    own = build.development
      ? plainDefectReport(build, failure, developer)
      : genericOnce(build, developer.application);
  }
  return { broken: true, plain: `${own}${brokenContract(defect, build, developer)}` };
}

/**
 * One failure's own report: the encoding stage when an installed plugin encodes the media type the
 * run selected, and the failure's view otherwise, after the run's held incomplete-result lines.
 */
async function reportOwn(
  sink: FailureSink,
  failure: LoomError,
  scene: FailureContextScene & { form: FailureForm },
): Promise<OwnReport> {
  const { mediaType } = scene.selection;
  const installed = mediaType === undefined ? undefined : sink.encoders?.get(mediaType);
  if (installed) {
    return encodeFailureReport(sink, failure, { ...scene, installed });
  }
  await sink.output.writeIncomplete();
  return renderFailure(sink, failure, scene);
}

/**
 * What reporting one failure answered: whether a view, an encoder, or a hook broke, which forces
 * the run's code to 1 outside a cancelled run, and the failure's form, which holds the hints its
 * hooks returned.
 */
interface FailureReported {
  broken: boolean;
  form: FailureForm;
}

/**
 * What the plain fallback path writes for one defect: its Developer Diagnostic in a development
 * build, opening with a blank line after an earlier report, and the generic defect message, at
 * most once per run, in a distributed one.
 */
function plainDefectReport(
  build: BuildReports,
  defect: DeclarationError | InternalError,
  scene: DeveloperScene,
): string {
  if (!build.development) {
    return genericOnce(build, scene.application);
  }
  const text = developerPlainText(defect, scene);
  const written = build.reported ? `\n${text}` : text;
  build.reported = true;
  return written;
}

/**
 * What a run writes on the plain fallback path when a destination failed a write or reporting
 * itself failed: the Developer Diagnostic of the broken destination in a development build, and
 * the generic defect message, at most once per run, in a distributed one.
 */
function destinationReport(
  build: BuildReports,
  defect: InternalError,
  scene: DeveloperScene,
): string {
  return plainDefectReport(build, defect, scene);
}

/** The defect a destination that failed a write the run owed it is. */
function destinationDefect(cause: unknown): InternalError {
  return new InternalError(brokenDestination, {
    cause,
    correction: 'Give run() host streams that accept every write until the run resolves.',
    sentence: 'Could not write invocation output.',
  });
}

export type { BuildReports, BuiltRun, FailureHook, FailureHookContext, FailureScene };
export { destinationDefect, destinationReport, reportFailure };
