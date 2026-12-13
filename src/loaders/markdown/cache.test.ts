import type { IThemeLoadResult } from '@/features/theme/loader';
import { UTOOPACK_LOADER_CTX_KEY } from '@/loaders/constants';
import { winPath } from '@umijs/utils';
import fs from 'fs';
import Module from 'module';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';
import type { IMdLoaderOptions } from '.';

type MdLoaderTestOptions = IMdLoaderOptions & {
  builtins: IThemeLoadResult['builtins'];
  [UTOOPACK_LOADER_CTX_KEY]?: string;
};

const { transform } = vi.hoisted(() => ({ transform: vi.fn() }));

vi.mock('./transformer', () => ({ default: transform }));

const fixtureDirs: string[] = [];
const legacyModes = [
  'without session',
  'without utoopack',
  'production',
] as const;

beforeAll(() => {
  const extensions = (Module as any)._extensions as NodeJS.RequireExtensions;
  extensions['.ts'] ??= extensions['.js'];
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  transform.mockReset();
  fixtureDirs.splice(0).forEach((dir) => {
    fs.rmSync(dir, { force: true, recursive: true });
  });
});

function createFixture(markdown = '# Documentation') {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dumi-md-loader-cache-')),
  );
  fixtureDirs.push(dir);
  const files = {
    'index.md': markdown,
    'demo.tsx': "import './nested'; export default () => null;",
    'demo.md': 'Demo description',
    'nested.ts': 'export const value = 1;',
    'embedded.md': 'Embedded documentation',
    'loader-context.cjs':
      'exports.techStacks = []; exports.alias = { hydrated: true }; exports.cacheSession = "first-service";',
  };
  Object.entries(files).forEach(([filename, contents]) => {
    fs.writeFileSync(path.join(dir, filename), contents);
  });
  const dependencies = ['demo.tsx', 'demo.md', 'nested.ts', 'embedded.md'];
  transform.mockImplementation(async (_raw, _opts, embedContents) => {
    const title = dependencies
      .map((file) => {
        const filePath = path.join(dir, file);
        const content = fs.existsSync(filePath)
          ? fs.readFileSync(filePath, 'utf-8')
          : `Missing ${file}`;
        if (file === 'embedded.md') embedContents?.set(filePath, content);
        return content;
      })
      .join('\n');

    return {
      content: '<p>Documentation</p>',
      meta: {
        frontmatter: { title, atomId: 'button' },
        toc: [],
        texts: [],
        embeds: [path.join(dir, 'embedded.md')],
        demos: [
          {
            id: 'button-demo',
            component: 'null',
            asset: { id: 'button-demo', dependencies: {} },
            resolveMap: {
              'index.tsx': path.join(dir, 'demo.tsx'),
              './nested.ts': path.join(dir, 'nested.ts'),
            },
            renderOpts: {},
          },
        ],
      },
    };
  });

  return {
    dir,
    setCacheSession(session?: string) {
      const contextFile = path.join(dir, 'loader-context.cjs');
      fs.writeFileSync(
        contextFile,
        `exports.techStacks = []; exports.alias = { hydrated: true }; exports.cacheSession = ${JSON.stringify(
          session,
        )};`,
      );
    },
    async restart() {
      // A fresh loader module has no in-memory dependency mapping, just as in
      // a new Utoopack worker. Keep the actual file-system cache on disk.
      vi.resetModules();
      const { _setFSCacheDir } = await import('@/utils');
      _setFSCacheDir(path.join(dir, 'cache'));
      const { default: loader } = await import('.');

      return (overrides: Partial<MdLoaderTestOptions> = {}) => {
        const opts: MdLoaderTestOptions = {
          cwd: dir,
          mode: 'frontmatter',
          alias: {},
          techStacks: [],
          resolve: {
            codeBlockMode: 'active',
            atomDirs: [],
            docDirs: [],
            forceKebabCaseRouting: true,
          },
          routes: {},
          locales: [],
          pkg: {},
          builtins: {},
          disableLiveDemo: false,
          [UTOOPACK_LOADER_CTX_KEY]: path.join(dir, 'loader-context.cjs'),
          ...overrides,
        };
        const addedDependencies: string[] = [];
        const cacheable = vi.fn();

        return new Promise<{
          output: string;
          addedDependencies: string[];
          cacheable: typeof cacheable;
        }>((resolve, reject) => {
          loader.call(
            {
              resourcePath: path.join(dir, 'index.md'),
              resourceQuery: `?type=${opts.mode}`,
              getOptions: () => opts,
              addDependency: (file: string) => addedDependencies.push(file),
              cacheable,
              async: () => (err: Error | null, output: string) => {
                if (err) reject(err);
                else resolve({ output, addedDependencies, cacheable });
              },
            },
            files['index.md'],
          );
        });
      };
    },
  };
}

