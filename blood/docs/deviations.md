---
description: Intentional differences between the Blood implementation and the TypeScript reference, and their reasons.
binds: blood
---

# Deviations

| Area | Difference | Reason |
| --- | --- | --- |
| Agent hooks | The application states whether it is a source build, and says it is when it leaves that out, so every install prints the note about it. | Nothing in a Blood program says how it was built. |
| Colors | The terminal is never asked for its background. It is known from `--background`, the application's policy, `COLORFGBG` or a Linux console, and is taken as dark otherwise. | The answer arrives in raw mode, and entering that mode through `std` drops what an operator already typed ahead. |
| Commands | The rule that one option needs others is the attribute `require`. | `requires` is a keyword in Blood, and its own command-line library uses `require`. |
| Completion | Values that an author's code offers come from one layer of `loom.completion.Completer`, asked by Command and input. There is no named hint for them, and so no diagnostic for a name nobody declared. | Blood does not store functions. |
| Completion | A refresh after a self-update shows what the new program wrote when it ends, not while it runs. | `std` offers a child's output whole, or hands it the terminal with no record of it. |
| Completion | Whether a startup file belongs to someone else is found by setting the mode it already has. Root is never refused, so a run as root changes another user's file. The reference prints the line to add. | `std` does not tell a file's owner. |
| Completion | `install` refuses a script path that holds a line break. | The line it would add to a startup file would be several, and no later run could find it again. |
| Completion | A startup file reached by another path than the recorded one, as through a link, keeps its recorded path and its one line. | The reference compares the paths as they are written, and would remove the line it had just found. |
| Configuration | A YAML directive with a non-ASCII name reports its column in characters. | The Rust reader counts bytes there, and an editor counts characters. |
| Configuration | The application says what its file holds with a layer of `loom.config.Schema`, and an action reads the rest with `loom.config.read<T>`, so a wrong file is reported when the action asks for it. | A plugin is a layer, and a layer cannot be generic over the application's type. |
| Configuration | A link to a key is checked only against the plugins inside `loom.config.Plugin`. | A layer does not see the layers that wrap it. |
| Configuration | A YAML file whose aliases expand past 16 MiB reads the excess as null. | A small file could otherwise use all memory, and an allocation failure in Blood ends the process. |
| Configuration | A file with so many wrong values that reading them one by one would take seconds loses the whole key that holds them, and in the end every key. | Blood's decoder stops at the first wrong value, so each one costs another reading of the file. |
| Dotenv | A file whose values refer to each other until they pass 1 MiB beyond twice the file's own length is skipped with a warning. | A file of 243 bytes could otherwise use all memory, and an allocation failure in Blood ends the process. |
| External commands | A program is found by its mode bits, and the search moves on from one the system then refuses to start for this user. | Asking ahead, with `access(2)`, needs native code in Blood. |
| External commands | On Windows the plugin runs nothing and the unknown command is reported. | Nothing here has run on Windows. |
| Help | Opening a long page in a pager is a layer of its own, `loom.help.Paging`. | It starts programs, and an application that does not page should not have to grant that. |
| Help | A fact with the wrong shape, such as an example with no command, fails when the page is asked for. The reference rejects it at the declaration. | Facts are plain data on the graph until something reads them. |
| Inputs | An option that takes several words is a field whose type is a tuple, such as `Option<(u64, u64)>`, so each word can have its own type. | A tuple is how Blood says "exactly these". The reference takes a count and one validator. |
| Inputs | An enum with `@derive(loom.Value)` is a closed set of words. | An exhaustive `match` then covers each one. The reference lists the words for `oneOf`. |
| Installation | Every step is flushed to disk before the next relies on it, so a run survives a power cut as well as a kill. It costs several flushes per file. | The reference leaves flushing to the system. An operator's files are worth the wait. |
| Installation | Checking that a folder can be written creates an empty file there and removes it. A kill between the two leaves the empty file. | Asking the system directly, with `access(2)`, needs native code in Blood. |
| Installation | JSON nested more than 500 levels deep counts as broken. | Reading it deeper could overflow the stack. |
| Invocation by name | An action has no `invoke`. It calls another Command's function directly, which skips the plugins. MCP and embedding hosts still run every plugin. | A layer sees only the layers inside it, so an application cannot call the plugins that wrap it. |
| Localization | A phrasebook is data: a sentence's id and a text with named placeholders, such as `Unbekannte Option {spelling}.` A phrase has to use every placeholder of the sentence. | Blood does not store functions. |
| Localization | Where the reference's function chooses between wordings, each wording has an id of its own, such as `.one` or `.several`. | A text cannot choose. |
| Localization | A mistake in any language's book ends every run. | It is found when the command graph is judged, whatever language the run is in. |
| Logging | An application logs through `std.Log`. `loom.LogLines` shows its events at `-v`. | It is Blood's own logging service, so a program's other libraries reach the same lines. |
| Logging | `Records.trouble()` holds why the last lost record could not be written, in place of an `onError` callback. | Blood does not store functions. |
| Logging | There is no OpenTelemetry destination. An application adds its own layer of `std.Log`. | Any layer of `std.Log` already sees every event. |
| Logging | A record names a plugin by the event's `target`. | That is `std.Log`'s own field for who speaks. |
| Man pages | Two Commands that would share a page are reported on every run only when `loom.manpage.Plugin` sees both, and else when a page is written. | A layer does not see the layers that wrap it. |
| Markdown | Lists, quotes and emphasis nest at most 64 deep, and a marker past that is text. | Reading deeper could overflow the stack. |
| MCP | A client's calls run one at a time, in the order they came. Listing, `ping`, cancelling and progress still answer while one runs, and a queued call that is cancelled never starts. | An application's layers use services that Blood keeps on one thread, such as the environment and the terminal. |
| MCP | `loom.mcp.Plugin` is listed after every other plugin, and one listed after it is a fault. | A layer reaches only the layers inside it, and a tool call has to pass through every plugin. |
| MCP | An application lists `loom.mcp.Authorize.Anyone`, or its own layer of `loom.mcp.Authorize`. | Who may call is then written where the application is put together. |
| MCP | When stdin ends, the calls already received get 200 ms and then stop unanswered. | Rust runs each call up to its first wait, which a Blood task cannot see. |
| MCP | Blood's own `mcp` package is not used. | It matched none of the 13 shared cases it was tried on: it orders the fields of a reply in its own way and has its own error sentences. |
| Plugins | The last plugin listed in `provide { .. }` is the outermost; the reference runs the first one outermost. | The compiler stacks layers of one service left to right, and Blood authors read every layer list that way. |
| Plugins | An application edits a plugin's options with the layer `loom.Edits`, listed last, rather than on the plugin's value. | A plugin is a layer, so it has no value to call a method on. |
| Plugins | A wrong edit, such as one that names no option, ends every run with its sentence and exit code 1. | There is no Developer Diagnostic with a source location yet, which is listed under Gaps. |
| Plugins | `Graph.order_commands` puts the root's Commands in an order of the application's own. | The order plugins are listed in says which one wraps which, and that is not always the order a page should show. |
| Plugins | A plugin claims an unknown long option with the operation `claim`. One it keeps for itself is in `Parsed.claimed`. | The reference's hook keeps the value in its own closure. |
| Prompts | Progress shows while a closure runs: `loom.prompts.progress(..) { line => .. }`. The reference returns a line the author ends. | A line nobody ends cannot exist, and the closure gives the spinner the thread it turns on. |
| Prompts | Under `main_with_args`, Ctrl-C during progress closes the lines and ends the process. Under `main_on_signals` the work unwinds first. | The same choice as for any other work. |
| Prompts | Ctrl-\ at a question also turns bracketed paste off before the process ends. | The reference leaves it on, and the shell then shows stray characters around pasted text. |
| Results | A view is data in the command graph, such as `.Table { view }`. A cell or an item that depends on other fields is computed as a field of the row before it is shown. | Blood does not store functions, so a view cannot hold one. |
| Results | An empty list of table columns or record fields shows every key. | The reference shows nothing, which no author would ask for, and the empty list is Blood's default. |
| Self-update | There is no attestation setting. Downloads are checked against `SHA256SUMS` alone. | Blood has no Sigstore package. |
| Self-update | The application's `main` supplies the HTTPS client and a TLS backend. The package itself lists the host access that Blood's `http` package asks for, which is the one exception to `caps: []`. | Blood refuses a dependency whose access exceeds the package's own, and its libraries never choose a TLS backend. |
| Self-update | A page of text may hold 16 MiB and a program 1 GiB. More reads as no response. | A response without end would use all memory, and an allocation failure in Blood ends the process. |
| Self-update | Checking that a folder can be written creates an empty file there and removes it, under `--check` too. | Asking the system directly, with `access(2)`, needs native code in Blood. |
| Service | `id`, `stat` and `chown` are run for user ids and file owners. A `chown` that fails is named as that call. | `std` tells neither without native code. |
| Service | `Settings.copy_env` names the variables to copy from the operator's environment, and refuses a value that is not valid UTF-8. | A list of names is data, where the reference takes a function. |
| Service | The words a service runs with are checked when a Command of the plugin runs, so help still answers when they are wrong. | A plugin sees only the Commands of the layers inside it while the graph is built. |
| Service | A record that lists a file the plugin could not have written is refused. | Each name in it becomes a word of a service manager's command line. |
| Service | A folder for a system service's logs is built beside its path, given to the account and then renamed into place. | A run that stops partway then leaves no folder or a finished one, and never one that belongs to the wrong user. |
| Service | The account itself creates its log files, through `runuser` or `sudo -u`. | Blood can only name a file to `chown` by its path, and in a folder the account owns, the account could swap the file first. |
| Service | A missing log folder whose path holds `..` is not created, and `install` notes it. | Who could change such a path cannot be told before it is there. |
| Signals | Ctrl-C ends the process at once unless `main` calls `loom.main_on_signals`, which gives the work 500 ms to unwind. The reference always does. | Blood's own HTTP server offers the same pair, `serve` and `serve_on_signals`. Listening costs a thread, half a millisecond at each start, and the right to send signals, and most Commands have nothing to put back. |
| Signals | There is no `onShutdown`. `defer` restores what a run changed, and work that is cut off after its 500 ms restores nothing. | `defer` is how Blood code cleans up, and a stored handler would be a stored function. |
| Signals | Work that is cut off exits with 129, 130, 131 or 143 rather than by the signal itself, so a shell loop around it goes on. Work that unwound ends by the signal. | The thread that runs the work still holds the signal back, and only that thread can let it through. |
| Signals | Under `nohup`, `loom.main_on_signals` does not listen for a closed terminal, so the work goes on. On macOS nothing says that the signal is ignored, and there it ends the run. | An operator who types `nohup` asks for exactly that. |
| Skills | Files that are loaded rather than embedded come from one layer of `loom.skills.Loader`, asked by the skill's name. | Blood does not store functions. |
| Skills | An application cannot replace the text of a `status` view, here or under `hooks`. | A view is data, so it holds no function. |
| Skills | An application calls `loom.skills.refresh` from its own `AfterReplace` layer after a self-update. | A ready-made layer would bring the network access of self-update into every application that has skills. |
| Styles | One padded frame adds at most 1,048,576 columns to a line. | A mistaken width would otherwise use all memory, and an allocation failure in Blood ends the process. |
| Validators | A validator is a type that implements `loom.Value`, or a function an author calls from one. There is no `pipe` or `createValidator`. | Blood does not store functions, and its own libraries read values through a trait on the type. |
| Validators | A wrong setting, such as a minimum above its maximum, traps with `assert` when the value is read. The reference raises a Developer Diagnostic at the declaration. | A plain function has no declaration to report on. The `_valid` and `_fault` functions let the derive check settings first. |
| Validators | `DateTime` keeps the date, the time and the offset that were written, and `instant_in` applies a time zone. | Reading a value is pure, so it cannot ask the host for its zone. |
| Validators | A `text` pattern takes no backreference and no lookaround. | Blood's `regex` package has neither, and matches in linear time. |

