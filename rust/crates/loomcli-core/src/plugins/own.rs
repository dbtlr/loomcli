//! Whose option an input is, and the name each reader knows an option by.
//!
//! An option has up to three names. It is *declared* under one, the key of an option edit. The
//! declaration that applied it can have *given* it another, through a set's own edits, and that is
//! what the Command's action was written against. An application's edit gives it its *public* name,
//! which the run keeps every value under. A [`Reader`] says which of them one piece of code uses.
//!
//! An option an application removed has no public name. Its plugin still reads it by the other two,
//! as omitted, so each reader takes the removed options beside the live ones and hides another
//! option that took the name over.

use std::collections::BTreeMap;
use std::sync::Arc;

use crate::application::declaration::ApplicationDeclaration;
use crate::commands::declaration::{CommandDeclaration, OptionInput};
use crate::inputs::{InputValues, SuppliedInputs};
use crate::inspection::{CommandGraph, CommandNode, OptionNode};

/// The plugin that contributed one input.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Contributor {
    pub(crate) identity: Arc<str>,
    /// Whether the plugin attached the input to a Command, by its hook or its local option set,
    /// rather than declaring it as a global option or on a Command of its own.
    pub(crate) attached: bool,
}

/// Whose names one piece of code reads options by.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Reader {
    /// The application's code: every option by its public name.
    Application,
    /// Code a plugin supplies: its own options by declared name, and every other by public name.
    Plugin(Arc<str>),
    /// The action of a plugin's Command: the plugin's options by the name their declaration gave
    /// them, and every other by public name.
    Action(Arc<str>),
}

impl Reader {
    /// The code the plugin `identity` supplies.
    pub(crate) fn plugin(identity: &str) -> Self {
        Reader::Plugin(Arc::from(identity))
    }

    /// The validator of an input this plugin, or the application, contributed.
    pub(crate) fn validator_of(contributor: Option<&Contributor>) -> Self {
        contributor.map_or(Reader::Application, |contributor| {
            Reader::Plugin(Arc::clone(&contributor.identity))
        })
    }

    /// The action of the Command at `path`.
    pub(crate) fn action_at(application: &ApplicationDeclaration, path: &[String]) -> Self {
        application
            .root
            .contributor_at(path)
            .map_or(Reader::Application, Reader::Action)
    }

    /// The plugin whose code reads, or `None` for the application's.
    pub(crate) fn identity(&self) -> Option<Arc<str>> {
        match self {
            Reader::Application => None,
            Reader::Plugin(identity) | Reader::Action(identity) => Some(Arc::clone(identity)),
        }
    }

    /// Whether the option is the reading plugin's own.
    fn owns(&self, option: &OptionInput) -> bool {
        match self {
            Reader::Application => false,
            Reader::Plugin(identity) | Reader::Action(identity) => option.owned_by(identity),
        }
    }

