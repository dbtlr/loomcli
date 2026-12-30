//! What a system install runs, where, and with which output: Loom's choices, the facts the author's
//! `system` callback reads, the paths it returns in place of Loom's, and the checks of the result,
//! which come before the install changes anything.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use loomcli_core::{Error, FatalError, Phrase};

use super::account::{Access, Account, can_use};
use super::backend::{Backend, Unit};
use super::command_phrases::command_of;
use super::output_file::check_output;
use super::path_walk::first_changeable;
use super::places::{ROOT, SystemPlaces};
use super::{
    Child, InstallContext, InstallOptions, Service, System, SystemChoices, SystemContext,
    SystemProgram, messages,
};
use crate::installation::{
    InstallationError, required_program, required_program_path, required_text,
};

/// What the decision reads: the unit the install acts on, the account it looked up, the platform's
/// places, and the author's settings.
pub(super) struct Deciding<'a> {
    pub(super) unit: &'a Unit<'a>,
    pub(super) backend: Backend,
    pub(super) places: &'a SystemPlaces,
    pub(super) account: &'a Account,
    pub(super) settings: &'a Service,
    pub(super) context: &'a InstallContext,
}

/// What the unit runs, from where, and where its output goes.
pub(super) struct Decision {
    pub(super) program: Vec<String>,
    pub(super) working_directory: String,
    pub(super) output: Option<String>,
    /// The note about a root service whose program another account can change.
    pub(super) note: Option<Phrase>,
}

/// The folder a service runs from when its account cannot open its home.
const ANYWHERE: &str = "/";

/// The files of a program: its first word, and each later word that is an absolute path.
fn files_of<T: AsRef<Path>>(program: &[T]) -> impl Iterator<Item = &T> {
    let is_file = |(index, word): &(usize, &T)| *index == 0 || word.as_ref().is_absolute();
    program
        .iter()
        .enumerate()
        .filter(is_file)
        .map(|(_, word)| word)
}

impl Deciding<'_> {
    /// An absolute output as written, and a relative one's file name in the application's log
    /// folder.
    fn chosen_output(&self) -> Option<PathBuf> {
        let output = Path::new(self.settings.output.as_deref()?);
        Some(if output.is_absolute() {
            output.to_path_buf()
        } else {
            let file = output.file_name().unwrap_or(output.as_os_str());
            self.places.logs.join(self.unit.name).join(file)
        })
    }

    /// The first path an account other than root can change on the way to a file of the program.
    fn changeable_in<T: AsRef<Path>>(&self, program: &[T]) -> Result<Option<PathBuf>, Error> {
        for file in files_of(program) {
            let changeable =
                first_changeable(file.as_ref(), self.places).map_err(InstallationError::from)?;
            if changeable.is_some() {
                return Ok(changeable);
            }
        }
        Ok(None)
    }

    async fn allows(&self, access: Access, path: &str) -> Result<bool, Error> {
        let account = &self.account.facts.name;
        can_use(&self.unit.manager, self.backend, account, access, path).await
    }

    /// The paths the author's callback returns in place of Loom's, or none.
    async fn author_choices(
        &self,
        output: Option<&Path>,
        working_directory: &str,
    ) -> Result<SystemChoices, Error> {
        let Some(System::Decided(decide)) = &self.settings.system else {
            return Ok(SystemChoices::new());
        };
        let program = self.context.host.program_os();
        let changeable = self.changeable_in(program)?;
        decide(SystemContext {
            host: Arc::clone(&self.context.host),
            account: &self.account.facts,
            options: InstallOptions::of(self.context),
            program: SystemProgram {
                path: program.first().map_or(Path::new(""), Path::new),
                changeable: changeable.as_deref(),
            },
            output,
            working_directory: Path::new(working_directory),
        })
        .await
    }

    /// Fails naming the first file of the program the account cannot run or read.
    async fn require_runnable(&self, program: &[String]) -> Result<(), Error> {
        for path in files_of(program) {
            let access = if Some(path) == program.first() {
                Access::Execute
            } else {
                Access::Read
            };
            if !self.allows(access, path).await? {
                let account = &self.account.facts.name;
                let sentence =
                    messages::account_cannot_run(self.unit.name, account, Path::new(path));
                return Err(FatalError::new(sentence).into());
            }
        }
        Ok(())
    }

    /// Fails when the account cannot open the working directory the author chose.
    async fn require_open(&self, folder: &str) -> Result<(), Error> {
        if self.allows(Access::Execute, folder).await? {
            return Ok(());
        }
        let account = &self.account.facts.name;
        let sentence = messages::account_cannot_open(account, self.unit.label, Path::new(folder));
        Err(FatalError::new(sentence).into())
    }

    /// The note about a root service whose program another account can change, or none.
    fn root_note(&self, program: &[String]) -> Result<Option<Phrase>, Error> {
        if self.account.uid != ROOT {
            return Ok(None);
        }
        let Unit {
            name,
            label,
            scope,
            flags,
            ..
        } = self.unit;
        Ok(self.changeable_in(program)?.map(|changeable| {
            let command = command_of(name, scope, Child::Install, flags);
            messages::root_program(command, *label, *name, &changeable)
        }))
    }

    /// Decides one system install. Loom's working directory is the home the account can open, so
    /// that one check runs before the author's callback, which receives the answer; every other
    /// check runs after it: the program, a returned working directory, and the output.
    pub(super) async fn decide(&self) -> Result<Decision, Error> {
        let name = self.unit.name;
        let home = required_text(name, &self.account.facts.home)?;
        let is_open = self.allows(Access::Execute, home).await?;
        let mut working_directory = if is_open { home } else { ANYWHERE };
        let chosen = self.chosen_output();
        let choices = self
            .author_choices(chosen.as_deref(), working_directory)
            .await?;
        let program = match &choices.program {
            Some(program) => vec![required_program_path(name, program)?.to_owned()],
            None => required_program(name, &self.context.host)?.to_vec(),
        };
        self.require_runnable(&program).await?;
        if let Some(folder) = &choices.working_directory {
            working_directory = required_text(name, folder)?;
            self.require_open(working_directory).await?;
        }
        let output = match choices.output.as_deref().or(chosen.as_deref()) {
            Some(path) => {
                let text = required_text(name, path)?;
                check_output(self.unit, path, self.account, self.places)?;
                Some(text.to_owned())
            }
            None => None,
        };
        Ok(Decision {
            note: self.root_note(&program)?,
            program,
            working_directory: working_directory.to_owned(),
            output,
        })
    }
}
