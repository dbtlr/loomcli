// Acceptance plan: see packages/loom/tests/build.test.ts.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { childEnvironment, start } from '../../../scripts/test-process.js';
import { removeCreatedDirectories } from '../src/helpers/build.js';
import { executableOf, factsOf, hostTarget, probePackage, slow, until } from './build-helpers.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';
import { cli, execute, fixturePackage, loom, loomTimeout, snapshot } from './package.js';

// Ceil the toolchain's walks up from a fixture at the sandbox (see ./ceiling.ts).
vi.mock(import('node:fs'), async (importOriginal) => {
  const { ceiled } = await import('./ceiling.js');
  return ceiled(await importOriginal());
});

afterEach(() => {
  removeRoots();
});

test('a syntax error in the entry exits 1 and leaves the earlier output byte-identical', async () => {
  const root = probePackage();
  const runResult = await loom(root, ['build', '--target', 'node']);
  expect(runResult.status).toBe(0);
  put(root, 'dist/notes.txt', 'Not the build’s.\n');
  const before = snapshot(join(root, 'dist'));
  writeFileSync(join(root, 'src/main.ts'), 'const broken = ;\n');
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('src/main.ts');
  expect(snapshot(join(root, 'dist'))).toEqual(before);
  expect(readdirSync(root).toSorted()).toEqual(['dist', 'node_modules', 'package.json', 'src']);
});

test('a failed first build leaves no dist directory behind', async () => {
  const root = probePackage();
  writeFileSync(join(root, 'src/main.ts'), 'const broken = ;\n');
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.status).toBe(1);
  expect(readdirSync(root).toSorted()).toEqual(['node_modules', 'package.json', 'src']);
});

/**
 * Where a held Bun leaves the temporary file of a binary's compile: in its working directory, as a
 * Bun before 1.5 writes it, or beside the binary, as a Bun from 1.5 does.
 */
const compileFiles = ['in its working directory', 'beside the binary'] as const;

/** Each ending signal a test sends, with each place a held Bun leaves a compile's temporary file. */
const signalledCompiles = (['SIGINT', 'SIGTERM'] as const).flatMap((signal) =>
  compileFiles.map((compileFile) => ({ compileFile, signal })),
);

/**
 * What the stand-in for Bun runs for a `bun build`, as a Bun stopped partway: for a bundle it
 * writes part of one into its working directory, and for a compile it writes a `.bun-build` file
 * where its second argument names. It then records the directory it ran in and waits to be stopped.
 * Its command line holds the build's arguments, so a process search for the package finds it.
 */
const heldBuild = `import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [ranIn, compileFile, ...args] = process.argv.slice(2);
if (args.includes('--compile')) {
  const beside = dirname(args[args.indexOf('--outfile') + 1]);
  const directory = compileFile === 'beside the binary' ? beside : process.cwd();
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, '.held-00000000.bun-build'), 'A partial binary.\\n');
} else {
  writeFileSync('main.js', 'A partial main.js.\\n');
}
writeFileSync(ranIn + '.partial', process.cwd());
renameSync(ranIn + '.partial', ranIn);
setInterval(() => undefined, 60_000);
`;

/**
 * Runs `loom build` with the arguments in the package as its own process group, with a stand-in
 * for Bun first on the PATH, and sends the signal once the stand-in runs: to the group, as a
 * terminal's Ctrl-C sends it, or with `loomAlone` to `loom` alone, as `kill` or a task runner sends
 * it. A build runs `bun build` only in its staging directory, and a watch in the package, so the
 * signal lands while the build is under way, whatever the machine's speed and however fast the
 * installed Bun compiles. The stand-in runs `heldBuild`, which leaves a binary's temporary file
 * where `compileFile` names. It resolves to the directory the stand-in ran in and the signal the
 * build ended by. Any other Bun run goes to the real Bun, such as the read of the skills
 * declaration a build makes when a `node_modules` above the sandbox resolves `@loomcli/plugins`.
 */
