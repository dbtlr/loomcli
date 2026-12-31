// @module-tag docs
/*
 * The plugin pack's voice test. Every sentence a plugin says to an operator lives
 * in the `messages.ts` of its folder, and the files at the top of `src`, which several plugins
 * share, keep theirs in `src/messages.ts`. This test holds those modules to the banned words of the
 * voice page and rule 5's escaping, the rest of the pack's sources to gathering, and every source
 * file to rule 6's ban on outside text, so a caller's read is pinned with its reason. An issue's
 * `message`, which a validator or a value an option cannot take reports, the text of a tool
 * execution error the MCP plugin's server returns, and the sentence self-update's `fatal(...)` and
 * `conflict(...)` and the skills plugin's `directoryProblem(...)` each wrap in a failure, are routes
 * a sentence takes to the operator too.
 */
import { expect, test } from 'vite-plus/test';

import { voiceReport } from '../../../scripts/test-voice.js';
import type { PlainText, VoiceExceptions, VoiceSinks } from '../../../scripts/test-voice.js';

/** The pack's sources, which every check reads. */
const src = new URL('../src/', import.meta.url);

/**
 * An issue's `message`, the MCP server's `text(...)` content of a tool execution error, and the
 * plugins' own wrappers that build a failure around a sentence.
 */
const sinks: VoiceSinks = {
  calls: ['conflict', 'directoryProblem', 'fatal', 'text'],
  properties: ['message'],
};

const textRule =
  "A text rule's sentence is an extension schema's refusal, which addresses the author under a Developer Diagnostic.";

/** A read of a validator's issue sentence, which the configuration plugin repeats. */
const issue =
  "An issue's sentence is its validator's, which the plugin repeats after the option's name as the validator wrote it.";

/** A read that carries a cause on to a failure and quotes nothing. */
const carried = 'The cause is carried on to the failure that wraps it, and no sentence quotes it.';

/** A read of a text rule's own sentence, which is no error's text. */
const ruleSentence = `A text rule's own sentence, not an error's text. ${textRule}`;

/** A help fact's value, which help-cells already put on one line and the view escapes for its style. */
const oneLined =
  "The value is the help page's own one-line form of declared text, which the view escapes for its style; escaping its control characters here would change the bytes help prints.";

/**
 * The pack's known exceptions. An issue's sentence is its validator's, which the configuration
 * plugin repeats after the option's name as the validator wrote it, as core does, under
 * docs/core/validation.md's Issues and validator failures. A text rule's sentence refuses a fact an
 * author declares on a Command or a plugin, so it never reaches an operator. Outside the message
 * modules, the pack reads an issue's sentence to repeat it, a failure's own message to print it, a
 * text rule's sentence, a log event's text, and a cause to carry it on.
 */
