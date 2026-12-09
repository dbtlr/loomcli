/*
 * The source of the reader crate the Rust adapter builds to read an application's command graph for
 * `loom docs` and `loom skills export`, under ADR-0223. It holds no sentence: it answers facts in the
 * shape the TypeScript reader writes, and the `loom` process words each one.
 */

/**
 * The reader crate's `src/main.rs`. It takes the result file and the projection, `docs` or
 * `skills`, calls the library's `application()`, the Application's `inspect()`, and the skills
 * plugin's renderers, and writes what it read as JSON to the result file. A panic in the
 * Application's code reads as the reason a throw gives, a declaration fault as its own Developer
 * Diagnostic, and any other failure of a renderer as the reason it gives. It runs no action. Each
 * file's content is base64, as the TypeScript reader encodes it, written by hand, so the crate
 * depends on nothing that Loom's core does not already bring into the package's lockfile.
 */
const rustReaderMain = `//! The reader crate of loom docs and loom skills export, which loom writes under the package's
//! Cargo target directory and overwrites on every run. It reads the Application the library target's
//! application() returns and writes what it read as JSON to the result file loom names. It runs no
//! action.

use std::any::Any;
use std::panic::{self, AssertUnwindSafe};
use std::sync::Arc;

use loomcli_core::{CommandGraph, DeclarationError, Error, FailureFacts};
use loomcli_plugins::skills::{command_references, skill_folders, source_folder};
use serde_json::{json, Value};

fn main() {
    let arguments: Vec<std::ffi::OsString> = std::env::args_os().skip(1).collect();
    let [result, projection] = arguments.as_slice() else {
        std::process::exit(2);
    };
    // The result reports a panic's message, so the default report would only repeat it.
    panic::set_hook(Box::new(|_| {}));
    let answer = read(projection.to_str() == Some("skills"));
    if std::fs::write(result, answer.to_string()).is_err() {
        std::process::exit(1);
    }
}

/// The message a panic carries, as the default panic report prints it.
fn panicked(payload: Box<dyn Any + Send>) -> String {
    if let Some(text) = payload.downcast_ref::<&str>() {
        return (*text).to_owned();
    }
    payload
        .downcast_ref::<String>()
        .cloned()
        .unwrap_or_else(|| "Box<dyn Any>".to_owned())
}

/// An error's own words: a failure's message, or a foreign error's text.
fn reason(error: &Error) -> String {
    match (error.failure(), error.foreign()) {
        (Some(failure), _) => failure.message().to_owned(),
        (None, Some(foreign)) => foreign.to_string(),
        (None, None) => String::new(),
    }
}

/// A declaration fault's Developer Diagnostic, when the error is one.
fn fault(error: &Error) -> Option<Value> {
    error
        .downcast_failure::<DeclarationError>()
        .map(|fault| json!({ "failure": fault.message(), "loaded": true }))
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let at = |index: usize| u32::from(chunk.get(index).copied().unwrap_or(0));
        let triple = (at(0) << 16) | (at(1) << 8) | at(2);
        for place in 0..4 {
            if place <= chunk.len() {
                let sextet = (triple >> (18 - 6 * place)) & 63;
                text.push(char::from(ALPHABET[sextet as usize]));
            } else {
                text.push('=');
            }
        }
    }
    text
}

fn read(skills: bool) -> Value {
    let application = match panic::catch_unwind(loom_application::application) {
        Ok(application) => application,
        Err(payload) => return json!({ "threw": panicked(payload) }),
    };
    let graph = match panic::catch_unwind(AssertUnwindSafe(|| application.inspect())) {
        Ok(Ok(graph)) => graph,
        Ok(Err(fault)) => return json!({ "failure": fault.message(), "loaded": true }),
        Err(payload) => return json!({ "threw": panicked(payload) }),
    };
    if skills {
        read_skills(&graph)
    } else {
        read_references(&graph)
    }
}

fn read_references(graph: &CommandGraph) -> Value {
    let rendered = panic::catch_unwind(AssertUnwindSafe(|| {
        command_references(graph, [Vec::<&str>::new()], false)
    }));
    match rendered {
        Ok(Ok(references)) => {
            let files: Vec<Value> = references
                .iter()
                .map(|file| json!({ "content": base64(file.content.as_bytes()), "name": file.name }))
                .collect();
            json!({ "application": graph.name, "files": files })
        }
        Ok(Err(error)) => fault(&error).unwrap_or_else(|| json!({ "rendererThrew": reason(&error) })),
        Err(payload) => json!({ "rendererThrew": panicked(payload) }),
    }
}

fn read_skills(graph: &Arc<CommandGraph>) -> Value {
    let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(runtime) => runtime,
        Err(error) => return json!({ "loaderThrew": error.to_string() }),
    };
    let read = panic::catch_unwind(AssertUnwindSafe(|| runtime.block_on(skill_folders(graph))));
    match read {
        Ok(Ok(None)) => json!({ "folders": null, "sources": [] }),
        Ok(Ok(Some(folders))) => {
            let folders: Vec<Value> = folders
                .iter()
                .map(|folder| {
                    let files: Vec<Value> = folder
                        .files
                        .iter()
                        .map(|file| {
                            json!({
                                "content": base64(file.content()),
                                "executable": file.is_executable(),
                                "path": file.path(),
                            })
                        })
                        .collect();
                    json!({ "files": files, "name": folder.name })
                })
                .collect();
            let sources: Vec<String> = source_folder(graph)
                .map(|folder| folder.to_string_lossy().into_owned())
                .into_iter()
                .collect();
            json!({ "folders": folders, "sources": sources })
        }
        Ok(Err(error)) => fault(&error).unwrap_or_else(|| json!({ "loaderThrew": reason(&error) })),
        Err(payload) => json!({ "loaderThrew": panicked(payload) }),
    }
}
`;

export { rustReaderMain };