function createLegacyFixture(kind: (typeof legacyModes)[number]) {
  const fixture = createFixture();
  if (kind === 'production') vi.stubEnv('NODE_ENV', 'production');
  else if (kind === 'without session') fixture.setCacheSession(undefined);

  const overrides: Partial<MdLoaderTestOptions> =
    kind === 'without utoopack' ? { [UTOOPACK_LOADER_CTX_KEY]: undefined } : {};

  return { fixture, overrides };
}

test('markdown workers in one service reuse disk cache across modes', async () => {
  const fixture = createFixture();
  const initial = await (await fixture.restart())();
  const load = await fixture.restart();
  const cached = await load();
  const demoIndex = await load({ mode: 'demo-index' });

  expect(transform).toHaveBeenCalledTimes(1);
  expect(transform.mock.calls[0][1].alias).toEqual({ hydrated: true });
  expect(await transform.mock.results[0].value).not.toHaveProperty(
    '__dumiCacheSession',
  );
  expect(cached.output).toBe(initial.output);
  expect(cached.output).not.toContain('__dumiCacheSession');
  expect(cached.addedDependencies).toContain(path.join(fixture.dir, 'demo.md'));
  expect(cached.addedDependencies).toContain(
    path.join(fixture.dir, 'embedded.md'),
  );
  expect(demoIndex.output).toContain('button-demo');
  expect(demoIndex.addedDependencies).not.toContain(
    path.join(fixture.dir, 'demo.tsx'),
  );
});

test('SSR and client workers share the transform and still emit each query and asset', async () => {
  const fixture = createFixture();
  const context = path.join(fixture.dir, 'loader-context.cjs');
  fs.appendFileSync(
    context,
    '\nexports.productionCacheSession = "production-build";',
  );
  const ssr = await fixture.restart();
  const client = await fixture.restart();
  const demoAssetsFile = path.join(fixture.dir, 'assets.jsonl');
  const onResolveDemos = vi.fn();
  const onResolveAtomMeta = vi.fn();
  const options = {
    mode: 'markdown' as const,
    demoAssetsFile,
    onResolveDemos,
    onResolveAtomMeta,
  };
  const [first, second] = await Promise.all([ssr(options), client(options)]);
  expect(transform).toHaveBeenCalledTimes(1);
  expect(first.output).toBe(second.output);
  expect(first.cacheable).toHaveBeenCalledWith(false);
  expect(second.cacheable).toHaveBeenCalledWith(false);
  expect(
    fs.readFileSync(demoAssetsFile, 'utf8').trim().split('\n'),
  ).toHaveLength(2);
  expect(onResolveDemos).toHaveBeenCalledTimes(2);
  expect(onResolveAtomMeta).toHaveBeenCalledTimes(2);
  const frontmatter = await client({ ...options, mode: 'frontmatter' });
  expect(transform).toHaveBeenCalledTimes(1);
  expect(frontmatter.output).not.toBe(first.output);
  expect(frontmatter.addedDependencies).toContain(
    path.join(fixture.dir, 'demo.tsx'),
  );
  fs.writeFileSync(
    path.join(fixture.dir, 'nested.ts'),
    'export const value = 2;',
  );
  const changed = await (
    await fixture.restart()
  )({ ...options, mode: 'frontmatter' });
  expect(changed.output).toContain('export const value = 2;');
  expect(transform).toHaveBeenCalledTimes(2);
});