const exceptions: VoiceExceptions = {
  escaping: {
    'agent-hooks/messages.ts': {
      '${String(file.column)}': {
        reason: 'A column number the scan of the file counts.',
        sites: 1,
      },
      '${String(file.line)}': { reason: 'A line number the scan of the file counts.', sites: 1 },
    },
    'agent-hooks/wording.ts': {
      '${child}': {
        reason: "One of the three fixed names of the group's children.",
        sites: 2,
      },
    },
    'config/messages.ts': {
      '${issueSentence}': { reason: issue, sites: 1 },
      '${noFileFound}': {
        reason:
          'The fixed `-v` sentence the module declares, which the notice opens with and which repeats no value.',
        sites: 1,
      },
    },
    'help/messages.ts': {
      '${command}': {
        reason:
          'The command a closing hint names, which help-page styles, escapes, and keeps on one line before it reaches the sentence.',
        sites: 2,
      },
      '${message}': { reason: oneLined, sites: 1 },
      '${noun}': {
        reason:
          "The noun of a binding fact, a phrase of this module or the man page's English for it.",
        sites: 1,
      },
      '${path}': {
        reason:
          'The routed path of declared names, written as a literal that the view escapes for its style.',
        sites: 1,
      },
      '${values}': {
        reason:
          'The accepted values, each already listed as written or as its escaped JSON string by help-accepted.',
        sites: 1,
      },
      '${value}': { reason: oneLined, sites: 2 },
    },
    'self-update/messages.ts': {
      '${command}': {
        reason:
          "The command is rendered and escaped by `upgradeCommandLine` in the plugin's wording module before it reaches the sentence.",
        sites: 2,
      },
    },
    'service/messages.ts': {
      '${String(group)}': { reason: 'A numeric group ID the author set.', sites: 2 },
    },
    'skills/messages.ts': {
      "${declared.map(escapeControlCharacters).join(', ')}": {
        reason: 'The declared skill names, each escaped for the plain text of an input failure.',
        sites: 2,
      },
      '${install}': {
        reason:
          'The install step is built from fixed spellings and escaped application, skill, target, and root values.',
        sites: 7,
      },
      "${skills.map(shown).join(', ')}": {
        reason: 'The declared skill names, each passed through shown.',
        sites: 1,
      },
      "${steps.map(shown).join(' and ')}": {
        reason: 'The composed steps, each passed through shown.',
        sites: 1,
      },
      '${where}': {
        reason: 'Fixed words, or the target passed through shown.',
        sites: 2,
      },
    },
    'skills/wording.ts': {
      '${agent}': {
        reason: 'A fixed option spelling followed by the escaped target.',
        sites: 1,
      },
      '${directory}': {
        reason: 'A fixed option spelling followed by the root passed through shown.',
        sites: 1,
      },
      '${first.install}': {
        reason: 'The step this function composed from escaped application and skill names.',
        sites: 1,
      },
      '${force}': {
        reason: 'The `--force` spelling of `skills install`, already escaped.',
        sites: 2,
      },
      '${install}': {
        reason: 'The step this function composed from escaped application and skill names.',
        sites: 1,
      },
      '${project}': {
        reason: 'A space and the escaped `--project` spelling, or nothing.',
        sites: 1,
      },
      "${skills.map(escapeControlCharacters).join(' ')}": {
        reason: 'The skill names, each escaped for the plain text of a step.',
        sites: 1,
      },
    },
  },
  gathering: {
    'lines.ts': {
      "'Supply Markdown that holds a character other than whitespace.'": {
        reason: textRule,
        sites: 1,
      },
      "'Supply one line that holds a character other than whitespace.'": {
        reason: textRule,
        sites: 1,
      },
      "'Supply prose whose every line holds a character other than whitespace.'": {
        reason: textRule,
        sites: 1,
      },
    },
    'self-update/request.ts': {
      '`The request for ${escapeControlCharacters(url)} failed: ${escapeControlCharacters(kind)}.`':
        {
          reason:
            "The text is the message of the internal `RequestError`, which the operator never reads: the action catches it and says `requestFailed`. It is an error's own text and stays in English.",
          sites: 1,
        },
    },
  },
  'outside-text': {
    'config/drop.ts': {
      '?.message': {
        reason:
          "The schema's issue sentence, quoted in the Developer Diagnostic that tells the author the configuration schema rejects an empty file.",
        sites: 1,
      },
      'issue.message': { reason: issue, sites: 1 },
    },
    'config/source.ts': { 'issue.message': { reason: issue, sites: 2 } },
    'help/extension.ts': {
      'lineRule.message': { reason: ruleSentence, sites: 1 },
      'markdownRule.message': { reason: ruleSentence, sites: 1 },
    },
    'logging/error.ts': { 'detail.cause': { reason: carried, sites: 1 } },
    'logging/otel.ts': {
      'defect.message': {
        reason:
          "Core's defect detail is exported as the exception message, not worded as an operator sentence.",
        sites: 1,
      },
      'defect.stack': {
        reason:
          "Core's defect stack is exported as exception detail, not worded as an operator sentence.",
        sites: 2,
      },
      'event.message': {
        reason: "A log event's template is exported unchanged as the OpenTelemetry body.",
        sites: 1,
      },
    },
    'logging/record.ts': {
      'event.message': {
        reason:
          "A log event's template, written unchanged into its log record; core renders it at -v.",
        sites: 1,
      },
    },
    'manifest/extension.ts': {
      'lineRule.message': { reason: ruleSentence, sites: 1 },
      'markdownRule.message': { reason: ruleSentence, sites: 1 },
    },
    'mcp/extension.ts': { 'proseRule.message': { reason: ruleSentence, sites: 1 } },
    'refresh.ts': {
      'error.message': {
        reason:
          "The error's message is a field of the refresh's warn log event, recorded and shown at -v.",
        sites: 1,
      },
    },
    'self-update/attestation/trust-root.ts': {
      'error.cause': {
        reason:
          "A TUFError's cause is read to test what it is, by its class and its statusCode, code, and path, which tell the trust-root faults apart; no sentence quotes it.",
        sites: 1,
      },
    },
    'self-update/plugin.ts': {
      'blocked.cause': { reason: carried, sites: 1 },
      'error.cause': { reason: carried, sites: 1 },
    },
    'self-update/request.ts': { 'options.cause': { reason: carried, sites: 1 } },
    'skills/extension.ts': { 'markdownRule.message': { reason: ruleSentence, sites: 1 } },
    'suggestions/plugin.ts': {
      'issue.message': {
        reason:
          "The validator issue sentence, read for whether it spans several lines and repeated as `issuePhrase(issue) ?? issue.message`, which the suggestions hook replaces inside its line of core's failure.",
        sites: 2,
      },
    },
  },
};

