import { transformSync } from '@umijs/bundler-utils/compiled/esbuild';
import deepmerge from 'deepmerge';
import fs from 'fs';
import { Mustache } from 'umi/plugin-utils';
import { vi } from 'vitest';

const template = fs.readFileSync(
  require.resolve('../templates/meta/index.ts.tpl'),
  'utf8',
);

function renderMetaIndex(enableUtoopackHMR: boolean) {
  return Mustache.render(template, {
    enableUtoopackHMR,
    metaFiles: [
      {
        file: '/docs/button.md',
        id: 'docs/button',
        index: 0,
        isMarkdown: true,
        loadDemoIndex: !enableUtoopackHMR,
      },
      {
        file: '/docs/custom.tsx',
        id: 'docs/custom',
        index: 1,
        isMarkdown: false,
        loadDemoIndex: false,
      },
    ],
    metaStructureHash: 'meta-files-hash',
    chunkName() {
      return '';
    },
  });
}

test('utoopack metadata index is a stable HMR boundary', () => {
  const output = renderMetaIndex(true);

  expect(output).toContain('routeStructureHash as rsh0');
  expect(output).toContain('const nextFilesMeta = {');
  expect(output).toContain('__DUMI_FILES_META__');
  expect(output).toContain("'meta-files-hash'");
  expect(output).toContain('rsh0,');
  expect(output).toContain('JSON.stringify([fm1, t1])');
  expect(output).toContain('module.hot.accept();');
  expect(output).not.toContain('import.meta.turbopackHot');
  expect(output).not.toContain('__turbopack_context__');
  expect(output).toContain('if (didMetaStructureChange)');
  expect(output).toContain('module.hot.invalidate();');
});

test('non-utoopack metadata index keeps its existing output', () => {
  const output = renderMetaIndex(false);

  expect(output).toContain('export const filesMeta = {');
  expect(output).toContain('demoIndex as dmi0');
  expect(output).not.toContain('routeStructureHash as rsh0');
  expect(output).not.toContain('__DUMI_FILES_META__');
  expect(output).not.toContain('module.hot');
});

test('route metadata skips copying deprecated toc while preserving the source metadata', () => {
  const title = vi.fn(() => 'Heading');
  const toc = [
    {
      id: 'heading',
      depth: 2,
      get title() {
        return title();
      },
    },
  ];
  const filesMeta = {
    document: { frontmatter: { title: 'Document' }, toc, tabs: ['tab'] },
    tab: { frontmatter: { title: 'Tab' }, toc: [] },
  };
  const exportsCode = transformSync(
    fs.readFileSync(
      require.resolve('../templates/meta/exports.ts.tpl'),
      'utf8',
    ),
    { loader: 'ts', format: 'cjs' },
  ).code;
  const metaExports = new Function(
    'require',
    `const module = { exports: {} }; const exports = module.exports;
    ${exportsCode}
    return module.exports;`,
  )(() => ({ filesMeta, tabsMeta: { tab: { key: 'tab' } } }));
  const runtimeCode = transformSync(
    Mustache.render(
      fs.readFileSync(
        require.resolve('../templates/meta/runtime.ts.tpl'),
        'utf8',
      ),
      { rc_util: 'rc-util', deepmerge: 'deepmerge' },
    ),
    { loader: 'ts', format: 'cjs' },
  ).code;
  const warning = vi.fn();
  const runtimeDependencies: Record<string, unknown> = {
    './exports': metaExports,
    deepmerge,
    'rc-util': { warning },
  };
  const { patchRoutes } = new Function(
    'require',
    `const module = { exports: {} }; const exports = module.exports;
    ${runtimeCode}
    return module.exports;`,
  )((id: string) => runtimeDependencies[id]);
  const route = { id: 'document', meta: { frontmatter: { group: 'Guide' } } };
  const routes = { document: route };

  patchRoutes({ routes });

  expect(title).not.toHaveBeenCalled();
  expect(route.meta.frontmatter).toEqual({ title: 'Document', group: 'Guide' });
  expect(Reflect.get(route.meta, 'toc')).toEqual([]);
  expect(Reflect.get(route.meta, 'texts')).toEqual([]);
  expect(warning).toHaveBeenCalledTimes(2);
  expect(metaExports.getRouteMetaById('document', { syncOnly: true }).toc).toBe(
    toc,
  );
  expect(
    metaExports.getRouteMetaById('document', { syncOnly: true }).tabs[0].meta,
  ).toEqual({ frontmatter: { title: 'Tab' }, toc: [], texts: [] });
});

test.each([
  ['development', true, false],
  ['development', false, true],
  ['production', true, true],
] as const)(
  'search text import in %s with lazyDynamicImports=%s',
  async (env, enabled, named) => {
    const { default: meta } = await import('./meta');
    let generate!: () => Promise<void>;
    const writeTmpFile = vi.fn();
    meta({
      env,
      cwd: '/docs',
      config: { utoopack: { devServer: { lazyDynamicImports: enabled } } },
      register: vi.fn(),
      addRuntimePlugin: vi.fn(),
      onGenerateFiles: (fn: typeof generate) => {
        generate = fn;
      },
      ApplyPluginsType: { modify: 'modify' },
      applyPlugins: () => [{ file: '/docs/a.md', id: 'a', index: 0 }],
      writeTmpFile,
    } as any);
    await generate();
    const [index] = writeTmpFile.mock.calls.find(
      ([file]) => file.path === 'dumi/meta/index.ts',
    )!;
    const code = Mustache.render(template, index.context);
    expect(code.includes('webpackChunkName')).toBe(named);
    expect(code).toContain("'/docs/a.md?type=text'");
  },
);

test.each([
  ['development', true, true],
  ['development', false, false],
  ['production', true, false],
] as const)(
  'Markdown tab in %s with lazyDynamicImports=%s',
  async (env, enabled, lazy) => {
    const { default: tabs } = await import('./tabs');
    const modifyConfig = vi.fn();
    const modifyRoutes = vi.fn();
    const onGenerateFiles = vi.fn();
    const writeTmpFile = vi.fn();
    tabs({
      cwd: '/docs',
      env,
      config: { utoopack: { devServer: { lazyDynamicImports: enabled } } },
      describe: vi.fn(),
      register: vi.fn(),
      applyPlugins: () => [{ key: 'extra', component: '/docs/plugin.tsx' }],
      modifyConfig,
      modifyRoutes,
      onGenerateFiles,
      writeTmpFile,
    } as any);
    await modifyConfig.mock.calls[0][0]({});
    modifyRoutes.mock.calls[0][0]({
      md: { id: 'md', file: '/docs/a.$tab-design.md' },
      tsx: { id: 'tsx', file: '/docs/a.$tab-custom.tsx' },
    });
    onGenerateFiles.mock.calls[0][0]();
    const code = writeTmpFile.mock.calls[0][0].content;
    expect(
      code.includes("lazyTab(() => import('/docs/a.$tab-design.md'))"),
    ).toBe(lazy);
    expect(
      code.includes("import * as tab0 from '/docs/a.$tab-design.md'"),
    ).toBe(!lazy);
    expect(code).toContain("import * as tab1 from '/docs/a.$tab-custom.tsx'");
    expect(code).toContain("import * as tab2 from '/docs/plugin.tsx'");
  },
);
