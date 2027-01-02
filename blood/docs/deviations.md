---
description: Intentional differences between the Blood implementation and the TypeScript reference, and their reasons.
binds: blood
---

# Deviations

| Area | Difference | Reason |
| --- | --- | --- |
| Plugins | The last plugin listed in `provide { .. }` is the outermost; the reference runs the first one outermost. | The compiler stacks layers of one service left to right, and Blood authors read every layer list that way. |
| Invocation by name | An action has no `invoke`. It calls another Command's function directly, which skips the plugins. MCP and embedding hosts still run every plugin. | A layer sees only the layers inside it, so an application cannot call the plugins that wrap it. |
| Self-update | There is no attestation setting. Downloads are checked against `SHA256SUMS` alone. | Blood has no Sigstore package. |