const inputFailure =
  "An InputError's sentence or issue, which core or the suggestions view escapes whole.";

const refreshLine = 'The refresh writes the line to stderr itself, so it never enters marked text.';

const protocol = "The text answers an MCP client's request, so it never enters marked text.";

const pageLine = 'The help page escapes the line whole, and the man page writes it as roff.';

const viewRow = 'The text view escapes the row whole.';

const note = 'The JSON view prints the note as it is, and the text view escapes it whole.';

/**
 * The pack's plain text. Every other sentence is a FatalError's, a lane message, or a hint.
 * `managerMissing` and `installedAsSystemNote` are status notes too, and repeat only names the author
 * or Loom chose.
 */
const plain: PlainText = {
  'agent-hooks/messages.ts': {
    missingHookNote: note,
    modifiedHookNote: note,
    staleHookNote: note,
    unrecordedHookNote: note,
  },
  'agent-hooks/wording.ts': { plainChildWords: note },
  'completion/messages.ts': { completionNotRefreshed: refreshLine, shellUnknown: inputFailure },
  'config/messages.ts': {
    brokenFileLine: inputFailure,
    exclusiveFileOptions: inputFailure,
    filledOptionLine: inputFailure,
    namedFileFailure: inputFailure,
    namedFileIssue: inputFailure,
    placeOf: inputFailure,
    position: inputFailure,
    quotedSpellings: inputFailure,
    stopped: inputFailure,
    unknownKeyLine: inputFailure,
    valueLine: inputFailure,
  },
  'external-commands/wording.ts': 'A field of a log event, which the log line escapes whole.',
  'format/messages.ts': {
    fieldsNeedEncoding: inputFailure,
    fieldsWithoutSelector: inputFailure,
    formatIssue: inputFailure,
    shownNames: inputFailure,
    shownOption: inputFailure,
    viewsAnd: inputFailure,
    viewsOr: inputFailure,
  },
  'manpage/messages.ts': { manpagesNotRefreshed: refreshLine },
  'mcp/messages.ts': {
    argumentsNotObject: protocol,
    unknownTool: protocol,
    unlistedArgument: protocol,
  },
  'messages.ts': {
    exclusiveGroup: pageLine,
    joined: pageLine,
    oneRequiredGroup: pageLine,
    requiredTogetherGroup: pageLine,
    requiresGroup: pageLine,
  },
  'self-update/messages.ts': {
    channelConflict: inputFailure,
    channelConflictIssue: inputFailure,
    refreshNoticeConflict: inputFailure,
  },
  'service/messages.ts': {
    callUnreadableNote: note,
    installedAtLogin: viewRow,
    installedNext: viewRow,
    installedStarted: viewRow,
    installedUnitRow: viewRow,
    lingerNote: note,
    logAboveLogNote: note,
    logBesideOutputNote: note,
    logFileRow: viewRow,
    logGroupNote: note,
    logUnwritableNote: note,
    noSessionNote: note,
    outputFileRow: viewRow,
    rootProgramNote: note,
    timedOutNote: note,
  },
  'skills/messages.ts': {
    directoryMissing: inputFailure,
    directoryUnavailable: inputFailure,
    directoryUnavailableIssue: inputFailure,
    directoryWithoutProject: inputFailure,
    directoryWithoutProjectIssue: inputFailure,
    globalSkillModified: note,
    globalSkillOutdated: note,
    globalSkillUnmanaged: note,
    projectSkillUnmanaged: note,
    skillsNotRefreshed: refreshLine,
    unknownSkill: inputFailure,
    unknownSkillIssue: inputFailure,
  },
  'skills/wording.ts': note,
  'suggestions/messages.ts': "The plugin's failure view escapes its lines whole.",
};

test('every sentence the plugin pack says to an operator keeps the voice the voice test holds', async () => {
  await expect(voiceReport(src, exceptions, sinks, 'registry.ts', plain)).resolves.toEqual([]);
});
