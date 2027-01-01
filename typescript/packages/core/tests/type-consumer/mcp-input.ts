import { mcpInput } from '@loomcli/plugins/mcp/extension';
import type { McpExposure } from '@loomcli/plugins/mcp/extension';

// An option is described for an agent, opened or closed to a tool's caller, or excluded from every tool.
const described = mcpInput({ description: 'The file to read.' });
const exposures: readonly McpExposure[] = ['allow', 'deny', 'inherit'];
const exposed = exposures.map((exposure) => mcpInput({ exposure }));
const worded = mcpInput({ description: 'The file to read.', exposure: 'allow' });
const excluded = mcpInput({ exclude: true });

// @ts-expect-error TS2322: An excluded option has no property to describe, so a value never holds both.
const both = mcpInput({ description: 'The file to read.', exclude: true });

// @ts-expect-error TS2322: An excluded option has no property to expose, so a value never holds both.
const contradicted = mcpInput({ exclude: true, exposure: 'allow' });

// @ts-expect-error TS2322: Only `true` excludes an option.
const kept = mcpInput({ exclude: false });

// @ts-expect-error TS2322: An exposure is one of three words.
const unknown = mcpInput({ exposure: 'hide' });

export { both, contradicted, described, excluded, exposed, kept, unknown, worded };