async function signalWhileBunBuilds(
  root: string,
  signal: NodeJS.Signals,
  options: {
    args?: readonly string[];
    compileFile?: (typeof compileFiles)[number];
    loomAlone?: boolean;
  } = {},
) {
  const { args = ['--target', 'node'], compileFile = compileFiles[0], loomAlone = false } = options;
  const bin = temporaryRoot('loom-held-bun-');
  const ranIn = join(bin, 'ran-in');
  writeFileSync(join(bin, 'held-build.mjs'), heldBuild);
  writeFileSync(
    join(bin, 'bun'),
    `#!/bin/sh\n[ "$1" = build ] || PATH='${process.env.PATH ?? ''}' exec bun "$@"\nexec '${executableOf('node')}' '${join(bin, 'held-build.mjs')}' '${ranIn}' '${compileFile}' "$@"\n`,
  );
  chmodSync(join(bin, 'bun'), 0o755);
  // The runtime by its own path, because the stand-in answers to `bun` on the PATH loom runs with.
  const runtime = executableOf(process.env.LOOM_TEST_RUNTIME ?? 'node');
  const child = spawn(runtime, [cli, 'build', ...args], {
    cwd: root,
    detached: true,
    env: childEnvironment({ PATH: `${bin}:${process.env.PATH ?? ''}` }),
    stdio: 'ignore',
  });
  let closed = false;
  const ended = new Promise<NodeJS.Signals | null>((resolve) => {
    child.on('close', (_status, received) => {
      closed = true;
      resolve(received);
    });
  });
  await until(() => closed || existsSync(ranIn));
  if (!existsSync(ranIn)) {
    throw new Error('The build ended before it ran Bun.');
  }
  process.kill(loomAlone ? (child.pid ?? 0) : -(child.pid ?? 0), signal);
  return { ranIn: readFileSync(ranIn, 'utf8'), received: await ended };
}

/** Checks that a held Bun ran in a staging directory in the package's `dist`. */
function expectStaging(root: string, ranIn: string) {
  expect(relative(root, dirname(ranIn))).toBe('dist');
  expect(basename(ranIn)).toMatch(/^\.loom-build-/u);
}

test.each(signalledCompiles)(
  'a $signal to loom alone while Bun compiles, its compile file $compileFile, stops Bun, removes the staging directory, and leaves the earlier output',
  async ({ compileFile, signal }) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'dist/probe', 'An earlier binary.\n');
    put(root, 'dist/notes.txt', 'Not the build’s.\n');
    const before = snapshot(join(root, 'dist'));
    const { ranIn, received } = await signalWhileBunBuilds(root, signal, {
      args: ['--target', hostTarget()],
      compileFile,
      loomAlone: true,
    });
    expectStaging(root, ranIn);
    // A process that ends on the signal it received reads 128 plus the signal's number to its shell.
    expect(received).toBe(signal);
    expect(snapshot(join(root, 'dist'))).toEqual(before);
    expect(temporaryLeftovers(root)).toEqual([]);
    // Loom stops the Bun it runs, so no process still names the package.
    await until(() => spawnSync('pgrep', ['-f', root]).status === 1);
  },
  slow,
);

/**
 * Every path under the package outside `node_modules`, files and directories alike, relative to
 * it, that a build's or a watch's temporary work would leave: a `.bun-build` file, other than the
 * test's own `unrelated.bun-build`, or a `.loom-build-` or `.loom-watch-` directory.
 */
function temporaryLeftovers(root: string) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((found) => relative(root, join(found.parentPath, found.name)))
    .filter((path) => path !== 'node_modules' && !path.startsWith(`node_modules${sep}`))
    .filter(
      (path) =>
        (path.endsWith('.bun-build') && path !== 'unrelated.bun-build') ||
        /^\.loom-(?:build|watch)-/u.test(basename(path)),
    );
}

test('undoing a build removes only the directories it created that nothing else has filled', () => {
  const root = temporaryRoot('loom-undo-');
  // A build created out/dist/bin, and a build running beside it wrote into out/dist.
  const created = mkdirSync(join(root, 'out/dist/bin'), { recursive: true });
  writeFileSync(join(root, 'out/dist/other.js'), '');
  removeCreatedDirectories(join(root, 'out/dist/bin'), created);
  expect(readdirSync(join(root, 'out/dist'))).toEqual(['other.js']);
});

test.each(['SIGINT', 'SIGTERM'] as const)(
  'a %s while Bun builds a first build in its staging directory removes the dist directory the build created',
  async (signal) => {
    const root = probePackage();
    const { ranIn, received } = await signalWhileBunBuilds(root, signal);
    expectStaging(root, ranIn);
    expect(received).toBe(signal);
    expect(readdirSync(root).toSorted()).toEqual(['node_modules', 'package.json', 'src']);
  },
  slow,
);