test('production workers never reuse stale content when a nested embed changes mid-transform', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const fixture = createFixture('<embed src="./chapter.md"></embed>');
  const embedded = path.join(fixture.dir, 'embedded.md');
  fs.writeFileSync(
    path.join(fixture.dir, 'chapter.md'),
    '<embed src="./embedded.md#L1"></embed>',
  );
  fs.appendFileSync(
    path.join(fixture.dir, 'loader-context.cjs'),
    '\nexports.productionCacheSession = "production-build";',
  );
  const actual = await vi.importActual<typeof import('./transformer')>(
    './transformer',
  );
  transform.mockImplementation(actual.default);
  const options = {
    mode: 'text' as const,
    extraRemarkPlugins: [
      () => () => {
        // Runs after remarkEmbed has already parsed the previous contents.
        fs.writeFileSync(embedded, 'Updated documentation\nSecond line');
      },
    ],
  };

  const first = await (await fixture.restart())(options);
  const second = await (await fixture.restart())(options);
  const cached = await (await fixture.restart())(options);

  expect(first.output).toContain('Embedded documentation');
  expect(second.output).toContain('Updated documentation');
  expect(second.output).not.toContain('Second line');
  expect(cached.output).toBe(second.output);
  expect(cached.addedDependencies).toContain(embedded);
  expect(transform).toHaveBeenCalledTimes(2);
});

test('shared-worker cache keys stay compact as the route table grows', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const { getCache } = await import('@/utils');
  const cache = getCache('md-loader');
  const read = vi.spyOn(cache, 'getSync');
  const write = vi.spyOn(cache, 'setSync');
  const routes: IMdLoaderOptions['routes'] = Object.fromEntries(
    Array.from(
      { length: 2000 },
      (_, index) =>
        [
          `route-${index}`,
          {
            id: `route-${index}`,
            path: `/docs/route-${index}`,
            file: path.join(fixture.dir, `docs/route-${index}.md`),
            absPath: `/docs/route-${index}`,
          },
        ] as const,
    ),
  );
  const cacheKeys = () =>
    [...read.mock.calls, ...write.mock.calls].map(([key]) => key);
  await load({ routes: { 'route-0': routes['route-0'] } });
  const smallKeys = cacheKeys();
  read.mockClear();
  write.mockClear();
  await load({ routes });
  const largeKeys = cacheKeys();

  expect(transform).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(routes).length).toBeGreaterThan(200000);
  expect(Math.max(...largeKeys.map((key) => key.length))).toBe(
    Math.max(...smallKeys.map((key) => key.length)),
  );
  for (const key of largeKeys) {
    expect(key).not.toContain('route-0');
    expect(key.length).toBeLessThan(1024);
  }
});

test('shared-worker cache invalidates when a route changes in place', async () => {
  const fixture = createFixture();
  const implementation = transform.getMockImplementation()!;
  transform.mockImplementation(async (...args) => {
    const result = await implementation(...args);
    result.meta.frontmatter.title = args[1].routes.document.absPath;
    return result;
  });
  const routes: IMdLoaderOptions['routes'] = {
    document: {
      id: 'document',
      path: '/before',
      file: path.join(fixture.dir, 'index.md'),
      absPath: '/before',
    },
  };
  const load = await fixture.restart();
  const initial = await load({ routes });
  routes.document.absPath = '/after';
  const updated = await load({ routes });
  const cached = await (await fixture.restart())({ routes });

  expect(transform).toHaveBeenCalledTimes(2);
  expect(initial.output).toContain('/before');
  expect(updated.output).toContain('/after');
  expect(cached.output).toBe(updated.output);
});

test.each(legacyModes)(
  'markdown loaders %s keep complete options in their legacy cache keys',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    const load = await fixture.restart();
    const { getCache } = await import('@/utils');
    const read = vi.spyOn(getCache('md-loader'), 'getSync');
    const routes: IMdLoaderOptions['routes'] = {
      document: {
        id: 'document',
        path: '/legacy-route',
        file: path.join(fixture.dir, 'index.md'),
        absPath: '/legacy-route',
      },
    };
    await load({ ...overrides, routes });

    expect(read.mock.calls[0][0]).toContain(
      `"routes":${JSON.stringify(routes)}`,
    );
  },
);

test('a failed markdown transform can be retried with the same input', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const error = new Error('Temporary transform failure');
  transform.mockRejectedValueOnce(error);

  await expect(load()).rejects.toBe(error);
  const retried = await load();

  expect(transform).toHaveBeenCalledTimes(2);
  expect(retried.output).toContain('Embedded documentation');
});

