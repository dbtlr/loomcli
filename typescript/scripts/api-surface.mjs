/** Package policies; entry paths always come from the package's exports map. */
export const surfacePackages = [
  {
    directory: 'packages/core',
    entries: {
      '.': {
        externalExports: {
          StandardJSONSchemaV1:
            'The Standard Schema contract follows @standard-schema/spec versions.',
          StandardSchemaV1: 'The Standard Schema contract follows @standard-schema/spec versions.',
        },
        forgottenExports: {
          ActionArgument:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          ActionInvoke:
            "Interface behind the action context's `invoke`, which defers the registration; the author calls `invoke`.",
          AfterAction: 'Default type-state parameter of the Command builder.',
          AnyConfigs:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          ApplicationBuilder:
            'Builder class behind the exported `Application`; the author names `Application`.',
          ApplicationConstructor: 'Constructor interface; the author writes `typeof Application`.',
          ArgumentExtensions:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          AttachedNames:
            'Type machinery that computes the exported `Plugin`; the author names `Plugin`.',
          BackgroundOption:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          BooleanFacts:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          CommandBuilder:
            'Builder class behind the exported `Command`; the author names `Command`.',
          CommandConstructor: 'Constructor interface; the author writes `typeof Command`.',
          ConditionalPresence:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          ContentInput:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          ContentReader: 'Members both `Content` variants share; the author names `Content`.',
          Controlled:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          CoreMessageModules:
            "Core's member of `MessagePackages`, which names each message module and so every sentence's name and parameters; the author names `MessagePackages` or `PhrasebookSentences<'@loomcli/core'>`.",
          DeclaredTypes:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Described:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          EditedConfigs:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          EditedNames:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          EnvironmentStyle:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          ExtensionCarrier:
            'Brand class behind the exported `ExtensionValue`; the author names `ExtensionValue`.',
          ExtensionRead:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          FailureEncodingDeclaration:
            'Declaration class behind the exported `FailureEncoding`; the author names `FailureEncoding`.',
          GlobalsOf:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Listed:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          MetByRegistration:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          MissingValueForm: 'Constructor parameter of a failure class only core constructs.',
          NameCarrier:
            'Type machinery behind the exported `AttachedCommand`; the author names `AttachedCommand`.',
          NoHook: 'Type machinery that computes the exported `Plugin`; the author names `Plugin`.',
          NoIdentity:
            'Type machinery that computes the exported `Plugin`; the author names `Plugin`.',
          NodeFor:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Omission:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          OpenedGlobals:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          OptIn:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          OptionExtensions:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          OptionSetConstraint:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          OptionSpelling:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          OptionValue:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          OverrideDeclaration:
            'Declaration class behind the exported `ViewOverride`; the author names `ViewOverride`.',
          PathParameter:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          PathValues:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          PersistentProvider:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          PluginDeclaration: 'Class behind the exported `Plugin`; the author names `Plugin`.',
          Presence:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          PresenceRuleKey:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          ReadsOwnOptions:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          RegisteredGlobals:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          RegistrationShape:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          RegistrationVisible:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Reset: 'Reset member names of `style`; the author calls the members by name.',
          ResultMethod:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          RgbArguments:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          RootStyle: 'Type of the exported `style`; the author writes `typeof style`.',
          SetEdits:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          SetNames:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          ShortAlias:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          StatedOptionValues:
            'One arm of the exported `OwnOptionValues`; the author names `OwnOptionValues`.',
          StringOptionNode:
            'One variant of `OptionNode`; the author narrows `OptionNode` by its kind.',
          TranslationDeclaration:
            'Declaration class behind the exported `Translation`; the author names `Translation`.',
          UneditedNames:
            'Type machinery that computes the exported `OptionSet`; the author names `OptionSet`.',
          Unmarked:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          UnmarkedStringOption:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          ValueOf:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          WholeNumbersBelow:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          colors: 'Constant behind an exported type union; the author names the union.',
          firstReserved: 'Constant behind an exported type union; the author names the union.',
          modifiers: 'Constant behind an exported type union; the author names the union.',
          pastStatus: 'Constant behind an exported type union; the author names the union.',
          reservedCallableNames:
            'Constant behind an exported type union; the author names the union.',
          tokens: 'Constant behind an exported type union; the author names the union.',
        },
      },
    },
    // `node` is the reference to Node's own typings, which a declaration that names a stream needs.
    modules: ['node', 'node:*', '@standard-schema/spec'],
  },
  {
    directory: 'packages/plugins',
    entries: {
      './agent-hooks': {
        forgottenExports: {
          MatchedAgentHook: 'Variant of the exported `AgentHook`; the author names `AgentHook`.',
          UnmatchedAgentHook: 'Variant of the exported `AgentHook`; the author names `AgentHook`.',
        },
      },
      './background': {
        forgottenExports: {
          options:
            'Constant behind the exported `BackgroundOptions`; the author names `BackgroundOptions`.',
        },
      },
      './color': {
        forgottenExports: {
          options: 'Constant behind the exported `ColorOptions`; the author names `ColorOptions`.',
        },
      },
      './config': {
        forgottenExports: {
          EveryKeyOptional:
            'Type machinery behind the exported `EmptyFileGuard`; the author names `EmptyFileGuard`.',
          Short:
            'Fragment of an exported option or argument configuration; the author names the whole configuration.',
          options:
            'Constant behind the exported `ConfigOptions`; the author names `ConfigOptions`.',
        },
      },
      './help': {
        forgottenExports: {
          options: 'Constant behind the exported `HelpOptions`; the author names `HelpOptions`.',
        },
      },
      './interaction': {
        forgottenExports: {
          options:
            'Constant behind the exported `InteractionOptions`; the author names `InteractionOptions`.',
        },
      },
      './localization': {
        forgottenExports: {
          agentHooks:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          background:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          common:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          completion:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          config:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          dotenv:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          externalCommands:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          format:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          help: "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          installation:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          logging:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          manpage:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          mcp: "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          selfUpdate:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          service:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          skills:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          suggestions:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
          version:
            "One message module of the pack's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/plugins'>`.",
        },
      },
      './logging': {
        forgottenExports: {
          LoggingErrorDetail:
            'Parameter of the exported `LoggingError` constructor; the author passes an object literal.',
        },
      },
      './logging/extension': {
        forgottenExports: {
          LoggingErrorDetail:
            'Parameter of the exported `LoggingError` constructor, which a resolved file carries; the author passes an object literal.',
        },
      },
      './manifest': {
        forgottenExports: {
          options:
            'Constant behind the exported `ManifestOptions`; the author names `ManifestOptions`.',
        },
      },
      './plain': {
        forgottenExports: {
          options: 'Constant behind the exported `PlainOptions`; the author names `PlainOptions`.',
        },
      },
      './self-update/attestation': {
        forgottenExports: {
          AttestationSetting:
            'Exported from `@loomcli/plugins/self-update`, whose `attestation` setting takes it; the author passes the value `attestation()` returns.',
        },
      },
      './theme': {
        forgottenExports: {
          defaults:
            'Constant behind the exported `LoomThemeDefaults`; the author names `LoomThemeDefaults`.',
        },
      },
      './verbose': {
        forgottenExports: {
          options:
            'Constant behind the exported `VerboseOptions`; the author names `VerboseOptions`.',
        },
      },
      './version': {
        forgottenExports: {
          options:
            'Constant behind the exported `VersionOptions`; the author names `VersionOptions`.',
        },
      },
    },
    modules: ['node:*', '@loomcli/core', '@loomcli/validators', '@standard-schema/spec'],
  },
  {
    directory: 'packages/validators',
    entries: {
      '.': {
        forgottenExports: {
          AcceptedOutput:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          FirstOutput:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Fitted:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          Piped:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          StageOutput:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          StepFunction: 'One variant of `Step`; the author names `Step`.',
          common:
            "One message module of the package's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/validators'>`.",
        },
      },
    },
    modules: ['@loomcli/core', '@standard-schema/spec', 'node:*'],
  },
  {
    directory: 'packages/prompts',
    entries: {
      '.': {
        forgottenExports: {
          ChoiceDetails:
            'Fragment of an exported settings or choice type; the author names the whole type.',
          ChoiceList:
            'Fragment of an exported settings or choice type; the author names the whole type.',
          Link: 'Fragment of an exported settings or choice type; the author names the whole type.',
          LinkedChoices:
            'Fragment of an exported settings or choice type; the author names the whole type.',
          StringValue:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
          common:
            "One message module of the package's member of `MessagePackages`, read whole so the listed file shows every sentence's name and parameters; the author names `PhrasebookSentences<'@loomcli/prompts'>`.",
        },
      },
      './views': {},
    },
    modules: ['@loomcli/core', '@standard-schema/spec', 'node:*'],
  },
  {
    directory: 'packages/testing',
    entries: {
      '.': {
        forgottenExports: {
          MiddlewareInputs:
            'Fragment of the exported `MiddlewareValues`; the author names `MiddlewareValues`.',
          OptionalMembers:
            'Type machinery that computes a signature from type arguments; the author names the computed export.',
        },
      },
    },
    modules: ['@loomcli/core', '@standard-schema/spec', 'node:*'],
  },
  {
    directory: 'packages/eslint-plugin',
    entries: { '.': {} },
    // ESLint's and ESTree's types are what a lint plugin's rules plug into.
    modules: ['eslint', 'estree'],
  },
];
