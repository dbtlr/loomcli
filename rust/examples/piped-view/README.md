# Switch views when output is piped

Print a table for a person at a terminal and JSON Lines for a program that reads a pipe, from one result and with no terminal check in the action.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `parcels` with a serializable `Parcel` struct, one rows result whose first view is a `table`, and an action that emits two fixed rows with `out.results`. The call `.piped_view("jsonl")` names the [piped view](../../../docs/glossary.md#output): the view that prints when standard output is not a terminal. `format()` in the application's plugins adds that `jsonl` view and the `--format` option. The action passes the rows and never asks where they go.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust`. Every command exits with 0 and prints to standard output.

In a terminal, the command prints the table:

```sh
cargo run -q -p piped-view
```

```text
parcel  city    status
PX-104  Lisbon  in transit
PX-221  Oslo    delivered
```

Pipe the same command to `cat`, and it prints one JSON object per line. A redirect to a file gets the same lines:

```sh
cargo run -q -p piped-view | cat
```

```text
{"city":"Lisbon","parcel":"PX-104","status":"in transit"}
{"city":"Oslo","parcel":"PX-221","status":"delivered"}
```

The operator can name a view with `--format`, and that choice wins in both places. This asks for the table in a pipe:

```sh
cargo run -q -p piped-view -- --format table | cat
```

```text
parcel  city    status
PX-104  Lisbon  in transit
PX-221  Oslo    delivered
```

This asks for JSON Lines at a terminal:

```sh
cargo run -q -p piped-view -- --format jsonl
```

```text
{"city":"Lisbon","parcel":"PX-104","status":"in transit"}
{"city":"Oslo","parcel":"PX-221","status":"delivered"}
```

## Try this

Make a pipe receive one JSON array: change `.piped_view("jsonl")` to `.piped_view("json")` in `src/main.rs`. Run `cargo run -q -p piped-view | cat` again. `format()` also adds the `json` view, and the action is unchanged:

```text
[
  {
    "city": "Lisbon",
    "parcel": "PX-104",
    "status": "in transit"
  },
  {
    "city": "Oslo",
    "parcel": "PX-221",
    "status": "delivered"
  }
]
```

At a terminal, `cargo run -q -p piped-view` still prints the table.

## Reference

[Results](../../docs/guide/application.md#results) describes `piped_view`, and [Formatter](../../docs/guide/plugins.md#formatter) describes `--format`.
