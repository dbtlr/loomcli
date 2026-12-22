// Acceptance plan: see packages/loom/tests/build.test.ts.
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  watch as watchDirectory,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, expect, test, vi } from 'vite-plus/test';

import { childEnvironment, start } from '../../../scripts/test-process.js';
import { removeCreatedDirectories } from '../src/helpers/build.js';
import { executableOf, factsOf, hostTarget, probePackage, slow, until } from './build-helpers.js';
import { put, removeRoots, temporaryRoot } from './fixture.js';
import { cli, execute, fixturePackage, loom, snapshot } from './package.js';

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

test.each(['SIGINT', 'SIGTERM'] as const)(
  'a %s to loom alone while Bun compiles stops Bun, removes the staging directory, and leaves the earlier output',
  async (signal) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'dist/probe', 'An earlier binary.\n');
    put(root, 'dist/notes.txt', 'Not the build’s.\n');
    const before = snapshot(join(root, 'dist'));
    const received = await signalWhenWritten(
      root,
      signal,
      root,
      (name) => name.endsWith('.bun-build'),
      ['--target', hostTarget()],
      true,
    );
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
 * Runs `loom build` with the arguments in the package as its own process group and sends the
 * signal once the watcher reports an entry the predicate names anywhere under the watched
 * directory, by its path relative to that directory. The signal goes to the group, as a terminal's
 * Ctrl-C sends it, or with `loomAlone` to `loom` alone, as `kill` or a task runner sends it. It
 * resolves to the signal the build ended by. A watcher's report can come late, as macOS's file
 * events do under load, so a build that ends before the signal was sent fails here and says so,
 * rather than reading the build's own exit as the signal's. Only a window as long as a binary's
 * compile suits it; a shorter one holds Bun instead, as `signalWhileBunBuilds` does.
 */
async function signalWhenWritten(
  root: string,
  signal: NodeJS.Signals,
  watched: string,
  written: (name: string) => boolean,
  args: readonly string[],
  loomAlone = false,
): Promise<NodeJS.Signals | null> {
  const runtime = process.env.LOOM_TEST_RUNTIME ?? 'node';
  const watcher = watchDirectory(watched, { recursive: true });
  const child = spawn(runtime, [cli, 'build', ...args], {
    cwd: root,
    detached: true,
    env: childEnvironment(undefined),
    stdio: 'ignore',
  });
  const ended = new Promise<NodeJS.Signals | null>((resolve) => {
    child.on('close', (_status, received) => {
      resolve(received);
    });
  });
  let sent = false;
  watcher.on('change', (_event, name) => {
    if (typeof name === 'string' && written(name)) {
      watcher.close();
      sent = true;
      process.kill(loomAlone ? (child.pid ?? 0) : -(child.pid ?? 0), signal);
    }
  });
  try {
    const received = await ended;
    if (!sent) {
      throw new Error(
        `The build ended before the watcher reported its entry, so no ${signal} was sent.`,
      );
    }
    return received;
  } finally {
    watcher.close();
  }
}

/**
 * Runs `loom build --target node` in the package as its own process group, with a stand-in for Bun
 * first on the PATH, and sends the signal to the group, as a terminal's Ctrl-C sends it, once the
 * stand-in runs. A build runs `bun build` only in its staging directory, so the signal lands while
 * the build is under way, whatever the machine's speed. The stand-in writes part of a bundle there,
 * as a Bun stopped partway leaves one, records the directory, and waits to be stopped. It resolves
 * to that directory and the signal the build ended by. Any other Bun run goes to the real Bun, such
 * as the read of the skills declaration a build makes when a `node_modules` above the sandbox
 * resolves `@loomcli/plugins`.
 */
async function signalWhileBunBuilds(root: string, signal: NodeJS.Signals) {
  const bin = temporaryRoot('loom-held-bun-');
  const ranIn = join(bin, 'ran-in');
  writeFileSync(
    join(bin, 'bun'),
    `#!/bin/sh\n[ "$1" = build ] || PATH='${process.env.PATH ?? ''}' exec bun "$@"\nprintf 'A partial main.js.\\n' > main.js\npwd -P > "${ranIn}.partial" && mv "${ranIn}.partial" "${ranIn}"\nexec sleep 60\n`,
  );
  chmodSync(join(bin, 'bun'), 0o755);
  // The runtime by its own path, because the stand-in answers to `bun` on the PATH loom runs with.
  const runtime = executableOf(process.env.LOOM_TEST_RUNTIME ?? 'node');
  const child = spawn(runtime, [cli, 'build', '--target', 'node'], {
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
  process.kill(-(child.pid ?? 0), signal);
  return { ranIn: readFileSync(ranIn, 'utf8').trim(), received: await ended };
}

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

/** Checks that a held Bun ran in a staging directory in the package's `dist`. */
function expectStaging(root: string, ranIn: string) {
  expect(relative(root, dirname(ranIn))).toBe('dist');
  expect(basename(ranIn)).toMatch(/^\.loom-build-/u);
}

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

test.each(['SIGINT', 'SIGTERM'] as const)(
  'a %s while Bun writes its compile file leaves no .bun-build file in the package and the earlier binary whole',
  async (signal) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'dist/probe', 'An earlier binary.\n');
    put(root, 'unrelated.bun-build', 'Not the build’s.\n');
    const before = snapshot(join(root, 'dist'));
    for (let round = 0; round < 2; round += 1) {
      const received = await signalWhenWritten(
        root,
        signal,
        root,
        (name) => name.endsWith('.bun-build') && name !== 'unrelated.bun-build',
        ['--target', hostTarget()],
      );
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

test.each(['SIGINT', 'SIGTERM'] as const)(
  'a %s while a --watch compile writes its compile file leaves no .bun-build file and no watch directory in the package',
  async (signal) => {
    const root = probePackage({ bin: { probe: 'dist/main.js' } });
    put(root, 'unrelated.bun-build', 'Not the build’s.\n');
    for (let round = 0; round < 2; round += 1) {
      const received = await signalWhenWritten(
        root,
        signal,
        root,
        (name) => name.endsWith('.bun-build') && name !== 'unrelated.bun-build',
        ['--watch', '--target', hostTarget()],
      );
      expect(received).toBe(signal);
      expect(temporaryLeftovers(root)).toEqual([]);
      // The watch wrote nothing before the signal, so the dist directory it created goes too.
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