test('concurrent markdown loads share a failure without poisoning retries', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const error = new Error('Concurrent transform failure');
  let fail!: (err: Error) => void;
  transform.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = reject;
      }),
  );
  const pending = Promise.allSettled([load(), load({ mode: 'text' })]);
  expect(transform).toHaveBeenCalledTimes(1);
  fail(error);

  expect(await pending).toEqual([
    { status: 'rejected', reason: error },
    { status: 'rejected', reason: error },
  ]);
  await load();
  expect(transform).toHaveBeenCalledTimes(2);
});

test('a new service refreshes custom plugin output in retained workers', async () => {
  const fixture = createFixture();
  const contextFile = path.join(fixture.dir, 'loader-context.cjs');
  fixture.setCacheSession('previous-service');
  const previousContext = require(contextFile);
  fixture.setCacheSession('first-service');
  const load = await fixture.restart();
  const initial = await load();
  const initialContext = require(contextFile);
  expect(initialContext).not.toBe(previousContext);
  expect(initialContext.cacheSession).toBe('first-service');
  fixture.setCacheSession('first-service');
  await load();
  expect(require(contextFile)).toBe(initialContext);
  const previousImplementation = transform.getMockImplementation()!;
  transform.mockImplementation(async (...args) => {
    const result = await previousImplementation(...args);
    result.meta.frontmatter.title = 'Updated plugin output';
    return result;
  });
  fixture.setCacheSession('next-service');
  // Keep Node's cached context: the loader must detect the rewrite itself.
  expect(require(contextFile)).toBe(initialContext);
  const refreshed = await load();
  const refreshedContext = require(contextFile);
  expect(refreshedContext).not.toBe(initialContext);
  expect(refreshedContext.cacheSession).toBe('next-service');
  await load();
  expect(require(contextFile)).toBe(refreshedContext);
  const nextWorker = await (await fixture.restart())();

  expect(transform).toHaveBeenCalledTimes(2);
  expect(refreshed.output).not.toBe(initial.output);
  expect(refreshed.output).toContain('Updated plugin output');
  expect(nextWorker.output).toBe(refreshed.output);
  expect(
    fs.readdirSync(path.join(fixture.dir, 'cache/md-loader')),
  ).toHaveLength(2);
});

test('a retained worker returns to legacy caching when its session is removed', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const initial = await load();
  const { getCache } = await import('@/utils');
  const read = vi.spyOn(getCache('md-loader'), 'getSync');
  fixture.setCacheSession(undefined);
  const refreshed = await load();

  expect(transform).toHaveBeenCalledTimes(2);
  expect(refreshed.output).toBe(initial.output);
  expect(read.mock.calls.map((call) => call[1])).toEqual(['']);
  expect(
    require(path.join(fixture.dir, 'loader-context.cjs')).cacheSession,
  ).toBeUndefined();
});

test('reloading contexts does not retain old modules in require parents', async () => {
  const fixture = createFixture();
  const contextFile = path.join(fixture.dir, 'loader-context.cjs');
  for (const filename of ['first-parent.cjs', 'second-parent.cjs']) {
    const parentFile = path.join(fixture.dir, filename);
    fs.writeFileSync(parentFile, "require('./loader-context.cjs');");
    require(parentFile);
  }
  const contextId = require.resolve(contextFile);
  const load = await fixture.restart();
  const parents = new Set<NodeJS.Module>();
  for (const session of ['first-service', 'next-service', 'last-service']) {
    const previous = require.cache[contextId]!;
    for (const parent of Object.values(require.cache)) {
      if (parent) parents.add(parent);
    }
    if (previous.parent) parents.add(previous.parent);
    fixture.setCacheSession(session);
    await load();

    expect(require.cache[contextId]).not.toBe(previous);
    for (const parent of parents) {
      expect(parent.children).not.toContain(previous);
    }
  }
});

test('a context rewrite during its first load is detected by the next request', async () => {
  const fixture = createFixture();
  const contextFile = path.join(fixture.dir, 'loader-context.cjs');
  const readFile = fs.readFileSync;
  let rewritten = false;
  vi.spyOn(fs, 'readFileSync').mockImplementation((...args) => {
    const contents = readFile(...args);
    if (args[0] === contextFile && !rewritten) {
      rewritten = true;
      fixture.setCacheSession('next-service');
    }
    return contents;
  });
  const load = await fixture.restart();
  await load();
  await load();

  expect(rewritten).toBe(true);
  expect(require(contextFile).cacheSession).toBe('next-service');
});

