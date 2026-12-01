# Localization reference tests

| Reference test file | Status | Rust coverage |
| --- | --- | --- |
| `plugins-localization.test.ts` at `b1648f6c` | Partly ported | `localization.rs` checks the English help page without the plugin. Its comparison against translated help, the three other help translation cases, the format failure, the pack issue, the suggestions fix, and the authored heading with a pack phrasebook belong to LM-689. The TypeScript subpath declaration test has no Rust equivalent. Cargo features gate the plugin modules and their registry entries. |

`localization.rs` also tests installation through the plugin with multiple languages, repeated language settings, and the `iw_IL` alias. Core's `localization.rs` covers rendering and phrasebook order.
