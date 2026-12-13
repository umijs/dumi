import Module from 'module';
import { vi } from 'vitest';

function registerTsResolveExtension() {
  const extensions = (Module as any)._extensions as NodeJS.RequireExtensions;

  extensions['.ts'] ??= extensions['.js'];
}

function createApi() {
  return {
    cwd: '/tmp/dumi-app',
    paths: {
      absTmpPath: '/tmp/dumi-app/.dumi/tmp',
    },
    config: {
      alias: {},
      locales: [],
      resolve: {},
    },
    userConfig: {},
    pkg: {},
  } as any;
}

test('utoopack preserves external demo source language for parsing', async () => {
  registerTsResolveExtension();

  const { getUtoopackRules } = await import('./utoopackLoaders');
  const rules = getUtoopackRules(createApi());
  const wildcardRules = rules['**/*'] as any[];

  const findDemoRuleByPath = (path: string) =>
    wildcardRules.find((rule) =>
      rule.condition?.all?.some(
        (condition: any) => String(condition.path) === path,
      ),
    );

  expect(findDemoRuleByPath('/\\.tsx$/')).toMatchObject({
    as: '*.tsx',
  });
  expect(findDemoRuleByPath('/\\.ts$/')).toMatchObject({
    as: '*.ts',
  });
  expect(findDemoRuleByPath('/\\.jsx$/')).toMatchObject({
    as: '*.jsx',
  });

  const fallbackDemoRule = wildcardRules.find((rule) =>
    rule.condition?.all?.some(
      (condition: any) => String(condition.not?.path) === '/\\.(tsx?|jsx)$/',
    ),
  );
  expect(fallbackDemoRule).toMatchObject({
    as: '*.js',
  });
  expect(
    fallbackDemoRule.condition.all.some(
      (condition: any) => String(condition.query) === '/^\\?techStack=.*$/',
    ),
  ).toBe(true);
});

test('utoopack markdown rules use current config memo', async () => {
  registerTsResolveExtension();

  const { getUtoopackRules } = await import('./utoopackLoaders');
  const api = createApi();
  const rules = getUtoopackRules(api, {
    ...api.config,
    alias: {
      antd: '/tmp/dumi-app/components',
    },
    locales: [{ id: 'en-US', name: 'English', suffix: '' }],
    resolve: {
      atomDirs: [{ type: 'component', dir: 'components' }],
      docDirs: [{ type: 'doc', dir: 'docs' }],
      codeBlockMode: 'passive',
      forceKebabCaseRouting: false,
    },
  });

  const mdRules = rules['*.md'] as any[];
  const defaultMdRule = mdRules.find((rule) => !rule.condition);
  const defaultMdOptions = defaultMdRule.loaders[0].options;

  expect(defaultMdOptions.alias).toEqual({
    antd: '/tmp/dumi-app/components',
  });
  expect(defaultMdOptions.locales).toEqual([
    { id: 'en-US', name: 'English', suffix: '' },
  ]);
  expect(defaultMdOptions.resolve).toMatchObject({
    atomDirs: [{ type: 'component', dir: 'components' }],
    docDirs: [{ type: 'doc', dir: 'docs' }],
    codeBlockMode: 'passive',
    forceKebabCaseRouting: false,
  });

  const renderTextRule = mdRules.find(
    (rule) => String(rule.condition?.query) === '/^\\?type=text-render$/',
  );
  expect(renderTextRule).toMatchObject({
    loaders: [
      {
        options: expect.objectContaining({ mode: 'text-render' }),
      },
    ],
    as: '*.js',
  });
});

test('utoopack treats ?raw imports as source strings', async () => {
  registerTsResolveExtension();

  const { getUtoopackRules } = await import('./utoopackLoaders');
  const rules = getUtoopackRules(createApi());
  const wildcardRules = rules['**/*'] as any[];
  const rawRule = wildcardRules.find(
    (rule) => String(rule.condition?.query) === '/^\\?raw$/',
  );

  expect(rawRule).toMatchObject({
    loaders: [require.resolve('raw-loader')],
    as: '*.js',
  });
});

test('utoopack loader context serializes extra unified plugins', async () => {
  const plugins = require('./fixtures/unifiedPlugins.cjs');
  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const content = buildLoaderContextContent(
    [],
    {},
    {},
    [plugins.remarkPluginForTest, ['remark-string-plugin', { value: 1 }]],
    [[plugins.rehypePluginForTest, { enabled: true }], 'rehype-string-plugin'],
    [],
    '/tmp/dumi-app/.dumi/tmp/dumi-utoopack-demo-assets.jsonl',
  );
  const exports: any = {};

  new Function('require', 'exports', content)(require, exports);

  expect(exports.extraRemarkPlugins).toEqual([
    plugins.remarkPluginForTest,
    ['remark-string-plugin', { value: 1 }],
  ]);
  expect(exports.extraRehypePlugins).toEqual([
    [plugins.rehypePluginForTest, { enabled: true }],
    'rehype-string-plugin',
  ]);
  expect(exports.demoAssetsFile).toBe(
    '/tmp/dumi-app/.dumi/tmp/dumi-utoopack-demo-assets.jsonl',
  );
});