test('a late previous-service transform cannot poison the current service cache', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const implementation = transform.getMockImplementation()!;
  let finishPrevious!: () => void;
  const previousDone = new Promise<void>((resolve) => {
    finishPrevious = resolve;
  });
  transform.mockImplementationOnce(async (...args) => {
    const result = await implementation(...args);
    result.meta.frontmatter.title = 'Previous plugin output';
    await previousDone;
    return result;
  });
  const previous = load();
  fixture.setCacheSession('next-service');
  const current = await load();
  finishPrevious();
  const stale = await previous;
  const nextWorker = await (await fixture.restart())();

  expect(transform).toHaveBeenCalledTimes(3);
  expect(stale.output).toContain('Previous plugin output');
  expect(nextWorker.output).toBe(current.output);
  expect(nextWorker.output).not.toContain('Previous plugin output');
});

test.each([undefined, 'another-service'])(
  'current workers reject dependency results with session %s',
  async (cachedSession) => {
    const fixture = createFixture();
    const initial = await (await fixture.restart())();
    const cacheDir = path.join(fixture.dir, 'cache/md-loader');
    const resultFile = fs.readdirSync(cacheDir).find((filename) => {
      const contents = JSON.parse(
        fs.readFileSync(path.join(cacheDir, filename), 'utf-8'),
      );
      return contents.value?.meta;
    })!;
    const resultPath = path.join(cacheDir, resultFile);
    const contents = JSON.parse(fs.readFileSync(resultPath, 'utf-8'));
    contents.value.__dumiCacheSession = cachedSession;
    contents.value.meta.frontmatter.title = 'Unexpected cached plugin output';
    fs.writeFileSync(resultPath, JSON.stringify(contents));
    const refreshed = await (await fixture.restart())();

    expect(transform).toHaveBeenCalledTimes(2);
    expect(refreshed.output).toBe(initial.output);
    expect(refreshed.output).not.toContain('Unexpected cached plugin output');
  },
);

test.each(['another service', 'invalid paths', 'legacy index'])(
  'workers reject a dependency index from %s',
  async (kind) => {
    const fixture = createFixture();
    const initial = await (await fixture.restart())();
    const cacheDir = path.join(fixture.dir, 'cache/md-loader');
    const indexFile = fs.readdirSync(cacheDir).find((filename) => {
      const contents = JSON.parse(
        fs.readFileSync(path.join(cacheDir, filename), 'utf-8'),
      );
      return Array.isArray(contents.value?.deps);
    })!;
    const indexPath = path.join(cacheDir, indexFile);
    const contents = JSON.parse(fs.readFileSync(indexPath, 'utf-8'));
    if (kind === 'another service') {
      contents.value.cacheSession = 'another-service';
    } else if (kind === 'invalid paths') {
      contents.value.deps = [42];
    } else {
      contents.value = contents.value.deps;
    }
    fs.writeFileSync(indexPath, JSON.stringify(contents));
    const refreshed = await (await fixture.restart())();

    expect(transform).toHaveBeenCalledTimes(2);
    expect(refreshed.output).toBe(initial.output);
  },
);

test('a new service preserves existing cache hits for documents without dependencies', async () => {
  const fixture = createFixture();
  transform.mockResolvedValue({
    content: '<p>Documentation</p>',
    meta: {
      frontmatter: { title: 'No dependencies' },
      toc: [],
      texts: [],
      embeds: [],
      demos: [],
    },
  });
  const initial = await (await fixture.restart())();
  fixture.setCacheSession('next-service');
  const cached = await (await fixture.restart())();

  expect(transform).toHaveBeenCalledTimes(1);
  expect(cached.output).toBe(initial.output);
});

