//! A plugin that adds the global `--profile` option and the `ids` Command.

use loomcli_core::{
    Command, Context, Error, InputError, InputIdentity, InputKind, InputProblem, Inputs, Plugin,
    Provider, ProviderContext,
};

use crate::service::{self, Connection};

const IDENTITY: &str = "@desk/profiles";

/// The option the plugin declares.
#[derive(Inputs)]
pub(crate) struct ProfileOptions {
    /// The connection profile to read with.
    #[option(env = "DESK_PROFILE")]
    profile: Option<String>,
}

/// The connection for the profile, or nothing when no source supplied one.
fn session() -> Provider<Option<Connection>> {
    Provider::new("session", |context: ProviderContext| async move {
        let options: ProfileOptions = context.globals()?;
        let connection = options
            .profile
            .map(|profile| service::open(Some(&profile)))
            .transpose()?;
        Ok::<_, Error>(connection)
    })
    .plugin(IDENTITY)
}

/// The plugin.
pub(crate) fn profiles() -> Plugin<ProfileOptions> {
    let ids = Command::new("ids")
        .description("List the ticket ids.")
        .uses([&session()])
        .action(|context: Context| async move {
            let session = context.provided(&session())?;
            // A global option is not required, so the action reports a missing one itself.
            let Some(connection) = session.as_ref() else {
                return Err(InputError::new(
                    "Option \"profile\" is required. Set \"DESK_PROFILE\" in the environment.",
                    vec![InputProblem::Missing {
                        input: InputIdentity::new(true, InputKind::Option, "profile"),
                        spelling: "profile".to_owned(),
                    }],
                )
                .into());
            };
            let ids: Vec<&str> = connection.read()?.iter().map(|ticket| ticket.id).collect();
            context.out.print(&ids.join(" ")).await
        });

    Plugin::new(IDENTITY)
        .options::<ProfileOptions>()
        .commands([ids])
}
