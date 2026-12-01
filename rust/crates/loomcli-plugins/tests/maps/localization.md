# Localization reference tests

| Reference test file | Status | Rust coverage |
| --- | --- | --- |
| `plugins-localization.test.ts` at `b1648f6c` and `bc4b6432` | 9 behavior cases ported | `localization.rs` covers English and translated help, the alias fact, the translated child hint, fallback headings, a format failure and issue, a suggestions fix, and an authored heading. The TypeScript subpath declaration test is inapplicable because Rust uses one crate registry with Cargo features for its entries and has no subpath declaration files. |
| `plugins-localization-folders.test.ts` at `b1648f6c` | 7 of 7 | `localization_folders.rs` runs the translated background, completion, dotenv, external commands, logging, man page, and service cases. The external command case runs on Unix because it checks executable file permissions. |
| `plugins-localization-labels.test.ts` at `b1648f6c` | 4 of 4 | `src/service/tests.rs` checks German and wide service labels through the view context. `localization_status.rs` checks skills and version label alignment on a mock process. |
| `plugins-localization-mcp-update-skills.test.ts` at `b1648f6c` | 3 of 3 | `localization_status.rs` covers localized MCP content with an English failure form, the self-update refusal with English fallback, and the skills note in text and JSON. The MCP session uses mock streams. |

`localization.rs` also tests multiple languages, repeated language settings, and the `iw_IL` alias. Core's `localization.rs` covers rendering and phrasebook order.
