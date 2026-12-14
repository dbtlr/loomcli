# Render a structured result

Return two rows (a project and the language it is written in, named `stack`) once through the result API, and let the formatter plugin print them as a table, as JSON, as JSON Lines, or with only the fields you name.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `projects` with a `Row` type, one `rows<Row>` result whose only view is a `table`, and an action that emits two fixed rows with `out.results`. The action holds no formatting. The `table` view lays the rows out, and `format()` in the application's `plugins` adds `--format`, the `json` and `jsonl` views, and `--fields`.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/structured-result`. Each output below is what a pipe receives, which is what you see when you redirect or copy it. A terminal draws the same table at its own width.

The table is the default view and the command exits with 0:

```sh
bun src/main.ts
```

```text
project  stack
loom     TypeScript
norn     Rust
```

`--format json` prints the same rows as one JSON array:

```sh
bun src/main.ts --format json
```

```text
[
  {
    "project": "loom",
    "stack": "TypeScript"
  },
  {
    "project": "norn",
    "stack": "Rust"
  }
]
```

`--format jsonl` prints one JSON object per line:

```sh
bun src/main.ts --format jsonl
```

```text
{"project":"loom","stack":"TypeScript"}
{"project":"norn","stack":"Rust"}
```

`--fields` keeps the named keys of each row under `json` and `jsonl`:

```sh
bun src/main.ts --format jsonl --fields project
```

```text
{"project":"loom"}
{"project":"norn"}
```

`--fields` applies only to the formatter's `json` and `jsonl` output. Used under the table, it prints one line to standard error and exits with 2:

```sh
bun src/main.ts --fields project
```

```text
projects: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--format".
```

## Try this

Change `stack: 'Rust'` in `src/main.ts` to `stack: 'Go'`, then run the table and `--format jsonl` again. Every format shows the change, because the action emits the rows once and each view reads them:

```text
project  stack
loom     TypeScript
norn     Go
```

```text
{"project":"loom","stack":"TypeScript"}
{"project":"norn","stack":"Go"}
```

## Reference

[Results](../../../docs/core/results.md) describes `rows<Row>`, views, and `out.results`, and the [formatter plugin](../../../docs/plugins/format.md) describes `--format` and `--fields`.