test.each(['SIGINT', 'SIGTERM'] as const)(
  'a %s while Bun builds a rebuild in its staging directory leaves the earlier output whole',
  async (signal) => {
    const root = probePackage();
    put(root, 'dist/main.js', 'An earlier main.js.\n');
    put(root, 'dist/application.js', 'An earlier application.js.\n');
    put(root, 'dist/notes.txt', 'Not the build’s.\n');
    const before = snapshot(join(root, 'dist'));
    const { ranIn, received } = await signalWhileBunBuilds(root, signal);
    expectStaging(root, ranIn);
    expect(received).toBe(signal);
    expect(snapshot(join(root, 'dist'))).toEqual(before);
    expect(readdirSync(join(root, 'dist')).toSorted()).toEqual([
      'application.js',
      'main.js',
      'notes.txt',
    ]);
  },
  slow,
);

test.each(signalledCompiles)(
  'a $signal while Bun writes its compile file $compileFile leaves no .bun-build file in the package and the earlier binary whole',
  async ({ compileFile, signal }) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'dist/probe', 'An earlier binary.\n');
    put(root, 'unrelated.bun-build', 'Not the build’s.\n');
    const before = snapshot(join(root, 'dist'));
    for (let round = 0; round < 2; round += 1) {
      const { ranIn, received } = await signalWhileBunBuilds(root, signal, {
        args: ['--target', hostTarget()],
        compileFile,
      });
      expectStaging(root, ranIn);
      expect(received).toBe(signal);
      expect(snapshot(join(root, 'dist'))).toEqual(before);
      expect(temporaryLeftovers(root)).toEqual([]);
      expect(readdirSync(root).toSorted()).toEqual([
        'dist',
        'node_modules',
        'package.json',
        'src',
        'unrelated.bun-build',
      ]);
      expect(readFileSync(join(root, 'unrelated.bun-build'), 'utf8')).toBe('Not the build’s.\n');
    }
  },
  slow,
);

test.each(signalledCompiles)(
  'a $signal while a --watch compile writes its compile file $compileFile leaves no .bun-build file and no watch directory in the package',
  async ({ compileFile, signal }) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'unrelated.bun-build', 'Not the build’s.\n');
    for (let round = 0; round < 2; round += 1) {
      const { ranIn, received } = await signalWhileBunBuilds(root, signal, {
        args: ['--watch', '--target', hostTarget()],
        compileFile,
      });
      // A watch runs Bun in the package directory.
      expect(ranIn).toBe(root);
      expect(received).toBe(signal);
      expect(temporaryLeftovers(root)).toEqual([]);
      // The watch wrote nothing but its compile file, so the dist directory it created goes too.
      expect(readdirSync(root).toSorted()).toEqual([
        'node_modules',
        'package.json',
        'src',
        'unrelated.bun-build',
      ]);
      expect(readFileSync(join(root, 'unrelated.bun-build'), 'utf8')).toBe('Not the build’s.\n');
    }
  },
  slow,
);

test(
  'a bundle --watch leaves alone a .bun-build file another compile writes in the package while it watches',
  async () => {
    const root = probePackage();
    const main = join(root, 'dist/main.js');
    const watcher = start(pathToFileURL(cli), ['build', '--watch', '--target', 'node'], {
      cwd: root,
    });
    try {
      await until(() => existsSync(main));
      put(root, '.other-00000000.bun-build', 'Another compile’s.\n');
    } finally {
      watcher.child.kill('SIGTERM');
      await watcher.exit;
    }
    expect(readFileSync(join(root, '.other-00000000.bun-build'), 'utf8')).toBe(
      'Another compile’s.\n',
    );
  },
  slow,
);

test(
  'two host compiles in one package with different --out both succeed and both binaries run',
  async () => {
    const root = probePackage();
    for (let round = 0; round < 3; round += 1) {
      const builds = ['dist/a', 'dist/b'].map((out) =>
        start(pathToFileURL(cli), ['build', '--target', hostTarget(), '--out', out], {
          cwd: root,
          limit: loomTimeout,
        }),
      );
      const ended = await Promise.all(builds.map((build) => build.exit));
      for (const result of ended) {
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
      }
      expect(factsOf(join(root, 'dist/a'))).toEqual({ build: 'distributed' });
      expect(factsOf(join(root, 'dist/b'))).toEqual({ build: 'distributed' });
      expect(temporaryLeftovers(root)).toEqual([]);
      rmSync(join(root, 'dist'), { recursive: true });
    }
  },
  slow,
);

