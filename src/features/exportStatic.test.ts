import fs from 'fs';
import Module from 'module';
import os from 'os';
import path from 'path';
import { vi } from 'vitest';
import { capture, restore } from './antdStylePrerender';

const managerKey = '__ANTD_STYLE_CACHE_MANAGER_FOR_SSR__';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('only parallel SSR with antd-style gets a default state module', async ({
  onTestFinished,
}) => {
  // The plugin calls Node's require.resolve on source files in this suite.
  const extensions = (Module as any)._extensions as NodeJS.RequireExtensions;
  if (!extensions['.ts']) {
    extensions['.ts'] = extensions['.js'];
    onTestFinished(() => {
      delete extensions['.ts'];
    });
  }
  const { default: exportStatic } = await import('./exportStatic');
  const api = {
    pkg: {} as Record<string, object>,
    paths: { absTmpPath: os.tmpdir() },
    appData: { exportHtmlData: [] },
    config: { locales: [] },
    describe: vi.fn(),
    isPluginEnable: () => true,
    modifyRoutes: vi.fn(),
    modifyExportHTMLFiles: vi.fn(),
    onGenerateFiles: vi.fn(),
    addRuntimePlugin: vi.fn(),
  };
  exportStatic(api as any);
  const { enableBy } = api.describe.mock.calls[0][0];
  expect(enableBy({ env: 'development' })).toBe(false);
  expect(enableBy({ env: 'production' })).toBe(true);

  const hook = api.modifyExportHTMLFiles.mock.calls[0][0];
  expect(hook.before).toBe('exportStatic');
  // Plugins can supply SSR and worker options after the initial user config.
  const configure = <T extends object>(options: T) => {
    api.config = { locales: [], ...options };
    hook.fn([]);
    return options;
  };
  const config = (count: number, ssr = true) => ({
    ssr,
    exportStatic: { prerenderWorkers: { count } },
  });
  expect(configure(config(2))).toEqual(config(2));
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    api.pkg = { [field]: { 'antd-style': '^4.1.0' } };
    const parallel = configure(config(2));
    expect(parallel.exportStatic.prerenderWorkers).toEqual({
      count: 2,
      stateModule: require.resolve('./antdStylePrerender'),
    });
  }
  expect(configure({ ssr: true })).toEqual({ ssr: true });
  expect(configure(config(1))).toEqual(config(1));
  expect(configure(config(2, false))).toEqual(config(2, false));
  expect(
    configure({
      ssr: true,
      exportStatic: {
        prerenderWorkers: { count: 2, stateModule: './custom.cjs' },
      },
    }).exportStatic.prerenderWorkers.stateModule,
  ).toBe('./custom.cjs');
});

test('merge worker deltas into existing caches in route order', () => {
  const styles = {
    key: 'demo',
    registered: { 'demo-a': 'color:red' },
    inserted: { a: '.demo-a{color:red}', compiled: true },
  };
  vi.stubGlobal(managerKey, { getCacheList: () => [styles] });
  const first = capture();
  expect(capture()).toEqual([{ key: 'demo', registered: [], inserted: [] }]);
  styles.inserted.a = '.demo-a{color:blue}';
  const next = capture();
  expect(next?.[0].inserted).toEqual([['a', '.demo-a{color:blue}']]);

  const main = { registered: {}, inserted: { existing: 'body{}' } };
  vi.stubGlobal(managerKey, { getCache: () => main });
  restore(first);
  expect(main.inserted).toMatchObject({
    a: '.demo-a{color:red}',
    compiled: true,
  });
  restore(next);
  expect(main.registered).toEqual(styles.registered);
  expect(main.inserted).toEqual({ existing: 'body{}', ...styles.inserted });
});

test('no cache manager means no state or optional dependencies to load', () => {
  vi.stubGlobal(managerKey, undefined);
  restore(capture());
  expect(Reflect.get(globalThis, managerKey)).toBeUndefined();
});

test('resolve a missing manager and nested Emotion cache from the site', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dumi-prerender-'));
  try {
    vi.stubEnv('APP_ROOT', root);
    vi.stubGlobal(managerKey, undefined);
    const pkg = path.join(root, 'node_modules/antd-style');
    const emotion = path.join(pkg, 'node_modules/@emotion/cache');
    fs.mkdirSync(path.join(pkg, 'lib/core'), { recursive: true });
    fs.mkdirSync(emotion, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, 'lib/core/CacheManager.js'),
      `exports.CacheManager = class extends Map {
        getCache(key) { return this.get(key); }
        add(cache) { this.set(cache.key, cache); return cache; }
      }`,
    );
    fs.writeFileSync(
      path.join(emotion, 'index.js'),
      'exports.default = ({ key }) => ({ key, inserted: {}, registered: {} });',
    );
    restore([
      { key: 'a', registered: [], inserted: [['one', 'a{}']] },
      { key: 'b', registered: [], inserted: [['two', 'b{}']] },
    ]);
    const manager = Reflect.get(globalThis, managerKey);
    expect(manager.getCache('a').inserted).toEqual({ one: 'a{}' });
    expect(manager.getCache('b').inserted).toEqual({ two: 'b{}' });
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
});
