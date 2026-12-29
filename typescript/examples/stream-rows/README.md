# Stream rows as they become available

Print each row of a result as soon as the action produces it, as one line of JSON.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `bread` with a `Row` type and one `rows<Row>` result whose only view is `jsonlRows()`. The action passes `recipe()`, an `async function*`, to `out.results`. The generator waits 400 ms before it yields each of four fixed rows.

Two parts make the output incremental. `jsonlRows()` is a row view, so core writes each row as the source yields it. `out.results(recipe())` hands core the generator itself, not a finished array. A whole view, such as `table` or `json`, would collect every row before it printed.

## Run it

After the [setup](../README.md#set-up-once), run this from `typescript/examples/stream-rows`:

```sh
bun src/main.ts
```

The lines appear one at a time on standard output, about 400 ms apart, and the command exits with 0:

```text
{"step":"mix","time":"10 min"}
{"step":"knead","time":"8 min"}
{"step":"proof","time":"60 min"}
{"step":"bake","time":"35 min"}
```

## Try this

Add `{ step: 'cool', time: '30 min' },` to the `rows` array in `src/main.ts`, after the `bake` row. Run the command again. A fifth line arrives after the other four:

```text
{"step":"mix","time":"10 min"}
{"step":"knead","time":"8 min"}
{"step":"proof","time":"60 min"}
{"step":"bake","time":"35 min"}
{"step":"cool","time":"30 min"}
```

## Reference

[Row views](../../../docs/core/results.md#row-views) and [Emitting a result](../../../docs/core/results.md#emitting-a-result) describe how rows reach stdout, and the [formatter plugin](../../../docs/plugins/format.md) describes `jsonlRows()`.