/**
 * A package whose entry prints the mode its dependency resolved and the `NODE_ENV` its bundle
 * reads. The dependency ships a development build beside its default, as micromark does.
 */
function modesPackage() {
  return fixturePackage({
    'node_modules/modes/development.js': "export const mode = 'development';\n",
    // Conditions match in the order they are written, so `development` comes before `default`.
    'node_modules/modes/package.json':
      '{"exports":{".":{"development":"./development.js","default":"./production.js"}},"name":"modes","type":"module","version":"1.0.0"}\n',
    'node_modules/modes/production.js': "export const mode = 'production';\n",
    'package.json': '{"name":"modes-probe","type":"module","version":"1.0.0"}\n',
    'src/main.ts': `// @ts-expect-error The fixture dependency ships no declarations.
import { mode } from 'modes';

process.stdout.write(\`\${mode} \${process.env.NODE_ENV}\\n\`);
`,
  });
}

/**
 * The variables a shell may hold that a Bun reads its build mode from: a Bun before 1.5 reads
 * `BUN_ENV`, then `NODE_ENV`, and a Bun from 1.5 reads neither.
 */
function shellMode(mode: 'development' | 'production' | undefined) {
  return { BUN_ENV: mode, NODE_ENV: mode };
}

/** What the built entry prints, run with no mode in its environment. */
function modesOf(file: string, runtime?: string) {
  return execute(file, [], {
    env: childEnvironment(shellMode(undefined)),
    ...(runtime === undefined ? {} : { runtime }),
  }).stdout;
}

test.each([undefined, 'development'] as const)(
  'a distributed bundle reads production code from its dependencies, with the mode %s in the shell',
  async (mode) => {
    const root = modesPackage();
    const result = await loom(root, ['build', '--target', 'node'], { env: shellMode(mode) });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(modesOf(join(root, 'dist/main.js'), 'node')).toBe('production production\n');
  },
);

test.each([undefined, 'production'] as const)(
  'a development bundle reads the development code its dependencies ship, with the mode %s in the shell',
  async (mode) => {
    const root = modesPackage();
    const built = await loom(root, ['build', '--target', 'node', '--build', 'development'], {
      env: shellMode(mode),
    });
    expect(built.stderr).toBe('');
    expect(built.status).toBe(0);
    expect(modesOf(join(root, 'dist/main.js'), 'node')).toBe('development development\n');
  },
);

test(
  'a compiled binary reads production code from its dependencies in a distributed build and development code in a development one, whatever mode the shell holds',
  async () => {
    const root = modesPackage();
    for (const [build, mode, expected] of [
      ['distributed', undefined, 'production production\n'],
      ['distributed', 'development', 'production production\n'],
      ['development', undefined, 'development development\n'],
      ['development', 'production', 'development development\n'],
    ] as const) {
      const built = await loom(root, ['build', '--name', 'modes', '--build', build], {
        env: shellMode(mode),
      });
      expect(built.status).toBe(0);
      expect(modesOf(join(root, 'dist/modes'))).toBe(expected);
    }
  },
  slow,
);

test(
  'a --watch bundle reads the development code its dependencies ship, with the mode production in the shell',
  async () => {
    const root = modesPackage();
    const main = join(root, 'dist/main.js');
    const watcher = start(pathToFileURL(cli), ['build', '--watch', '--target', 'node'], {
      cwd: root,
      env: shellMode('production'),
    });
    try {
      await until(() => existsSync(main) && modesOf(main, 'node') !== '');
    } finally {
      watcher.child.kill('SIGTERM');
      await watcher.exit;
    }
    expect(modesOf(main, 'node')).toBe('development development\n');
  },
  slow,
);

test("a build reads the package's bunfig.toml, whose loader setting applies to the bundle", async () => {
  const root = fixturePackage({
    'bunfig.toml': '[loader]\n".greeting" = "text"\n',
    'package.json': '{"name":"greeter","type":"module","version":"1.0.0"}\n',
    'src/hello.greeting': 'Hello from the loader.\n',
    'src/main.ts': `// @ts-expect-error A .greeting file has no type declaration.
import greeting from './hello.greeting';

process.stdout.write(greeting);
`,
  });
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(execute(join(root, 'dist/main.js'), [], { runtime: 'node' }).stdout).toBe(
    'Hello from the loader.\n',
  );
});