test.each(legacyModes)(
  'markdown loaders %s keep their existing process-local dependency mapping',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    const load = await fixture.restart();
    const { getCache } = await import('@/utils');
    const read = vi.spyOn(getCache('md-loader'), 'getSync');
    await load(overrides);
    const readFile = vi.spyOn(fs, 'readFileSync');
    await load(overrides);
    expect(
      readFile.mock.calls.filter(
        ([file]) => file === path.join(fixture.dir, 'loader-context.cjs'),
      ),
    ).toHaveLength(0);
    expect(transform).toHaveBeenCalledTimes(1);
    expect(read.mock.calls.map((call) => call[1])).toEqual(['', '']);
    await (
      await fixture.restart()
    )(overrides);

    expect(transform).toHaveBeenCalledTimes(2);
    expect(
      fs.readdirSync(path.join(fixture.dir, 'cache/md-loader')),
    ).toHaveLength(1);
    const cacheFile = fs.readdirSync(
      path.join(fixture.dir, 'cache/md-loader'),
    )[0];
    const { value } = JSON.parse(
      fs.readFileSync(
        path.join(fixture.dir, 'cache/md-loader', cacheFile),
        'utf-8',
      ),
    );
    expect(value).not.toHaveProperty('__dumiCacheSession');
  },
);

test.each(legacyModes)(
  'markdown loaders %s preserve master dependency invalidation',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    const load = await fixture.restart();
    const initial = await load(overrides);
    fs.writeFileSync(path.join(fixture.dir, 'demo.tsx'), 'Updated dependency');
    const updated = await load(overrides);

    expect(transform).toHaveBeenCalledTimes(2);
    expect(updated.output).not.toBe(initial.output);
    expect(updated.output).toContain('Updated dependency');
  },
);

test.each(legacyModes)(
  'markdown loaders %s preserve master caching when a sidecar is added',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    fs.unlinkSync(path.join(fixture.dir, 'demo.md'));
    const load = await fixture.restart();
    const initial = await load(overrides);
    fs.writeFileSync(
      path.join(fixture.dir, 'demo.md'),
      'New sidecar description',
    );
    const cached = await load(overrides);

    // Master hashes only its previously collected dependency paths. A new
    // sidecar is parsed after restarting the worker, not on this cache hit.
    expect(transform).toHaveBeenCalledTimes(1);
    expect(cached.output).toBe(initial.output);
    const refreshed = await (await fixture.restart())(overrides);
    expect(transform).toHaveBeenCalledTimes(2);
    expect(refreshed.output).toContain('New sidecar description');
  },
);

test.each(legacyModes)(
  'markdown loaders %s preserve master errors for missing known dependencies',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    const load = await fixture.restart();
    await load(overrides);
    fs.unlinkSync(path.join(fixture.dir, 'demo.tsx'));

    await expect(load(overrides)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(transform).toHaveBeenCalledTimes(1);
  },
);

test.each(legacyModes)(
  'markdown loaders %s preserve master dependency key order and duplicates',
  async (kind) => {
    const { fixture, overrides } = createLegacyFixture(kind);
    const implementation = transform.getMockImplementation()!;
    transform.mockImplementation(async (...args) => {
      const result = await implementation(...args);
      result.meta.embeds.push(...result.meta.embeds);
      return result;
    });
    const load = await fixture.restart();
    const { getCache } = await import('@/utils');
    const write = vi.spyOn(getCache('md-loader'), 'setSync');
    await load(overrides);
    const key = write.mock.calls[0][0];
    const dependencies = JSON.parse(key.slice(key.lastIndexOf(':[') + 1));

    expect(write).toHaveBeenCalledTimes(1);
    expect(
      dependencies.map((entry: string) =>
        entry.slice(0, entry.lastIndexOf(':')),
      ),
    ).toEqual(
      ['embedded.md', 'embedded.md', 'demo.tsx', 'demo.md', 'nested.ts'].map(
        (file) => path.join(fixture.dir, file),
      ),
    );
  },
);

test.each(['demo.tsx', 'nested.ts', 'demo.md', 'embedded.md'])(
  'fresh markdown loaders invalidate disk cache when %s changes',
  async (filename) => {
    const fixture = createFixture();
    const initial = await (await fixture.restart())();
    fs.writeFileSync(path.join(fixture.dir, filename), 'Updated dependency');
    const updated = await (await fixture.restart())();

    expect(transform).toHaveBeenCalledTimes(2);
    expect(updated.output).not.toBe(initial.output);
    expect(updated.output).toContain('Updated dependency');
  },
);