test('utoopack loader context serializes final aliases', async () => {
  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const alias = { '@': '/tmp/dumi-app/src', 'my-library': '/tmp/dumi-app/src' };
  const content = buildLoaderContextContent(
    [],
    {},
    {},
    [],
    [],
    [],
    undefined,
    alias,
  );
  const exports: any = {};

  new Function('require', 'exports', content)(require, exports);

  expect(exports.alias).toEqual(alias);
});

test('utoopack loader context shares the service cache session with workers', async () => {
  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const content = buildLoaderContextContent(
    [],
    {},
    {},
    [],
    [],
    [],
    undefined,
    undefined,
    'service-session',
  );
  const exports: any = {};

  new Function('require', 'exports', content)(require, exports);

  expect(exports.cacheSession).toBe('service-session');
});

test('utoopack loader context without a session keeps its existing exports', async () => {
  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const content = buildLoaderContextContent([]);
  const exports: any = {};

  new Function('require', 'exports', content)(require, exports);

  expect(content).not.toContain('cacheSession');
  expect(exports).not.toHaveProperty('cacheSession');
});

test('utoopack loader context registers TS hook without project root phantom deps', async () => {
  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const content = buildLoaderContextContent([]);
  const exports: any = {};
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const requireWithoutProjectDeps = (id: string) => {
    if (id.startsWith('@umijs/')) {
      throw new Error(`Unexpected project-root dependency: ${id}`);
    }

    return require(id);
  };

  expect(content).not.toContain(`require('@umijs/utils')`);
  expect(content).not.toContain(
    `require('@umijs/bundler-utils/compiled/esbuild')`,
  );
  expect(content).toContain(
    `require(${JSON.stringify(require.resolve('@umijs/utils'))})`,
  );
  expect(content).toContain(
    `require(${JSON.stringify(
      require.resolve('@umijs/bundler-utils/compiled/esbuild'),
    )})`,
  );

  try {
    new Function('require', 'exports', content)(
      requireWithoutProjectDeps,
      exports,
    );
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

test('utoopack loader context resolves plugins from config source files', async () => {
  registerTsResolveExtension();

  const pluginPath = require.resolve('./fixtures/cacheClearedPlugin.ts');
  const plugins = require(pluginPath);
  const { buildLoaderContextContent } = await import('./utoopackLoaders');

  delete require.cache[pluginPath];

  const content = buildLoaderContextContent(
    [],
    {},
    {},
    [plugins.default],
    [plugins.namedCacheClearedPlugin],
    [pluginPath],
  );
  const exports: any = {};

  new Function('require', 'exports', content)(require, exports);

  expect(exports.extraRemarkPlugins[0]).toBe(require(pluginPath).default);
  expect(exports.extraRehypePlugins[0]).toBe(
    require(pluginPath).namedCacheClearedPlugin,
  );
});

test('utoopack loader context prefers exported tech stack constructors', async () => {
  registerTsResolveExtension();

  const pluginPath = require.resolve('./fixtures/exportedTechStackPlugin.ts');
  const plugin = require(pluginPath).default;
  const techStacks: any[] = [];

  plugin({
    registerTechStack(fn: () => any) {
      techStacks.push(fn());
    },
  } as any);

  const { buildLoaderContextContent } = await import('./utoopackLoaders');
  const content = buildLoaderContextContent(techStacks);
  const exports: any = {};

  expect(content).toContain('ExportedReactTechStack');
  expect(content).not.toContain('...loadTechStacksFromPlugin');

  new Function('require', 'exports', content)(require, exports);

  expect(exports.techStacks).toHaveLength(1);
  expect(exports.techStacks[0].name).toBe('exported-react');
  expect(exports.techStacks[0].generatePreviewerProps({})).toEqual({
    description: 'generated by exported tech stack',
  });
});

test.each([
  ['development', true, true],
  ['development', false, false],
  ['production', true, false],
] as const)(
  'lazy markdown options in %s with lazyDynamicImports=%s',
  async (env, enabled, expected) => {
    registerTsResolveExtension();
    const { getUtoopackRules } = await import('./utoopackLoaders');
    const api = createApi();
    api.env = env;
    api.config.utoopack = { devServer: { lazyDynamicImports: enabled } };

    const rules = getUtoopackRules(api)['*.md'] as any[];
    const opts = rules.find((rule) => !rule.condition).loaders[0].options;
    expect(Boolean(opts.lazyDynamicImports)).toBe(expected);
  },
);
