//! The sentences of the MCP plugin.

use crate::wording::{nowrap_value, shown};
use loomcli_core::escape_control_characters;

#[loomcli_core::messages(module = "mcp")]
mod sentences {
    pub(super) const CHECKED_RECORD: &str = "Checked {path}.";

    /// A command line as its words joined by single spaces, each escaped.
    fn shown_command(command: &[String]) -> String {
        command
            .iter()
            .map(|word| shown(word))
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// The sentences of one failure, read as one message.
    fn joined(sentences: &[String]) -> String {
        sentences.join(" ")
    }

    /// The call that failed, such as `claude mcp add`, and how it ended.
    fn call_ended(agent: &str, verb: &str, code: Option<i32>) -> String {
        let agent = shown(agent);
        let verb = shown(verb);
        match code {
            None => format!("{agent} mcp {verb} could not start"),
            Some(code) => format!("{agent} mcp {verb} exited with code {code}"),
        }
    }

    /// An `add` that exited with a code or could not start.
    pub(super) fn add_failed(
        app_name: &str,
        registration_name: &str,
        agent: &str,
        code: Option<i32>,
        force: &str,
    ) -> String {
        let call = call_ended(agent, "add", code);
        let agent = shown(agent);
        let app = shown(app_name);
        let registration = shown(registration_name);
        let force = shown(force);
        let correction = if agent == "claude" {
            format!(
                "If claude already has a server named {registration}, remove it with claude mcp remove {registration} -s user, or run {app} mcp install {force} to replace it."
            )
        } else {
            format!("Fix what {agent} reported, then run {app} mcp install again.")
        };
        joined(&[
            format!("{app} could not register with {agent}, because {call}."),
            correction,
        ])
    }

    /// An `--agent` that cannot start.
    pub(super) fn agent_missing(name: &str, agent: &str, agent_option: &str) -> String {
        let agent = shown(agent);
        joined(&[
            format!(
                "{} mcp install cannot register with {agent}, because {agent} could not start.",
                shown(name)
            ),
            format!("Install {agent}, or leave out {}.", shown(agent_option)),
        ])
    }

    /// A name check that answered neither 0 nor 1, or could not start.
    pub(super) fn cannot_tell(
        app_name: &str,
        registration: &str,
        agent: &str,
        code: Option<i32>,
    ) -> String {
        let call = call_ended(agent, "get", code);
        let agent = shown(agent);
        let app = shown(app_name);
        joined(&[
            format!(
                "{app} cannot tell whether {agent} already has a server named {}, because {call}.",
                shown(registration)
            ),
            format!("Fix what {agent} reported, then run {app} mcp install again."),
        ])
    }

    /// A command line word that holds a control character.
    pub(super) fn control_character(name: &str) -> String {
        let name = shown(name);
        joined(&[
            format!(
                "{name} cannot register its MCP server because its path holds a control character."
            ),
            format!("Install {name} where its path has none."),
        ])
    }

    /// A registration the record does not list, in the way without `--force`.
    pub(super) fn in_the_way(app_name: &str, registration: &str, force: &str) -> String {
        let app = shown(app_name);
        joined(&[
            format!(
                "{app} mcp install changed nothing, because a registration it did not make is in the way."
            ),
            format!(
                "Remove it with codex mcp remove {}, or run {app} mcp install {} to replace it.",
                shown(registration),
                shown(force)
            ),
        ])
    }

    pub(super) fn in_the_way_without_force(app: &str, registration: &str) -> String {
        format!(
            "{} mcp install changed nothing, because a registration it did not make is in the way. Remove it with codex mcp remove {}.",
            shown(app),
            shown(registration)
        )
    }

    pub(super) fn claude_add_failed_without_force(
        app: &str,
        registration: &str,
        code: Option<i32>,
    ) -> String {
        let ended = call_ended("claude", "add", code);
        let registration = shown(registration);
        format!(
            "{} could not register with claude, because {ended}. If claude already has a server named {registration}, remove it with claude mcp remove {registration} -s user.",
            shown(app)
        )
    }

    /// No agent that starts.
    pub(super) fn no_agent(name: &str) -> String {
        let name = shown(name);
        joined(&[
            format!(
                "{name} mcp install found no agent to register with, because neither claude nor codex could start."
            ),
            format!("Install one of them, then run {name} mcp install again."),
        ])
    }

    /// A child on `win32`.
    pub(super) fn not_on_windows(name: &str, child: &str) -> String {
        let name = shown(name);
        joined(&[
            format!(
                "{name} mcp {} registers with claude and codex on Linux and macOS.",
                shown(child)
            ),
            format!(
                "Print a client configuration with {name} mcp config and add it to your agent yourself."
            ),
        ])
    }

    /// A plugin's file the child cannot read.
    pub(super) fn record(name: &str, record: &str, child: &str) -> String {
        let name = shown(name);
        joined(&[
            format!(
                "{} cannot be read, so {name} will not change the registration it lists.",
                nowrap_value(record)
            ),
            format!("Remove it, then run {name} mcp {} again.", shown(child)),
        ])
    }

    /// `claude's`, or `claude's and codex's`.
    fn possessives(agents: &[&str]) -> String {
        let mut names = shown(&agents.join("'s and "));
        names.push_str("'s");
        names
    }

    /// The agents an uninstall could not start.
    pub(super) fn uninstall_incomplete(
        app_name: &str,
        registration: &str,
        agents: &[&str],
    ) -> String {
        let app = shown(app_name);
        joined(&[
            format!("{app} mcp uninstall could not remove every registration."),
            format!(
                "Make {} available and run {app} mcp uninstall again, or remove {} from {} MCP configuration yourself.",
                shown(&agents.join(" and ")),
                shown(registration),
                possessives(agents)
            ),
        ])
    }

    /// The note of a build that is not distributed.
    pub(super) fn build_note(name: &str, development: bool) -> String {
        let name = shown(name);
        let kind = if development {
            "a development build"
        } else {
            "a source build"
        };
        format!(
            "{name} is {kind}, so the registration runs it from this checkout. Run mcp install from an installed {name} to register that one instead."
        )
    }

    /// An agent that holds a name the record does not list.
    pub(super) fn held_name(app: &str, registration: &str, agent: &str) -> String {
        let agent = shown(agent);
        format!(
            "{agent} already has an MCP server named {}, which {} mcp install did not register.",
            shown(registration),
            shown(app)
        )
    }

    /// A removal the agent refused, whose record is gone.
    pub(super) fn no_longer_recorded(registration: &str, agent: &str) -> String {
        let agent = shown(agent);
        format!(
            "{} is no longer recorded as registered with {agent}.",
            shown(registration)
        )
    }

    /// Nothing recorded to remove.
    pub(super) fn nothing_to_remove(app: &str, registration: &str, agent: Option<&str>) -> String {
        format!(
            "{} is not registered with {} by {} mcp install, so there is nothing to remove.",
            shown(registration),
            agent.map_or_else(|| "any agent".to_owned(), shown),
            shown(app)
        )
    }

    /// One registration made.
    pub(super) fn registered(registration: &str, agent: &str, command: &[String]) -> String {
        let agent = shown(agent);
        format!(
            "Registered {} with {agent} to run {}.",
            shown(registration),
            shown_command(command)
        )
    }

    /// One registration removed.
    pub(super) fn removed(registration: &str, agent: &str) -> String {
        let agent = shown(agent);
        format!("Removed {} from {agent}.", shown(registration))
    }

    /// A registration the record did not list, replaced under `--force`.
    pub(super) fn replaced(app: &str, registration: &str, agent: &str) -> String {
        let agent = shown(agent);
        format!(
            "Replaced the {} server {agent} had, which {} mcp install did not register.",
            shown(registration),
            shown(app)
        )
    }

    /// An agent skipped because it cannot start.
    pub(super) fn skipped(agent: &str) -> String {
        let agent = shown(agent);
        format!("Skipped {agent}, because {agent} could not start.")
    }

    /// A recorded agent an uninstall could not start.
    pub(super) fn stays_registered(registration: &str, agent: &str) -> String {
        let agent = shown(agent);
        format!(
            "{agent} could not start, so {} stays registered with it.",
            shown(registration)
        )
    }

    /// A tool call whose arguments are not an object.
    pub(super) fn arguments_not_object(tool: &str) -> String {
        format!(
            "Tool \"{}\" arguments must be an object. Supply a JSON object of named inputs.",
            escape_control_characters(tool)
        )
    }

    /// A tool call that sends a key the tool's input schema does not list.
    pub(super) fn unlisted_argument(tool: &str, key: &str) -> String {
        format!(
            "Tool \"{}\" takes no argument \"{}\". Use a property its input schema lists.",
            escape_control_characters(tool),
            escape_control_characters(key)
        )
    }

    /// A tool call whose time zone metadata gives no IANA name the runtime knows.
    pub(super) const INVALID_TIME_ZONE: &str = "Metadata key \"io.github.dbtlr.loomcli/timeZone\" requires an IANA time zone name this runtime knows. Use a name such as \"Asia/Tokyo\".";

    /// A tool call that names no tool the server serves.
    pub(super) fn unknown_tool(tool: &str) -> String {
        format!(
            "Unknown tool \"{}\". Call tools/list for the tool names.",
            escape_control_characters(tool)
        )
    }

    /// The build fault for a tool opt-in on a Command that needs a terminal.
    pub(super) fn tool_needs_terminal(path: &[String]) -> String {
        let command = if path.is_empty() {
            "The root Command".to_owned()
        } else {
            format!("Command \"{}\"", escape_control_characters(&path.join(" ")))
        };
        format!("{command} carries mcpCommand and needs a terminal, which no tool call has.")
    }

    pub(super) const HTTP_ADDRESS_ISSUE: &str =
        "Supply a port, such as 8080, or host:port, such as 127.0.0.1:8080 or [::1]:8080.";

    /// The cause of a bind failure, by the system error's code, and the step that answers it.
    fn bind_cause(code: &str) -> String {
        match code {
            "EADDRINUSE" => "another program is using that port. Run it with another port, or with 0 to take any free port.".to_owned(),
            "EACCES" => "the system does not permit this program to use that port. Run it with a port at or above 1024.".to_owned(),
            "EADDRNOTAVAIL" => "that address is not one this machine has. Run it with an address this machine has, or with a port alone.".to_owned(),
            "ENOTFOUND" | "EAI_AGAIN" => "its host name does not resolve. Run it with an address, or with a host name that resolves.".to_owned(),
            _ => format!(
                "listening failed with the system error {}. Run it with another address, or free the one it names.",
                shown(code)
            ),
        }
    }

    pub(super) fn bind_failed(name: &str, written: &str, code: &str) -> String {
        format!(
            "{} mcp cannot serve at {}, because {}",
            shown(name),
            shown(written),
            bind_cause(code)
        )
    }

    pub(super) fn open_network_warning(written: &str) -> String {
        format!(
            "Serving at {}, which other hosts can reach, with no authorize hook, so any host that reaches it can call the tools without credentials. Serve on 127.0.0.1, or put the server behind something that authenticates.",
            shown(written)
        )
    }

    pub(super) fn cleartext_warning(written: &str) -> String {
        format!(
            "Serving at {} over plain HTTP, so requests and their credentials cross the network unencrypted, where anyone on the path can read and replay them. Put TLS in front of the server, such as a reverse proxy that terminates it.",
            shown(written)
        )
    }

    /// The `debug` log template for a request refused for its `Origin`, whose `origin` field core's
    /// log line escapes.
    pub(super) const ORIGIN_REFUSED_LINE: &str =
        "Refused a request from origin {origin}, because this server answers no browser request.";

    /// The `debug` log line for a request the authorize hook refused.
    pub(super) const UNAUTHORIZED_LINE: &str =
        "Refused a request the authorize hook did not allow.";

    /// The `error` log template for an HTTP connection the server could not accept, such as on
    /// EMFILE.
    pub(super) const SERVER_ERROR_LINE: &str = "The HTTP server could not accept a connection ({code}). It will keep serving; free system resources if this continues.";

    /// The `error` log event for a failure of the authorize hook, whose `error` field carries it.
    pub(super) const HOOK_THREW_LINE: &str =
        "The authorize hook threw, so the request was answered 500.";
}
