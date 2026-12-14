# Expose a command through the manifest and MCP

Give a read-only Command one bounded input, then read that bound from the command line, from the manifest, and from an MCP tool, with no agent client and no account.

**Entry point:** [`src/main.rs`](src/main.rs) declares an `Application` named `ruler` whose `RulerInputs` has one `--length` option that `integer().min(1).max(20)` bounds to 1 through 20. The `manifest()` and `mcp()` plugins in `.plugins` add `--manifest` and the `mcp` command, and `MCP_COMMAND` in `.extend` opts the root Command in as a tool and marks it read-only.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust/`. Pipes into `mcp` below end with `sleep 1` because the server stops reading when its input ends, so the pipe keeps the input open for a second while the answer arrives. `jq` selects and lays out the part of the JSON each command shows. Without it, look for that part in the full output.

With a valid length, the Command prints a ruler of that many dashes and exits with 0:

```sh
cargo run -q -p manifest-and-mcp -- --length 5
```

```text
-----
```

A length outside 1 through 20 fails before the action runs. The message is on standard error, and the exit status is 2:

```sh
cargo run -q -p manifest-and-mcp -- --length 21
```

```text
ruler: Option "--length": Expected a whole number from 1 through 20.
```

### The manifest

`--manifest` prints a JSON document that describes the application for an agent. It holds the application's name, exit codes, and global options, then the Command with its options. This command keeps only the `length` option's schema:

```sh
cargo run -q -p manifest-and-mcp -- --manifest | jq -c '.command.options[0].schema'
```

```text
{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"integer","minimum":1,"maximum":20}
```

The bound lives in the validator, and the manifest publishes it as JSON Schema.

### The MCP tool

`mcp` serves the opted-in Commands as tools of a [Model Context Protocol](https://modelcontextprotocol.io) server. A client sends one JSON-RPC message per line on standard input and reads one line per answer from standard output. Each message here carries the protocol version and the client's capabilities under `params._meta`, which is all the `2026-07-28` revision asks of a request, so no handshake comes first.

List the tools by sending a `tools/list` request:

```sh
(echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'; sleep 1) | cargo run -q -p manifest-and-mcp -- mcp | jq .
```

The answer, as `jq` lays it out, lists one tool named `ruler`, the application's name. Its `inputSchema` holds the same bound as the manifest, and `annotations` says the tool is read-only:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "resultType": "complete",
    "tools": [
      {
        "name": "ruler",
        "description": "Print a ruler of dashes.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "length": {
              "type": "integer",
              "minimum": 1,
              "maximum": 20,
              "description": "How many dashes to print."
            }
          },
          "required": [
            "length"
          ],
          "additionalProperties": false
        },
        "annotations": {
          "readOnlyHint": true,
          "openWorldHint": false
        }
      }
    ],
    "ttlMs": 0,
    "cacheScope": "private",
    "_meta": {
      "io.modelcontextprotocol/serverInfo": {
        "name": "ruler",
        "version": "1.0.0",
        "description": "Print a ruler of dashes."
      }
    }
  }
}
```

Call the tool by sending a `tools/call` request that names it and passes `arguments`. A tool's value lowers to the token the command line would get, so the string `"5"` used here and the number `5` both work:

```sh
(echo '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"ruler","arguments":{"length":"5"}}}'; sleep 1) | cargo run -q -p manifest-and-mcp -- mcp
```

```text
{"jsonrpc":"2.0","id":2,"result":{"resultType":"complete","content":[{"type":"text","text":"-----\n"}],"isError":false,"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"ruler","version":"1.0.0","description":"Print a ruler of dashes."}}}}
```

The text is what the command line printed. A call outside the bound fails the same way the command line does, as a tool result with `isError` set to `true`, and the server still exits with 0:

```sh
(echo '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"name":"ruler","arguments":{"length":"21"}}}'; sleep 1) | cargo run -q -p manifest-and-mcp -- mcp
```

```text
{"jsonrpc":"2.0","id":3,"result":{"resultType":"complete","content":[{"type":"text","text":"ruler: Option \"length\": Expected a whole number from 1 through 20.\n"}],"isError":true,"structuredContent":{"exitCode":2,"failure":{"code":"invalid-input","exitCode":2,"message":"Option \"length\": Expected a whole number from 1 through 20.","hints":[]}},"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"ruler","version":"1.0.0","description":"Print a ruler of dashes."}}}}
```

## Try this

Change `max(20)` in `src/main.rs` to `max(10)`. Run the same commands again. The bound is declared once, so every surface changes with it:

```sh
cargo run -q -p manifest-and-mcp -- --length 11
```

```text
ruler: Option "--length": Expected a whole number from 1 through 10.
```

The manifest's schema now ends in `"maximum":10`:

```sh
cargo run -q -p manifest-and-mcp -- --manifest | jq -c '.command.options[0].schema'
```

```text
{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"integer","minimum":1,"maximum":10}
```

The tool's `length` property changes the same way, and a `tools/call` with `"length":"11"` returns the new message with `isError` set to `true`:

```sh
(echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'; sleep 1) | cargo run -q -p manifest-and-mcp -- mcp | jq -c '.result.tools[0].inputSchema.properties'
```

```text
{"length":{"type":"integer","minimum":1,"maximum":10,"description":"How many dashes to print."}}
```

## Reference

The [agents guide](../../docs/guide/agents.md) describes the manifest and MCP serving, and the [plugins guide](../../docs/guide/plugins.md#projections-for-agents-and-tools) lists the `manifest` and `mcp` features that compile them.