    /// The name this reader knows `option` by.
    pub(crate) fn name_of<'a>(&self, option: &'a OptionInput) -> &'a str {
        if !self.owns(option) {
            return &option.name;
        }
        match self {
            Reader::Application => &option.name,
            Reader::Plugin(_) => option.own_name(),
            Reader::Action(_) => &option.given,
        }
    }

    /// `table`, which keys each of `options` by its public name, keyed as this reader reads it.
    fn keyed<'a, V>(
        &self,
        table: BTreeMap<String, V>,
        options: impl IntoIterator<Item = &'a OptionInput>,
    ) -> BTreeMap<String, V> {
        let own = options.into_iter().filter(|option| self.owns(option));
        rekeyed(
            table,
            own.map(|option| (option.name.as_str(), self.name_of(option))),
        )
    }

    /// Validated values, keyed as this reader reads them.
    pub(crate) fn values<'a>(
        &self,
        mut values: InputValues,
        options: impl IntoIterator<Item = &'a OptionInput>,
    ) -> InputValues {
        values.options = self.keyed(values.options, options);
        values
    }

    /// The supplied inputs, keyed as this reader reads them.
    pub(crate) fn supplied<'a>(
        &self,
        mut supplied: SuppliedInputs,
        options: impl IntoIterator<Item = &'a OptionInput>,
    ) -> SuppliedInputs {
        supplied.options = self.keyed(supplied.options, options);
        supplied
    }

    /// The routed Command's values and the global options', as the action of the Command at `path`
    /// reads them. The plugin's own global option hides another owner's local one of that name.
    pub(crate) fn inputs(
        &self,
        application: &ApplicationDeclaration,
        path: &[String],
        (locals, globals): (InputValues, InputValues),
    ) -> (InputValues, InputValues) {
        let command = application.root.at(path);
        let options = || {
            command
                .into_iter()
                .flat_map(CommandDeclaration::readable_options)
        };
        let mut locals = self.values(locals, options());
        for global in application
            .readable_globals()
            .filter(|option| self.owns(option))
        {
            let name = self.name_of(global);
            if !options().any(|option| self.owns(option) && self.name_of(option) == name) {
                locals.options.remove(name);
            }
        }
        (locals, self.values(globals, application.readable_globals()))
    }

    /// The local option of the Command at `path` that this reader means by `name`, another owner's
    /// included.
    pub(crate) fn local<'a>(
        &self,
        application: &'a ApplicationDeclaration,
        path: &[String],
        name: &str,
    ) -> Option<&'a OptionInput> {
        let command = application.root.at(path)?;
        self.own_local(application, path, name).or_else(|| {
            // The reader's own name never means another owner's option, whether its own option is a
            // global one or a removed one.
            let own = command
                .readable_options()
                .chain(application.readable_globals())
                .any(|option| self.owns(option) && self.name_of(option) == name);
            command
                .options()
                .find(|option| !own && !self.owns(option) && option.name == name)
        })
    }

    /// The option of the Command at `path` that is this reader's own under `name`: the plugin's, or
    /// for the application any.
    fn own_local<'a>(
        &self,
        application: &'a ApplicationDeclaration,
        path: &[String],
        name: &str,
    ) -> Option<&'a OptionInput> {
        let command = application.root.at(path)?;
        match self {
            Reader::Application => command.options().find(|option| option.name == name),
            Reader::Plugin(identity) => command.own_option(identity, name),
            Reader::Action(identity) => command
                .options()
                .find(|option| option.owned_by(identity) && option.given == name),
        }
    }

    /// The global option that is this reader's own under `name`: the plugin's, or for the
    /// application any.
    pub(crate) fn own_global<'a>(
        &self,
        application: &'a ApplicationDeclaration,
        name: &str,
    ) -> Option<&'a OptionInput> {
        application.globals.iter().find(|option| match self {
            Reader::Application => option.name == name,
            Reader::Plugin(_) | Reader::Action(_) => {
                self.owns(option) && self.name_of(option) == name
            }
        })
    }

    /// The graph's node for the global option [`own_global`](Self::own_global) finds.
    pub(crate) fn global_node(&self, graph: &CommandGraph, name: &str) -> Option<Arc<OptionNode>> {
        let option = self.own_global(&graph.link.application, name)?;
        node_of(&graph.globals, &option.name)
    }

    /// The graph's node for this reader's own option `name`: a global option, or one of `command`.
    pub(crate) fn node(
        &self,
        graph: &CommandGraph,
        command: &CommandNode,
        name: &str,
    ) -> Option<Arc<OptionNode>> {
        let local = || {
            let option = self.own_local(&graph.link.application, &command.path, name)?;
            node_of(&command.options, &option.name)
        };
        match self {
            // A plugin's global option keeps its name on every Command. An action reads its
            // Command's own options first, as `ctx.option` does.
            Reader::Plugin(_) => self.global_node(graph, name).or_else(local),
            Reader::Application | Reader::Action(_) => {
                local().or_else(|| self.global_node(graph, name))
            }
        }
    }
}

fn node_of(options: &[Arc<OptionNode>], name: &str) -> Option<Arc<OptionNode>> {
    options.iter().find(|option| option.name() == name).cloned()
}

/// `table` with the entry of each of `own` moved from the first name of its pair to the second, all
/// at once, so two options can swap names. An option takes the place of another owner's under the
/// name it moves to, with or without a value of its own.
fn rekeyed<'a, V>(
    mut table: BTreeMap<String, V>,
    own: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> BTreeMap<String, V> {
    let moving: Vec<(&str, &str)> = own.into_iter().filter(|(from, to)| from != to).collect();
    let moved: Vec<Option<V>> = moving.iter().map(|(from, _)| table.remove(*from)).collect();
    for ((_, to), value) in moving.into_iter().zip(moved) {
        match value {
            Some(value) => {
                table.insert(to.to_owned(), value);
            }
            None => {
                table.remove(to);
            }
        }
    }
    table
}
