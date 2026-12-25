/*
 * The unit files the plugin writes: a systemd unit on Linux and a launchd property list on macOS,
 * for a user or for an account of the system. Each is the contract's text with its values
 * substituted, ending in one newline. What a system unit names is read back from that text.
 */

const millisecondsPerSecond = 1000;

/** The resolved values for either platform's unit file. */
interface UnitValues {
  readonly label: string;
  readonly words: readonly string[];
  readonly workingDirectory: string;
  /** The account a system service runs as, absent for a user service. */
  readonly account?: string | undefined;
  readonly description: string;
  readonly environment: readonly (readonly [name: string, value: string])[];
  readonly output: string | undefined;
  readonly stopTimeout: number | undefined;
}

/** What a unit says of the account it runs as and the file its output goes to. */
interface UnitNames {
  readonly account?: string;
  readonly output?: string;
}

/** A value systemd expands no specifier in: every `%` doubled. */
function withoutSpecifiers(value: string): string {
  return value.replaceAll('%', '%%');
}

/** One systemd item, with quotes around the whole item and C-style escapes inside it. */
function systemdWord(word: string): string {
  const escaped = word.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`);
  return `"${withoutSpecifiers(escaped)}"`;
}

/** One `ExecStart` word, wrapped in `"` with `\`, `"`, and `$` escaped and `%` doubled. */
function execWord(word: string): string {
  return systemdWord(word.replaceAll('$', () => '$$'));
}

/** Environment assignments use systemd's item syntax and keep dollar signs literal. */
function environmentLine([name, value]: readonly [string, string]): string {
  const assignment = systemdWord(`${name}=${value}`)
    .replaceAll('\n', String.raw`\n`)
    .replaceAll('\r', String.raw`\r`)
    .replaceAll('\t', String.raw`\t`);
  return `Environment=${assignment}`;
}

/** The systemd unit that runs the words from the working directory and always restarts them. */
function systemdUnit(values: UnitValues): string {
  // The append directive consumes the rest of the line as a path, with no quote or escape parsing.
  const output =
    values.output === undefined
      ? []
      : [
          `StandardOutput=append:${withoutSpecifiers(values.output)}`,
          `StandardError=append:${withoutSpecifiers(values.output)}`,
        ];
  return [
    '[Unit]',
    `Description=${withoutSpecifiers(values.description)}`,
    'StartLimitIntervalSec=0',
    '',
    '[Service]',
    `ExecStart=${values.words.map(execWord).join(' ')}`,
    ...(values.account === undefined ? [] : [`User=${withoutSpecifiers(values.account)}`]),
    `WorkingDirectory=${withoutSpecifiers(values.workingDirectory)}`,
    'Restart=always',
    'RestartSec=10',
    'SuccessExitStatus=130 143',
    ...values.environment.map(environmentLine),
    ...output,
    ...(values.stopTimeout === undefined ? [] : [`TimeoutStopSec=${BigInt(values.stopTimeout)}ms`]),
    '',
    '[Install]',
    `WantedBy=${values.account === undefined ? 'default.target' : 'multi-user.target'}`,
    '',
  ].join('\n');
}

/** The XML entity of each character a property list value escapes. */
const entities: Readonly<Record<string, string>> = {
  '"': '&quot;',
  '&': '&amp;',
  "'": '&apos;',
  '<': '&lt;',
  '>': '&gt;',
};

/** A property list value with `&`, `<`, `>`, `"`, and `'` written as XML entities. */
function xmlText(value: string): string {
  return value.replaceAll(/["&'<>]/gu, (character) => entities[character] ?? character);
}

/** The launchd job that runs the words from the working directory and keeps them alive. */
function launchdPlist(values: UnitValues): string {
  const environment = values.environment.length
    ? [
        '  <key>EnvironmentVariables</key>',
        '  <dict>',
        ...values.environment.flatMap(([name, value]) => [
          `    <key>${xmlText(name)}</key>`,
          `    <string>${xmlText(value).replaceAll('\r', '&#13;')}</string>`,
        ]),
        '  </dict>',
      ]
    : [];
  const output =
    values.output === undefined
      ? []
      : [
          '  <key>StandardOutPath</key>',
          `  <string>${xmlText(values.output)}</string>`,
          '  <key>StandardErrorPath</key>',
          `  <string>${xmlText(values.output)}</string>`,
        ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${xmlText(values.label)}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...values.words.map((word) => `    <string>${xmlText(word)}</string>`),
    '  </array>',
    '  <key>WorkingDirectory</key>',
    `  <string>${xmlText(values.workingDirectory)}</string>`,
    ...(values.account === undefined
      ? []
      : [
          '  <key>UserName</key>',
          `  <string>${xmlText(values.account)}</string>`,
          '  <key>InitGroups</key>',
          '  <true/>',
        ]),
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <true/>',
    '  <key>ThrottleInterval</key>',
    '  <integer>10</integer>',
    ...environment,
    ...output,
    ...(values.stopTimeout === undefined
      ? []
      : [
          '  <key>ExitTimeOut</key>',
          `  <integer>${BigInt(Math.ceil(values.stopTimeout / millisecondsPerSecond))}</integer>`,
        ]),
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/** The names found in a unit, without the ones it lacks. */
function namesOf(account: string | undefined, output: string | undefined): UnitNames {
  return {
    ...(account === undefined ? {} : { account }),
    ...(output === undefined ? {} : { output }),
  };
}

/**
 * The directives of a systemd unit's `[Service]` sections by name, read as systemd reads them: white
 * space around a name and its value does not count, the last assignment wins, and one in another
 * section, such as the `[Install]` that ends the unit, is ignored.
 */
function directivesOf(unit: string): ReadonlyMap<string, string> {
  const directives = new Map<string, string>();
  const form = /^[ \t]*(?<name>[^\s=]+)[ \t]*=(?<value>.*)$/u;
  let section = '';
  for (const line of unit.split(/\r?\n/u)) {
    section = /^[ \t]*\[(?<section>.*)\][ \t]*$/u.exec(line)?.groups?.section ?? section;
    const { name, value } = form.exec(line)?.groups ?? {};
    if (section === 'Service' && name !== undefined && value !== undefined) {
      directives.set(name, value.replaceAll(/^[ \t]+|[ \t]+$/gu, ''));
    }
  }
  return directives;
}

/** The account and the output a systemd unit names, neither from an assignment that is empty. */
function namedInUnit(unit: string): UnitNames {
  const directives = directivesOf(unit);
  const valueOf = (directive: string, form: RegExp): string | undefined =>
    form.exec(directives.get(directive) ?? '')?.groups?.value?.replaceAll('%%', '%');
  return namesOf(
    valueOf('User', /^(?<value>.+)$/u),
    valueOf('StandardOutput', /^append:(?<value>.+)$/u),
  );
}

/** The text an XML value holds, each entity `xmlText` writes read back. */
function textOfXml(value: string): string {
  const characters = new Map(
    Object.entries(entities).map(([character, entity]) => [entity, character]),
  );
  return value.replaceAll(
    /&(?:quot|amp|apos|lt|gt);/gu,
    (entity) => characters.get(entity) ?? entity,
  );
}

/**
 * The account and the output a plist names, whatever white space sets its keys apart. The names of
 * the service's variables are keys too, so their dictionary is left out.
 */
function namedInPlist(plist: string): UnitNames {
  const keys = plist.replace(/<key>EnvironmentVariables<\/key>[ \t\r\n]*<dict>.*?<\/dict>/su, '');
  const valueOf = (key: string): string | undefined => {
    const found = new RegExp(`<key>${key}</key>[ \\t\\r\\n]*<string>(?<value>.*?)</string>`, 'su');
    const value = found.exec(keys)?.groups?.value;
    return value === undefined ? undefined : textOfXml(value);
  };
  return namesOf(valueOf('UserName'), valueOf('StandardOutPath'));
}

export type { UnitNames, UnitValues };
export { launchdPlist, namedInPlist, namedInUnit, systemdUnit };