## Gaps

Known differences that are not intended. Each leaves this list when it is fixed.

- An issue an author words has no id, so a program can tell only Loom's own kinds of rejection apart.
- A declaration mistake found while the layers declare prints one sentence. The reference prints a Developer Diagnostic with the declaration, the finding and a correction.
- There is no time zone validator.
- Installation refuses a state folder whose path is not valid UTF-8. Rust keeps the original bytes.
- A power cut while a line is added to a startup file can leave part of that line. The next install adds the whole one, and nothing else in the file changes.
- Keys typed after one question closes and before the next one opens are lost, because changing the terminal's mode drops them.
- While an external editor is open, a signal sent to the application waits until the editor exits.
- A progress line keeps the width the terminal had when it opened.
- Prompts have no view overrides, and a child program's output cannot stream into a progress log.
- There is no `onSuspend` or `onResume`. Questions handle Ctrl-Z themselves.
- Reading piped input does not end when the run is cancelled, so Ctrl-C there waits out the 500 ms.
- A log that a first run under `sudo` creates belongs to root, and the operator's later runs cannot append to it. Logging has no `user` and `group` settings. `std` can neither read nor change a file's owner.
- A log file variable that names a file in a folder nobody may write to is found out at the first record, not at the start.
- The installation library logs for several plugins and under none of their names, so its records name no plugin.
- A `ZDOTDIR` that is not valid UTF-8 is refused, where the reference prints the line to add.
- `pwsh` counts as installed when any execute bit is set on it, whoever it is for.
- `hooks install` refuses a program whose own path is not valid UTF-8 without naming it, and `hooks status` shows its word empty.
- A mistake in the declaration of hooks or skills prints its sentence in a distributed build too, where Rust hides it from operators.
- `service install` has no note about the group of a log file, because logging has no `group` setting.
- A kill between creating a system service's output file and giving it to the account leaves a file that the next install refuses by name. The reference does the same.
- The service plugin has never run on macOS or with a real service manager.
- A layer that decides `loom.mcp.Authorize` runs on the task that serves every connection, so a slow one delays every client.
- A time zone given to the MCP server is refused, because nothing here knows zones by name.
- A folder that has a write bit for anyone passes as writable, because `std` cannot ask whether it is writable for this user. The write itself then fails.
- A variable that is not valid UTF-8 does not reach an external command when a plugin added a variable to the run.
- These speak English in every language: completion, man pages, installation, skills, agent hooks, service, self-update, prompts, logging and MCP.
- A log line is translated by its English text, so two lines with the same text are translated alike.
