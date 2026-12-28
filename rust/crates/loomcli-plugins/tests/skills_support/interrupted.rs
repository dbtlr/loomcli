//! A process handle that lets another run act between two steps of a run: it wraps the mock process,
//! and the first line the run writes to stderr waits until the other run is done.

#![allow(clippy::unwrap_used)]

use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use loomcli_core::{
    BoxFuture, Child, DirectoryFacts, Env, ExitCode, InputStream, Libc, OutputStream,
    ProcessHandle, ProcessTerminal, ReleaseFacts, SignalSource, SpawnRequest,
};
use loomcli_testing::MockProcess;

/// What the other run does, once.
type Act = Box<dyn FnOnce() + Send>;

/// The mock's stderr, whose first write is followed by the other run.
struct FirstLine {
    recording: Arc<dyn OutputStream>,
    act: Mutex<Option<Act>>,
}

impl OutputStream for FirstLine {
    fn write<'a>(&'a self, bytes: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
        Box::pin(async move {
            self.recording.write(bytes).await?;
            let act = self.act.lock().unwrap().take();
            if let Some(act) = act {
                act();
            }
            Ok(())
        })
    }
}

/// The mock process with that stderr.
pub struct Interrupted {
    inner: Arc<MockProcess>,
    stderr: Arc<FirstLine>,
}

impl Interrupted {
    pub fn new(inner: Arc<MockProcess>, act: impl FnOnce() + Send + 'static) -> Self {
        let stderr = Arc::new(FirstLine {
            recording: inner.stderr(),
            act: Mutex::new(Some(Box::new(act))),
        });
        Self { inner, stderr }
    }
}

impl ProcessHandle for Interrupted {
    fn argv(&self) -> Vec<std::ffi::OsString> {
        self.inner.argv()
    }
    fn program(&self) -> Vec<String> {
        self.inner.program()
    }
    fn env(&self) -> Env {
        self.inner.env()
    }
    fn cwd(&self) -> io::Result<PathBuf> {
        self.inner.cwd()
    }
    fn home(&self) -> PathBuf {
        self.inner.home()
    }
    fn tmpdir(&self) -> PathBuf {
        self.inner.tmpdir()
    }
    fn platform(&self) -> String {
        self.inner.platform()
    }
    fn arch(&self) -> String {
        self.inner.arch()
    }
    fn libc(&self) -> Option<Libc> {
        self.inner.libc()
    }
    fn uid(&self) -> Option<u32> {
        self.inner.uid()
    }
    fn time_zone(&self) -> String {
        self.inner.time_zone()
    }
    fn wait(&self, duration: Duration) -> BoxFuture<'static, ()> {
        self.inner.wait(duration)
    }
    fn release(&self) -> ReleaseFacts {
        self.inner.release()
    }
    fn release_for(&self, application: &str, directories: &DirectoryFacts) -> ReleaseFacts {
        self.inner.release_for(application, directories)
    }
    fn read_source(&self, path: &str, cwd: &str) -> Option<String> {
        self.inner.read_source(path, cwd)
    }
    fn stdin(&self) -> Arc<dyn InputStream> {
        self.inner.stdin()
    }
    fn stdout(&self) -> Arc<dyn OutputStream> {
        self.inner.stdout()
    }
    fn stderr(&self) -> Arc<dyn OutputStream> {
        Arc::clone(&self.stderr) as Arc<dyn OutputStream>
    }
    fn terminal(&self) -> Arc<dyn ProcessTerminal> {
        self.inner.terminal()
    }
    fn signals(&self) -> Arc<dyn SignalSource> {
        self.inner.signals()
    }
    fn spawn(&self, request: SpawnRequest) -> Child {
        self.inner.spawn(request)
    }
    fn set_exit_code(&self, code: ExitCode) {
        self.inner.set_exit_code(code);
    }
    fn publish_env(&self, name: &str, value: &str) {
        self.inner.publish_env(name, value);
    }
}
