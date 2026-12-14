# Read a file or stdin

Read one input from a file the operator names or, when none is named, from piped text, through the same handle.

**Entry point:** [`src/main.ts`](src/main.ts) declares an `Application` named `show` with one required `note` argument of `type: 'content'` and `stdin: true`. The action calls `text()` on the handle, which reads the file or the piped text, and prints the handle's `name` and the text. The folder holds [`note.txt`](note.txt), a one-line file to read.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/file-or-stdin`:

```sh
bun src/main.ts note.txt
```

A path names a file. Core checks that it exists and is readable before the action runs, and the handle's `name` is the path as typed. The application writes one line to standard output and exits with 0:

```text
note.txt: Loom reads this note from a file.
```

```sh
echo 'Piped words' | bun src/main.ts
```

No path is supplied and stdin is piped, so stdin supplies the value and the handle's `name` is `stdin`. The application exits with 0:

```text
stdin: Piped words
```

```sh
echo 'Piped words' | bun src/main.ts note.txt
```

A supplied path wins. The argument holds one value, so the file is read and the piped text is left alone. The application exits with 0:

```text
note.txt: Loom reads this note from a file.
```

```sh
bun src/main.ts missing.txt
```

A path that names no readable file fails before the action runs. The application writes one line to standard error and exits with 2:

```text
show: Argument "note": Expected a readable file that exists.
```

Typing `-` as the argument also reads stdin, so `echo 'Piped words' | bun src/main.ts -` prints the same line as the second command.

## Try this

Change `text.trim()` in `src/main.ts` to `text.trim().toUpperCase()`, then run the first two commands again. The handle reads the file and the piped text alike, so both lines print their text in capitals and keep their `note.txt` and `stdin` names.

## Reference

[Content inputs](../../../docs/core/validation.md#content-inputs) describes `type: 'content'`, `stdin`, the `-` spelling, and the handle's `name` and `text()`.
