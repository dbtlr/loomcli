# Choose columns and alignment for a table

Show some fields of each row as the columns of a table, in the order you list them, with numbers aligned to the right.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `trails` with a `Trail` type, one `rows<Trail>` result whose view is a `table`, and an action that emits two fixed rows with `out.results`. The `columns` list of the `table` view names the `name`, `km`, and `climb` fields, in that order, and aligns the two numbers to the right. Each row also has a `region`, which the list leaves out. The action passes every field and holds no layout.

## Run it

After the [setup](../README.md#set-up-once), run this from `typescript/examples/table-columns`. The output below is what a pipe receives, which is what you see when you redirect or copy it.

The command prints the table and exits with 0. Each column is headed by its field name, and a column is left-aligned unless it asks for another alignment:

```sh
bun src/main.ts
```

```text
name        km  climb
Ridge Loop  12    640
Mill Path    4     85
```

## Try this

Put the `climb` column before the `km` column: in `src/main.ts`, change `columns: ['name', { align: 'right', key: 'km' }, { align: 'right', key: 'climb' }],` to `columns: ['name', { align: 'right', key: 'climb' }, { align: 'right', key: 'km' }],`. Run the command again. The columns change places, and the action is unchanged:

```text
name        climb  km
Ridge Loop    640  12
Mill Path      85   4
```

## Reference

[Table](../../../docs/plugins/pack-views.md#table) describes `columns`, headers, alignment, and how a table fits a narrow terminal, and [Declaring a result](../../../docs/core/results.md#declaring-a-result) describes `rows<Row>` and its views.
