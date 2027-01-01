//! What one install will run and write: the user's plan from the settings and the home, and the
//! system's from the account and the author's decision.

use std::path::Path;

use loomcli_core::{Error, FatalError, Host, Log, Phrase};

use super::account::{Account, look_up_account};
use super::backend::Scope;
use super::command_phrases::system_command;
use super::decision::{Deciding, Decision};
use super::output_file::{create_output, create_output_folder};
use super::places::{ROOT, SystemPlaces};
use super::prepare::{Place, Prepared, home_owner};
use super::{Child, InstallContext, Service, messages};
use crate::installation::{required_program, required_text};

/// What an install writes into the unit, and what its result repeats.
pub(super) struct InstallPlan<'a> {
    /// The service the install acts on, a system one with the account as the database names it.
    pub(super) prepared: Prepared<'a>,
    pub(super) program: Vec<String>,
    pub(super) working_directory: String,
    pub(super) output: Option<String>,
    pub(super) account: Option<Account>,
    /// The notes about a root service whose program others can change, and about the service's logs.
    pub(super) notes: Vec<Phrase>,
}

/// Refuses root's install of a user service in another user's home, as under `sudo` on macOS, unless
/// the author allows it.
fn require_own_home(
    prepared: &Prepared<'_>,
    settings: &Service,
    host: &Host,
    home: &Path,
) -> Result<(), FatalError> {
    if settings.allow_root_install || host.uid != Some(ROOT) || home_owner(home) == ROOT {
        return Ok(());
    }
    let name = prepared.unit.name;
    Err(FatalError::new(
        if prepared.system.is_some() && prepared.unit.flags.types_system(Child::Install) {
            let command = system_command(name, Child::Install, &prepared.unit.flags);
            messages::root_in_another_home_or_system(name, home, command)
        } else {
            messages::root_in_another_home(name, home)
        },
    ))
}

fn plan_user<'a>(
    prepared: Prepared<'a>,
    home: &Path,
    settings: &Service,
    context: &InstallContext,
) -> Result<InstallPlan<'a>, Error> {
    require_own_home(&prepared, settings, &context.host, home)?;
    let name = prepared.unit.name;
    let program = required_program(name, &context.host)?.to_vec();
    let working_directory = required_text(name, home)?.to_owned();
    let output = prepared
        .user_output(settings)
        .map(|path| required_text(name, &path).map(str::to_owned))
        .transpose()?;
    Ok(InstallPlan {
        prepared,
        program,
        working_directory,
        output,
        account: None,
        notes: Vec::new(),
    })
}

async fn plan_system<'a>(
    mut prepared: Prepared<'a>,
    places: &SystemPlaces,
    settings: &Service,
    context: &InstallContext,
) -> Result<InstallPlan<'a>, Error> {
    let backend = prepared.backend;
    let named = match &prepared.unit.scope {
        Scope::System {
            account: Some(account),
        } => account.as_str(),
        _ => "",
    };
    let account = look_up_account(
        &prepared.unit.manager,
        backend,
        named,
        prepared
            .unit
            .flags
            .account_cli
            .then_some(prepared.unit.flags.account.as_str()),
    )
    .await?;
    prepared.unit.scope = Scope::System {
        account: Some(account.facts.name.clone()),
    };
    let deciding = Deciding {
        unit: &prepared.unit,
        backend,
        places,
        account: &account,
        settings,
        context,
    };
    let Decision {
        program,
        working_directory,
        output,
        note,
    } = deciding.decide().await?;
    Ok(InstallPlan {
        prepared,
        program,
        working_directory,
        output,
        account: Some(account),
        notes: note.into_iter().collect(),
    })
}

/// Plans the install and makes every check of it that comes before the unit's own.
pub(super) async fn plan_install<'a>(
    prepared: Prepared<'a>,
    settings: &Service,
    context: &InstallContext,
) -> Result<InstallPlan<'a>, Error> {
    match prepared.place {
        Place::User { home } => plan_user(prepared, home, settings, context),
        Place::System { places } => plan_system(prepared, places, settings, context).await,
    }
}

impl InstallPlan<'_> {
    /// Makes what the output needs before the unit is written: its folder for a user service, whose
    /// manager creates the file, and the file itself for a system service.
    pub(super) fn make_output(&self, log: &Log) -> Result<(), Error> {
        let Some(output) = self.output.as_deref().map(Path::new) else {
            return Ok(());
        };
        match &self.account {
            Some(account) => create_output(&self.prepared.unit, output, account, log),
            None => create_output_folder(&self.prepared.unit, output),
        }
    }
}
