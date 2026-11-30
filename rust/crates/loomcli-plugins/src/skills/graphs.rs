//! The skills declarations for live graphs, indexed by the identity of the built graph.

use std::sync::{Arc, Mutex, PoisonError, Weak};

use loomcli_core::__private::downgrade_graph;
use loomcli_core::CommandGraph;

use super::Declared;

struct Registration {
    graph: Weak<CommandGraph>,
    // The graph's application retains the plugin and its declaration while the graph is live.
    declared: Weak<Declared>,
}

static GRAPHS: Mutex<Vec<Registration>> = Mutex::new(Vec::new());

/// Remembers the declaration that built this graph without extending either lifetime.
pub(super) fn record(graph: &CommandGraph, declared: &Arc<Declared>) {
    let Some(graph) = downgrade_graph(graph) else {
        return;
    };
    let mut entries = GRAPHS.lock().unwrap_or_else(PoisonError::into_inner);
    entries.retain(|entry| entry.graph.strong_count() != 0);
    entries.push(Registration {
        graph,
        declared: Arc::downgrade(declared),
    });
}

/// Looks up the original graph allocation. An equal, copied graph has no registration.
pub(super) fn declaration(graph: &Arc<CommandGraph>) -> Option<Arc<Declared>> {
    let entries = GRAPHS.lock().unwrap_or_else(PoisonError::into_inner);
    entries
        .iter()
        .find(|entry| std::ptr::eq(entry.graph.as_ptr(), Arc::as_ptr(graph)))?
        .declared
        .upgrade()
}
