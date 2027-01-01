/** Calls of the `exposure` scenario's tool, shared by both transports, on a server whose environment holds `host`. */
const exposureCalls: readonly {
  readonly arguments: Readonly<Record<string, string>>;
  readonly failed: boolean;
  readonly text: string;
}[] = [
  { arguments: {}, failed: false, text: 'host/all\n' },
  { arguments: { workspace: 'client' }, failed: false, text: 'host/client\n' },
  ...['connection', 'account'].map((key) => ({
    arguments: { [key]: 'client' },
    failed: true,
    text: `Tool "read" takes no argument "${key}". Use a property its input schema lists.`,
  })),
];

const exposureEnvironment = { FIXTURE_CONNECTION: 'host' };

/** The input schema the tool lists: what the caller may supply, and nothing it must. */
const exposureSchema = {
  additionalProperties: false,
  properties: { workspace: { description: 'The workspace to read.', type: 'string' } },
  type: 'object',
};

export { exposureCalls, exposureEnvironment, exposureSchema };
