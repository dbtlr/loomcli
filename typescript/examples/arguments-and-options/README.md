# Arguments and options in a greeting

Accept an argument and an option: greet the name an operator supplies, and let `--uppercase` change the result.

**Entry point:** [`src/main.ts`](src/main.ts) keeps the [Hello world](../hello-world/README.md) setup and adds two declarations before the action. `.argument('name', { default: 'world' })` declares a positional argument, and `.option('uppercase', { type: 'boolean' })` declares a Boolean option. Loom parses the command line and gives the action the typed values: `args.name` is a `string` and `options.uppercase` is a `boolean`.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/arguments-and-options`.

Greet the default name. Each command writes one line to standard output and exits with 0:

```sh
bun src/main.ts
```

```text
Hello, world!
```

Greet a name:

```sh
bun src/main.ts Ada
```

```text
Hello, Ada!
```

Add the option to change the result:

```sh
bun src/main.ts Ada --uppercase
```

```text
HELLO, ADA!
```

An operator may write the option before the name, so `bun src/main.ts --uppercase Ada` also prints `HELLO, ADA!`. With no name, `bun src/main.ts --uppercase` prints `HELLO, WORLD!`.

A second name is an error. Loom reports it on standard error and exits with 2, and the action does not run:

```sh
bun src/main.ts Ada Bob
```

```text
hello: The root Command accepts 1 argument. Remove the extra values.
```

## Try this

Change `Hello` in the greeting template `` `Hello, ${args.name}!` `` to another word, or add a second Boolean option such as `.option('shout', { type: 'boolean' })` and end the greeting with `!!!` when `options.shout` is set. Run the lesson again with `--shout`. The new option appears in `options` with its own type, and the action needs no parsing code.

## Reference

[Application declarations](../../../docs/core/application.md) describes `argument()` and how bare words fill arguments, and [Options](../../../docs/core/options.md) describes Boolean options.
