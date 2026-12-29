# Stream rows as they become available

Print each row of a result as soon as the action produces it, as one line of JSON.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `bread` with a serializable `Row` struct and one rows result whose only view is `jsonl_rows()`. The action builds a stream that waits 400 ms before it gives each of four fixed rows, and passes it to `out.results` through `RowSource::stream`.

Two parts make the output incremental. `jsonl_rows()` is a row view, so core writes each row as the source gives it. `out.results(RowSource::stream(recipe))` hands core the stream itself, not a finished `Vec`. A whole view, such as `table` or `json`, would collect every row before it printed.

## Run it

After the [setup](../README.md#set-up-once), run this from `rust`:

```sh
cargo run -q -p stream-rows
```

The lines appear one at a time on standard output, about 400 ms apart, and the command exits with 0:

```text
{"step":"mix","time":"10 min"}
{"step":"knead","time":"8 min"}
{"step":"proof","time":"60 min"}
{"step":"bake","time":"35 min"}
```

## Try this

Add `Row { step: "cool", time: "30 min" },` to the `rows` array in `src/main.rs`, after the `bake` row. Run the command again. A fifth line arrives after the other four:

```text
{"step":"mix","time":"10 min"}
{"step":"knead","time":"8 min"}
{"step":"proof","time":"60 min"}
{"step":"bake","time":"35 min"}
{"step":"cool","time":"30 min"}
```

## Reference

[Results](../../docs/guide/application.md#results) describes rows results and `out.results`, and [Formatter](../../docs/guide/plugins.md#formatter) describes `jsonl_rows()`.