test('fresh markdown loaders discover newly added demo sidecars', async () => {
  const fixture = createFixture();
  fs.unlinkSync(path.join(fixture.dir, 'demo.md'));
  await (
    await fixture.restart()
  )();
  fs.writeFileSync(
    path.join(fixture.dir, 'demo.md'),
    'New sidecar description',
  );
  const updated = await (await fixture.restart())();

  expect(transform).toHaveBeenCalledTimes(2);
  expect(updated.output).toContain('New sidecar description');
  expect(updated.addedDependencies).toContain(
    path.join(fixture.dir, 'demo.md'),
  );
});

test.each(['demo.tsx', 'demo.md', 'embedded.md'])(
  'fresh markdown loaders safely miss disk cache when %s is removed',
  async (filename) => {
    const fixture = createFixture();
    await (
      await fixture.restart()
    )();
    fs.unlinkSync(path.join(fixture.dir, filename));
    const updated = await (await fixture.restart())();

    expect(transform).toHaveBeenCalledTimes(2);
    expect(updated.output).toContain(`Missing ${filename}`);

    await (
      await fixture.restart()
    )();
    expect(transform).toHaveBeenCalledTimes(filename === 'demo.md' ? 2 : 3);
  },
);

test('a malformed dependency index is treated as a cache miss', async () => {
  const fixture = createFixture();
  await (
    await fixture.restart()
  )();
  const cacheDir = path.join(fixture.dir, 'cache/md-loader');
  const indexFile = fs.readdirSync(cacheDir).find((filename) => {
    const contents = JSON.parse(
      fs.readFileSync(path.join(cacheDir, filename), 'utf-8'),
    );
    return Array.isArray(contents.value?.deps);
  })!;
  fs.writeFileSync(path.join(cacheDir, indexFile), '{');
  await (
    await fixture.restart()
  )();

  expect(transform).toHaveBeenCalledTimes(2);
});

test('production preserves master caching and emits asset hooks for every load', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const fixture = createFixture();
  const hooks = {
    mode: 'markdown' as const,
    onResolveDemos: vi.fn(),
    onResolveAtomMeta: vi.fn(),
    demoAssetsFile: path.join(fixture.dir, 'assets.jsonl'),
  };
  const load = await fixture.restart();
  const initial = await load(hooks);
  const cached = await load(hooks);
  const freshWorker = await (await fixture.restart())(hooks);

  expect(transform).toHaveBeenCalledTimes(2);
  expect(cached.output).toBe(initial.output);
  expect(freshWorker.output).toBe(initial.output);
  expect(hooks.onResolveDemos).toHaveBeenCalledTimes(3);
  expect(hooks.onResolveAtomMeta).toHaveBeenCalledTimes(3);
  expect(initial.cacheable).toHaveBeenCalledWith(false);
  expect(cached.cacheable).toHaveBeenCalledWith(false);
  expect(freshWorker.cacheable).toHaveBeenCalledWith(false);
  expect(
    fs.readFileSync(hooks.demoAssetsFile, 'utf-8').trim().split('\n'),
  ).toHaveLength(3);
});

test('disabling dumi cache also disables the persisted dependency index', async () => {
  vi.stubEnv('DUMI_CACHE', 'none');
  const fixture = createFixture();
  await (
    await fixture.restart()
  )();
  const load = await fixture.restart();
  const readFile = vi.spyOn(fs, 'readFileSync');
  await load();
  await load();

  expect(transform).toHaveBeenCalledTimes(3);
  expect(fs.existsSync(path.join(fixture.dir, 'cache'))).toBe(false);
  expect(
    readFile.mock.calls.filter(
      ([file]) => file === path.join(fixture.dir, 'loader-context.cjs'),
    ),
  ).toHaveLength(0);
});

test('disabling dumi cache preserves master errors for missing dependencies', async () => {
  vi.stubEnv('DUMI_CACHE', 'none');
  const fixture = createFixture();
  const load = await fixture.restart();
  await load();
  fs.unlinkSync(path.join(fixture.dir, 'demo.tsx'));

  await expect(load()).rejects.toMatchObject({ code: 'ENOENT' });
  expect(transform).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(path.join(fixture.dir, 'cache'))).toBe(false);
});