/** A package whose entry prints two names its `bunfig.toml` defines, and `process.env.NODE_ENV`. */
function definesPackage(bunfig: string) {
  return fixturePackage({
    'bunfig.toml': bunfig,
    'package.json': '{"name":"defines","type":"module","version":"1.0.0"}\n',
    'src/main.ts': `declare const GREETING: string | undefined;
declare const globalThis: { FROM_BUNFIG?: string };

const greeting = typeof GREETING === 'undefined' ? 'none' : GREETING;
process.stdout.write(\`\${greeting} \${globalThis.FROM_BUNFIG ?? 'none'} \${process.env.NODE_ENV}\\n\`);
`,
  });
}

const defines = `[define]
GREETING = "'hello'"
"globalThis.FROM_BUNFIG" = '"yes"'
`;

test.each([
  ['distributed', 'production'],
  ['development', 'development'],
] as const)(
  "a %s bundle applies the define table of the package's bunfig.toml",
  async (build, mode) => {
    const root = definesPackage(defines);
    const result = await loom(root, ['build', '--target', 'node', '--build', build]);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(modesOf(join(root, 'dist/main.js'), 'node')).toBe(`hello yes ${mode}\n`);
  },
);

test.each(['distributed', 'development'] as const)(
  'a %s bundle takes the process.env.NODE_ENV that bunfig.toml defines, as bun build does',
  async (build) => {
    const root = definesPackage(`[define]\n"process.env.NODE_ENV" = '"custom"'\n`);
    const result = await loom(root, ['build', '--target', 'node', '--build', build]);
    expect(result.status).toBe(0);
    expect(modesOf(join(root, 'dist/main.js'), 'node')).toBe('none none custom\n');
  },
);

test("loom's own defines win over the same names in bunfig.toml", async () => {
  const root = probePackage(
    {},
    { 'bunfig.toml': `[define]\n__LOOM_RELEASE__ = '{}'\n__LOOM_SKILLS__ = '{}'\n` },
  );
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.status).toBe(0);
  expect(factsOf(join(root, 'dist/main.js'), 'node')).toEqual({ build: 'distributed' });
});

test('a define in bunfig.toml that is not a string is ignored, as bun build ignores it', async () => {
  const root = definesPackage(`[define]\nGREETING = 5\n"globalThis.FROM_BUNFIG" = '"yes"'\n`);
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(modesOf(join(root, 'dist/main.js'), 'node')).toBe('none yes production\n');
});

test("a bunfig.toml that is not TOML fails the build with Bun's report", async () => {
  const root = definesPackage('[define\n');
  const result = await loom(root, ['build', '--target', 'node']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('failed to load bunfig');
});

test(
  "a compiled binary applies the define table of the package's bunfig.toml",
  async () => {
    const root = definesPackage(defines);
    const result = await loom(root, ['build', '--name', 'defines']);
    expect(result.status).toBe(0);
    expect(modesOf(join(root, 'dist/defines'))).toBe('hello yes production\n');
  },
  slow,
);

test(
  "a --watch bundle applies the define table of the package's bunfig.toml",
  async () => {
    const root = definesPackage(defines);
    const main = join(root, 'dist/main.js');
    const watcher = start(pathToFileURL(cli), ['build', '--watch', '--target', 'node'], {
      cwd: root,
    });
    try {
      await until(() => existsSync(main) && modesOf(main, 'node') !== '');
    } finally {
      watcher.child.kill('SIGTERM');
      await watcher.exit;
    }
    expect(modesOf(main, 'node')).toBe('hello yes development\n');
  },
  slow,
);

test('a rebuild replaces the files it writes and leaves every other file alone', async () => {
  const root = probePackage();
  put(root, 'dist/notes.txt', 'Not the build’s.\n');
  put(root, 'dist/main.js', 'stale\n');
  const runResult = await loom(root, ['build', '--target', 'node']);
  expect(runResult.status).toBe(0);
  expect(readFileSync(join(root, 'dist/notes.txt'), 'utf8')).toBe('Not the build’s.\n');
  expect(factsOf(join(root, 'dist/main.js'), 'node')).toEqual({ build: 'distributed' });
});

test('a build with no Bun on the PATH exits 1 and names Bun', async () => {
  const root = probePackage();
  const result = await loom(root, ['build', '--target', 'node'], {
    env: { PATH: temporaryRoot('loom-empty-path-') },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Bun');
});

/** Waits until a condition holds, polling, so a watcher's rebuild is observed when it lands. */
