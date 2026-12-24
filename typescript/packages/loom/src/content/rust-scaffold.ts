/*
 * The files `loom init` writes in a Rust package: the new `Cargo.toml`, the scaffold
 * files, which become the author's once written, and `clippy.toml`, a managed file. Every name a
 * file repeats has passed init's crate name rule, so it needs no escaping in a TOML or Rust string.
 */

/** The edition a new `Cargo.toml` names, the one Loom's own crates use. */
const rustEdition = '2024';

/** The `Cargo.toml` init writes in an empty directory, before `cargo add` adds Loom's crates. */
function cargoManifest(name: string): string {
  return `[package]\nname = "${name}"\nversion = "0.0.0"\nedition = "${rustEdition}"\n`;
}

/**
 * The application module a scaffold writes beside the library root, `src/application.rs` by
 * convention: a public `application()` that returns an Application with a description and one
 * action, so the scaffold assembles and runs.
 */
function rustApplicationModule(name: string): string {
  return `//! The ${name} Application, which the binary runs and loom reads through the library.

use loomcli_core::{Application, Context};

/// The ${name} Application.
pub fn application() -> Application {
    Application::new("${name}")
        .description("Describe what ${name} does.")
        .action(|context: Context| async move {
            context
                .out
                .print("${name} is ready. Replace this action with your own.")
                .await
        })
}
`;
}

/**
 * The library root a scaffold writes, `src/lib.rs` by convention, which exports `application()`, so
 * the binary, the assembly test, and loom read the Application from the library target.
 */
const rustLibraryRoot = `//! The library target, which exports the Application for the binary, its tests, and loom.

pub mod application;

pub use application::application;
`;

/**
 * The binary a scaffold writes at each binary target's path, `src/main.rs` by convention, which
 * runs the Application of the library crate `crate`.
 */
function rustEntry(crate: string): string {
  return `//! Runs the Application.

fn main() -> std::process::ExitCode {
    ${crate}::application().main()
}
`;
}

/**
 * The integration test a scaffold writes to `tests/application.rs`: it passes the Application of
 * the library crate `crate` to the assembly check of `loomcli-testing`. The comment says why to
 * keep it.
 */
function rustAssemblyTest(crate: string): string {
  return `//! The check that the whole application assembles.

// Keep this test. It is the check that the whole application assembles, so a fault only the
// assembled application reveals fails CI rather than the operator's first run.
#[test]
fn the_application_assembles() {
    loomcli_testing::assert_assembles(&${crate}::application());
}
`;
}

/** Why a read of the environment goes through the host. */
const environment = 'Read the environment from context.host.env, which a test replaces.';

/** Why a read of a variable's exact value goes through the host. */
const exactEnvironment =
  "Read a variable's exact value with context.host.env_os, which a test replaces.";

/** Why a listing of the environment goes through the host, which lists names in one member alone. */
const exactEnvironmentList =
  'List names from context.host.env; read each exact value with context.host.env_os, which a test replaces.';

/** Why a read of the program's words goes through the host. */
const words =
  'Read the inputs Loom parsed from context.inputs, or the words from context.host.argv, which a test replaces.';

/** Why a child program starts through the host. */
const spawn =
  "Start a child program with context.host.spawn, which the run's signal ends and a test replaces.";

/** Why a signal reaches the application through the run. */
const signals =
  'Use context.signal, and on_shutdown, on_suspend, and on_resume on the context, which Loom raises for each signal.';

/** Why output goes through the run's output. */
const output = 'Write through context.out, which renders for the operator and a test captures.';

/**
 * Each process call core owns, with the host member to use in its place. A tokio path that a
 * platform does not have, such as `tokio::signal::unix` off Unix, does not resolve there, so each
 * tokio path allows it.
 */
const disallowed: readonly (readonly [path: string, reason: string, unresolvable?: boolean])[] = [
  ['std::env::args', words],
  ['std::env::args_os', words],
  [
    'std::env::current_dir',
    'Read the working directory from context.host.cwd, which a test replaces.',
  ],
  ['std::env::home_dir', 'Read the home folder from context.host.home, which a test replaces.'],
  [
    'std::env::temp_dir',
    'Read the temporary folder from context.host.tmpdir, which a test replaces.',
  ],
  ['std::env::var', environment],
  ['std::env::var_os', exactEnvironment],
  ['std::env::vars', environment],
  ['std::env::vars_os', exactEnvironmentList],
  ['std::io::stderr', output],
  [
    'std::io::stdin',
    'Read stdin through a stdin input or context.host.stdin(), which a test replaces.',
  ],
  ['std::io::stdout', output],
  ['std::process::Command::new', spawn],
  [
    'std::process::exit',
    'Return from the action, or return a failure, and Loom exits with its code.',
  ],
  ['tokio::process::Command::new', spawn, true],
  ['tokio::signal::ctrl_c', signals, true],
  ['tokio::signal::unix::signal', signals, true],
];

/**
 * The `clippy.toml` init manages in a Rust package: `disallowed-methods` names each process call
 * core owns with the host member to use instead, the Rust form of the ESLint rule `host-bypass`.
 */
const clippyConfig = `# A run reads every process fact and starts every child program through its host, which a test
# replaces with a mock, so clippy refuses each call that reaches the process around it.
disallowed-methods = [
${disallowed
  .map(([path, reason, unresolvable]) => {
    const invalid = unresolvable === true ? ', allow-invalid = true' : '';
    return `    { path = "${path}", reason = "${reason}"${invalid} },\n`;
  })
  .join('')}]
`;

export {
  cargoManifest,
  clippyConfig,
  rustApplicationModule,
  rustAssemblyTest,
  rustEntry,
  rustLibraryRoot,
};