test('a failed production writer releases its claim and a dead writer cannot block a retry', async () => {
  const { shareProductionTransform } = await import(
    './shareProductionTransform'
  );
  const fixture = createFixture();
  const claim = path.join(fixture.dir, 'claim');
  const failure = new Error('plugin failed');
  await expect(
    shareProductionTransform(
      claim,
      () => undefined,
      async () => {
        throw failure;
      },
    ),
  ).rejects.toBe(failure);
  expect(fs.existsSync(claim)).toBe(false);

  // Simulate a crashed worker's claim and expiry of the bounded wait.
  fs.mkdirSync(claim);
  const originalNow = Date.now();
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValueOnce(originalNow)
    .mockReturnValue(originalNow + 3001);
  try {
    await expect(
      shareProductionTransform(
        claim,
        () => undefined,
        async () => 'ok',
      ),
    ).resolves.toBe('ok');
    expect(fs.existsSync(claim)).toBe(true);
  } finally {
    clock.mockRestore();
  }
});

test('production entries publish atomically and clean up a failed write', async () => {
  const { publishProductionEntry } = await import('./shareProductionTransform');
  const fixture = createFixture();
  await fixture.restart();
  const { getCache } = await import('@/utils');
  const cache = getCache('md-loader');
  const key = 'production-entry';
  const previous = { title: 'previous' };
  const updated = { title: 'updated' };
  cache.setSync(key, previous);
  const rename = fs.renameSync;
  const publish = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    expect(cache.getSync(key)).toEqual(previous);
    expect(JSON.parse(fs.readFileSync(from, 'utf8')).value).toEqual(updated);
    rename(from, to);
  });

  publishProductionEntry(cache, key, updated);

  expect(publish).toHaveBeenCalledTimes(1);
  expect(cache.getSync(key)).toEqual(updated);
  expect(fs.readdirSync(path.dirname(cache.path(key)))).toHaveLength(1);

  const failure = new Error('publish failed');
  publish.mockImplementationOnce(() => {
    throw failure;
  });

  expect(() => publishProductionEntry(cache, key, previous)).toThrow(failure);
  expect(cache.getSync(key)).toEqual(updated);
  expect(fs.readdirSync(path.dirname(cache.path(key)))).toHaveLength(1);
});

test('lazy frontmatter watches source files without populating the page cache', async () => {
  const fixture = createFixture();
  const load = await fixture.restart();
  const options = {
    lazyDynamicImports: true,
  };
  const meta = await load(options);
  expect(transform.mock.calls[0][1].routeMetaOnly).toBe(true);
  expect(meta.output).toContain(
    `import('${winPath(path.join(fixture.dir, 'index.md'))}?type=demo')`,
  );
  expect(meta.addedDependencies).toEqual(
    expect.arrayContaining(
      ['demo.tsx', 'demo.md', 'embedded.md'].map((name) =>
        path.join(fixture.dir, name),
      ),
    ),
  );
  await load({ ...options, mode: 'markdown' });
  await load({ ...options, mode: 'text' });
  await load(options);
  expect(transform).toHaveBeenCalledTimes(2);
  expect(transform.mock.calls[1][1].routeMetaOnly).toBeUndefined();

  fs.writeFileSync(
    path.join(fixture.dir, 'demo.tsx'),
    'export default () => 1;',
  );
  await Promise.all([load(options), load({ ...options, mode: 'markdown' })]);
  expect(transform).toHaveBeenCalledTimes(3);
  expect(transform.mock.calls[2][1].routeMetaOnly).toBeUndefined();
});

test.each(['onBlockLoad', 'generateMetadata', 'generateSources'] as const)(
  'lazy metadata falls back to full parsing with %s',
  async (hook) => {
    const load = await createFixture().restart();
    const meta = await load({
      lazyDynamicImports: true,
      techStacks: [{ [hook]: vi.fn() } as any],
    });
    expect(transform.mock.calls[0][1].routeMetaOnly).toBeUndefined();
    expect(meta.output).not.toContain('webpackChunkName');
  },
);

test('eager imports keep the full metadata transform and the named demo group', async () => {
  const load = await createFixture().restart();
  const meta = await load({ lazyDynamicImports: false });
  expect(transform.mock.calls[0][1].routeMetaOnly).toBeUndefined();
  expect(meta.output).toContain('webpackChunkName');
});
